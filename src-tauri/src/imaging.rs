//! Pure image pipeline: decode → orient → sRGB → crop / fit / split → resize → encode.
//! No Tauri types in here so it can be unit-tested directly.

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use fast_image_resize::{IntoImageView, ResizeOptions, Resizer, images::Image as FirImage};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageReader, Rgb, RgbImage, RgbaImage};
use serde::{Deserialize, Serialize};

pub const SUPPORTED_EXTS: [&str; 6] = ["jpg", "jpeg", "png", "webp", "tif", "tiff"];

pub fn is_supported(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SUPPORTED_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Normalized rectangle (0..1) relative to the orientation-corrected image.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Jpg,
    Png,
    Webp,
}

impl Format {
    pub fn ext(self) -> &'static str {
        match self {
            Format::Jpg => "jpg",
            Format::Png => "png",
            Format::Webp => "webp",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodeOptions {
    pub format: Format,
    /// 1..=100, used for JPG and WebP.
    pub quality: u8,
    /// Convert embedded ICC profiles (Display P3, Adobe RGB, …) to sRGB on decode.
    pub srgb: bool,
}

/// What to make from one source image.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Op {
    /// Crop to `width:height` (centered if no crop is given) and resize to exactly W×H.
    Crop { crop: Option<Rect>, width: u32, height: u32 },
    /// Fit the whole image inside W×H on a solid border; `padding` is a fraction of the shorter side.
    Fit { width: u32, height: u32, padding: f64, color: [u8; 3] },
    /// Crop to `count·W : H`, then cut `count` seamless W×H tiles.
    Panorama { crop: Option<Rect>, count: u32, width: u32, height: u32 },
}

impl Op {
    pub fn outputs(&self) -> usize {
        match self {
            Op::Panorama { count, .. } => (*count).max(1) as usize,
            _ => 1,
        }
    }
}

fn swaps_dims(o: Orientation) -> bool {
    matches!(o, Orientation::Rotate90 | Orientation::Rotate270 | Orientation::Rotate90FlipH | Orientation::Rotate270FlipH)
}

fn open_decoder(path: &Path) -> Result<impl ImageDecoder, String> {
    let mut reader = ImageReader::open(path).map_err(|e| e.to_string())?.with_guessed_format().map_err(|e| e.to_string())?;
    reader.no_limits();
    reader.into_decoder().map_err(|e| e.to_string())
}

/// Read the oriented dimensions from the header only (no pixel decode).
pub fn oriented_dimensions(path: &Path) -> Result<(u32, u32), String> {
    let mut dec = open_decoder(path)?;
    let (w, h) = dec.dimensions();
    let o = dec.orientation().unwrap_or(Orientation::NoTransforms);
    Ok(if swaps_dims(o) { (h, w) } else { (w, h) })
}

/// Decode, normalize to 8-bit RGB/RGBA, optionally convert to sRGB, then apply EXIF orientation.
pub fn load_oriented(path: &Path, srgb: bool) -> Result<DynamicImage, String> {
    let mut dec = open_decoder(path)?;
    let o = dec.orientation().unwrap_or(Orientation::NoTransforms);
    let icc = if srgb { dec.icc_profile().ok().flatten() } else { None };
    let img = DynamicImage::from_decoder(dec).map_err(|e| e.to_string())?;
    let mut img = normalize(img);
    if let Some(icc) = icc {
        // A broken profile shouldn't block the export; keep the pixels as they are.
        let _ = convert_to_srgb(&mut img, &icc);
    }
    img.apply_orientation(o);
    Ok(img)
}

fn normalize(img: DynamicImage) -> DynamicImage {
    match img {
        DynamicImage::ImageRgb8(_) | DynamicImage::ImageRgba8(_) => img,
        other if other.color().has_alpha() => DynamicImage::ImageRgba8(other.to_rgba8()),
        other => DynamicImage::ImageRgb8(other.to_rgb8()),
    }
}

fn near(a: &moxcms::Xyzd, b: &moxcms::Xyzd) -> bool {
    (a.x - b.x).abs() < 2e-3 && (a.y - b.y).abs() < 2e-3 && (a.z - b.z).abs() < 2e-3
}

/// Convert an 8-bit RGB/RGBA image from its embedded ICC profile to sRGB in place.
/// Returns `Ok(false)` when nothing needed converting (already sRGB, or not an RGB profile).
pub fn convert_to_srgb(img: &mut DynamicImage, icc: &[u8]) -> Result<bool, String> {
    use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};
    let src = ColorProfile::new_from_slice(icc).map_err(|e| e.to_string())?;
    if src.color_space != DataColorSpace::Rgb {
        return Ok(false);
    }
    let dst = ColorProfile::new_srgb();
    if near(&src.red_colorant, &dst.red_colorant) && near(&src.green_colorant, &dst.green_colorant) && near(&src.blue_colorant, &dst.blue_colorant) {
        return Ok(false);
    }
    let (layout, buf): (Layout, &mut [u8]) = match img {
        DynamicImage::ImageRgb8(b) => (Layout::Rgb, b.as_mut()),
        DynamicImage::ImageRgba8(b) => (Layout::Rgba, b.as_mut()),
        _ => return Err("unexpected pixel format".into()),
    };
    let t = src.create_transform_8bit(layout, &dst, layout, TransformOptions::default()).map_err(|e| e.to_string())?;
    let input = buf.to_vec();
    t.transform(&input, buf).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Largest centered rect with the given pixel aspect ratio (w/h) for an image of size iw×ih.
pub fn default_crop(iw: u32, ih: u32, ratio: f64) -> Rect {
    let img_ratio = iw as f64 / ih as f64;
    if img_ratio > ratio {
        let w = ratio / img_ratio;
        Rect { x: (1.0 - w) / 2.0, y: 0.0, w, h: 1.0 }
    } else {
        let h = img_ratio / ratio;
        Rect { x: 0.0, y: (1.0 - h) / 2.0, w: 1.0, h }
    }
}

/// Convert a normalized rect to a pixel crop box, clamped to the image.
pub fn crop_to_pixels(r: Rect, iw: u32, ih: u32) -> (f64, f64, f64, f64) {
    let (iw, ih) = (iw as f64, ih as f64);
    let w = (r.w.clamp(0.0, 1.0) * iw).max(1.0);
    let h = (r.h.clamp(0.0, 1.0) * ih).max(1.0);
    let x = (r.x * iw).clamp(0.0, iw - w);
    let y = (r.y * ih).clamp(0.0, ih - h);
    (x, y, w, h)
}

/// Crop + resize using SIMD Lanczos3. `bx` is (left, top, width, height) in source pixels.
pub fn crop_resize(src: &DynamicImage, bx: (f64, f64, f64, f64), out: (u32, u32)) -> Result<DynamicImage, String> {
    let (ow, oh) = (out.0.max(1), out.1.max(1));
    let full = bx.0 == 0.0 && bx.1 == 0.0 && bx.2 == src.width() as f64 && bx.3 == src.height() as f64;
    if full && ow == src.width() && oh == src.height() {
        return Ok(src.clone());
    }
    let pt = src.pixel_type().ok_or("unsupported pixel type")?;
    let mut dst = FirImage::new(ow, oh, pt);
    let opts = ResizeOptions::new().crop(bx.0, bx.1, bx.2, bx.3);
    Resizer::new().resize(src, &mut dst, &opts).map_err(|e| e.to_string())?;
    let buf = dst.into_vec();
    Ok(if src.color().has_alpha() {
        DynamicImage::ImageRgba8(RgbaImage::from_raw(ow, oh, buf).ok_or("buffer size mismatch")?)
    } else {
        DynamicImage::ImageRgb8(RgbImage::from_raw(ow, oh, buf).ok_or("buffer size mismatch")?)
    })
}

/// Composite an RGBA image onto a solid color.
pub fn flatten_onto(img: &RgbaImage, bg: [u8; 3]) -> RgbImage {
    let (w, h) = img.dimensions();
    let mut out = RgbImage::new(w, h);
    for (s, d) in img.pixels().zip(out.pixels_mut()) {
        let a = s[3] as u32;
        for c in 0..3 {
            d[c] = ((s[c] as u32 * a + bg[c] as u32 * (255 - a) + 127) / 255) as u8;
        }
    }
    out
}

fn to_rgb_on(img: DynamicImage, bg: [u8; 3]) -> RgbImage {
    match img {
        DynamicImage::ImageRgba8(rgba) => flatten_onto(&rgba, bg),
        DynamicImage::ImageRgb8(rgb) => rgb,
        other => other.to_rgb8(),
    }
}

/// Crop to the target ratio and resize to exactly W×H.
pub fn crop_to(src: &DynamicImage, crop: Option<Rect>, w: u32, h: u32) -> Result<DynamicImage, String> {
    let (w, h) = (w.max(1), h.max(1));
    let rect = crop.unwrap_or_else(|| default_crop(src.width(), src.height(), w as f64 / h as f64));
    crop_resize(src, crop_to_pixels(rect, src.width(), src.height()), (w, h))
}

/// Size of the image area when fitting iw×ih inside W×H with a padding fraction of the shorter side.
pub fn fit_size(iw: u32, ih: u32, w: u32, h: u32, padding: f64) -> (u32, u32) {
    let pad = (padding.clamp(0.0, 0.45) * w.min(h) as f64).round();
    let (aw, ah) = ((w as f64 - 2.0 * pad).max(1.0), (h as f64 - 2.0 * pad).max(1.0));
    let s = (aw / iw as f64).min(ah / ih as f64);
    (((iw as f64 * s).round().max(1.0)) as u32, ((ih as f64 * s).round().max(1.0)) as u32)
}

/// Fit the whole image, centered, inside a W×H canvas of `color`.
pub fn fit_into(src: &DynamicImage, w: u32, h: u32, padding: f64, color: [u8; 3]) -> Result<DynamicImage, String> {
    let (w, h) = (w.max(1), h.max(1));
    let (fw, fh) = fit_size(src.width(), src.height(), w, h, padding);
    let scaled = crop_resize(src, (0.0, 0.0, src.width() as f64, src.height() as f64), (fw.min(w), fh.min(h)))?;
    let inner = to_rgb_on(scaled, color);
    let mut canvas = RgbImage::from_pixel(w, h, Rgb(color));
    let (x, y) = ((w - inner.width()) / 2, (h - inner.height()) / 2);
    image::imageops::replace(&mut canvas, &inner, x as i64, y as i64);
    Ok(DynamicImage::ImageRgb8(canvas))
}

/// Resize the crop to `(count·W) × H` once, then cut `count` W×H tiles so the seams line up exactly.
pub fn split_panorama(src: &DynamicImage, crop: Option<Rect>, count: u32, w: u32, h: u32) -> Result<Vec<DynamicImage>, String> {
    let (count, w, h) = (count.max(1), w.max(1), h.max(1));
    let strip = crop_to(src, crop, count * w, h)?;
    Ok((0..count).map(|k| strip.crop_imm(k * w, 0, w, h)).collect())
}

pub fn render(src: &DynamicImage, op: &Op) -> Result<Vec<DynamicImage>, String> {
    match *op {
        Op::Crop { crop, width, height } => Ok(vec![crop_to(src, crop, width, height)?]),
        Op::Fit { width, height, padding, color } => Ok(vec![fit_into(src, width, height, padding, color)?]),
        Op::Panorama { crop, count, width, height } => split_panorama(src, crop, count, width, height),
    }
}

pub fn encode_to(img: &DynamicImage, opts: &EncodeOptions, w: &mut impl Write) -> Result<(), String> {
    let q = opts.quality.clamp(1, 100);
    let (iw, ih) = (img.width(), img.height());
    match opts.format {
        Format::Jpg => {
            let rgb = match img {
                DynamicImage::ImageRgba8(rgba) => flatten_onto(rgba, [255, 255, 255]),
                other => other.to_rgb8(),
            };
            JpegEncoder::new_with_quality(w, q).write_image(rgb.as_raw(), iw, ih, image::ExtendedColorType::Rgb8).map_err(|e| e.to_string())
        }
        Format::Png => {
            let (bytes, ct) = match img {
                DynamicImage::ImageRgba8(b) => (b.as_raw().as_slice(), image::ExtendedColorType::Rgba8),
                DynamicImage::ImageRgb8(b) => (b.as_raw().as_slice(), image::ExtendedColorType::Rgb8),
                _ => return Err("unexpected pixel format".into()),
            };
            PngEncoder::new(w).write_image(bytes, iw, ih, ct).map_err(|e| e.to_string())
        }
        Format::Webp => {
            let mem = match img {
                DynamicImage::ImageRgba8(b) => webp::Encoder::from_rgba(b.as_raw(), iw, ih).encode(q as f32),
                DynamicImage::ImageRgb8(b) => webp::Encoder::from_rgb(b.as_raw(), iw, ih).encode(q as f32),
                _ => return Err("unexpected pixel format".into()),
            };
            w.write_all(&mem).map_err(|e| e.to_string())
        }
    }
}

pub fn save(img: &DynamicImage, opts: &EncodeOptions, path: &Path) -> Result<(), String> {
    let f = File::create(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut w = BufWriter::new(f);
    encode_to(img, opts, &mut w)?;
    w.flush().map_err(|e| e.to_string())
}

/// Full pipeline for one source image. `outputs` must have `op.outputs()` entries.
pub fn process(src_path: &Path, outputs: &[PathBuf], op: &Op, opts: &EncodeOptions) -> Result<(), String> {
    if outputs.len() != op.outputs() {
        return Err(format!("expected {} output paths, got {}", op.outputs(), outputs.len()));
    }
    let img = load_oriented(src_path, opts.srgb)?;
    let results = render(&img, op)?;
    drop(img);
    for (r, p) in results.iter().zip(outputs) {
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        save(r, opts, p)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn approx(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn default_crop_landscape_into_square() {
        let r = default_crop(4000, 2000, 1.0);
        assert!(approx(r.w, 0.5) && approx(r.h, 1.0) && approx(r.x, 0.25) && approx(r.y, 0.0));
    }

    #[test]
    fn default_crop_portrait_into_wide() {
        let r = default_crop(1000, 2000, 1.91);
        assert!(approx(r.w, 1.0));
        assert!(approx(r.h * 2000.0, 1000.0 / 1.91));
        assert!(approx(r.y, (1.0 - r.h) / 2.0));
    }

    #[test]
    fn crop_to_pixels_clamps_out_of_bounds() {
        let (x, y, w, h) = crop_to_pixels(Rect { x: 0.9, y: -0.2, w: 0.5, h: 0.5 }, 1000, 1000);
        assert_eq!((x, y, w, h), (500.0, 0.0, 500.0, 500.0));
    }

    #[test]
    fn crop_selects_correct_region() {
        // Left half red, right half blue; crop the right half → all blue.
        let mut src = RgbImage::new(200, 100);
        for (x, _, p) in src.enumerate_pixels_mut() {
            *p = if x < 100 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) };
        }
        let src = DynamicImage::ImageRgb8(src);
        let out = crop_to(&src, Some(Rect { x: 0.5, y: 0.0, w: 0.5, h: 1.0 }), 50, 50).unwrap().to_rgb8();
        assert_eq!(out.dimensions(), (50, 50));
        // Lanczos samples slightly past the crop edge; skip the outermost column.
        let bad: Vec<_> = out.enumerate_pixels().filter(|(x, _, p)| !(p[2] > 250 && p[0] < 5) && *x > 1).collect();
        assert!(bad.is_empty(), "{:?}", &bad[..bad.len().min(3)]);
    }

    #[test]
    fn instagram_sizes_are_exact() {
        let src = DynamicImage::ImageRgb8(RgbImage::new(4032, 3024));
        for (w, h) in [(1080, 1350), (1080, 1440), (1080, 1080), (1080, 566)] {
            let out = crop_to(&src, None, w, h).unwrap();
            assert_eq!((out.width(), out.height()), (w, h));
        }
    }

    #[test]
    fn fit_adds_border_and_keeps_whole_image() {
        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(200, 100, Rgb([255, 0, 0])));
        let out = fit_into(&src, 100, 100, 0.0, [255, 255, 255]).unwrap().to_rgb8();
        assert_eq!(out.dimensions(), (100, 100));
        assert_eq!(out.get_pixel(50, 5), &Rgb([255, 255, 255]), "top border");
        assert_eq!(out.get_pixel(50, 94), &Rgb([255, 255, 255]), "bottom border");
        let c = out.get_pixel(50, 50);
        assert!(c[0] > 250 && c[1] < 5, "center is image: {c:?}");
        // Padding shrinks the image: 10% of 100 px on each side → 80 px wide.
        assert_eq!(fit_size(200, 100, 100, 100, 0.1), (80, 40));
    }

    #[test]
    fn fit_flattens_alpha_onto_border_color() {
        let src = DynamicImage::ImageRgba8(RgbaImage::from_pixel(100, 100, Rgba([0, 0, 0, 0])));
        let out = fit_into(&src, 50, 50, 0.0, [0, 0, 0]).unwrap().to_rgb8();
        assert!(out.pixels().all(|p| p == &Rgb([0, 0, 0])));
    }

    /// Horizontal ramp: every column has a distinct value.
    fn ramp(w: u32, h: u32) -> DynamicImage {
        let mut img = RgbImage::new(w, h);
        for (x, _, p) in img.enumerate_pixels_mut() {
            let v = (x * 255 / (w - 1)) as u8;
            *p = Rgb([v, 255 - v, 0]);
        }
        DynamicImage::ImageRgb8(img)
    }

    #[test]
    fn panorama_tiles_line_up_without_scaling() {
        let src = ramp(400, 100);
        let tiles = split_panorama(&src, None, 4, 100, 100).unwrap();
        assert_eq!(tiles.len(), 4);
        let s = src.to_rgb8();
        for (k, t) in tiles.iter().enumerate() {
            let t = t.to_rgb8();
            assert_eq!(t.dimensions(), (100, 100));
            // Tile k's left edge is source column 100k, its right edge is column 100k+99.
            assert_eq!(t.get_pixel(0, 50), s.get_pixel(100 * k as u32, 50));
            assert_eq!(t.get_pixel(99, 50), s.get_pixel(100 * k as u32 + 99, 50));
        }
    }

    #[test]
    fn panorama_tiles_are_continuous_when_scaled() {
        let src = ramp(1700, 300);
        let tiles: Vec<_> = split_panorama(&src, None, 3, 108, 135).unwrap().into_iter().map(|t| t.to_rgb8()).collect();
        for k in 1..tiles.len() {
            let right = tiles[k - 1].get_pixel(107, 60)[0] as i32;
            let left = tiles[k].get_pixel(0, 60)[0] as i32;
            // Adjacent output columns of a ramp differ by about one step (255 / 324 px).
            assert!((left - right).abs() <= 2, "seam {k}: {right} → {left}");
        }
    }

    #[test]
    fn srgb_conversion_changes_p3_and_skips_srgb() {
        let p3 = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let srgb = moxcms::ColorProfile::new_srgb().encode().unwrap();
        let make = || DynamicImage::ImageRgb8(RgbImage::from_pixel(4, 4, Rgb([200, 100, 50])));

        let mut img = make();
        assert!(convert_to_srgb(&mut img, &p3).unwrap());
        let px = *img.to_rgb8().get_pixel(0, 0);
        // P3 orange is more saturated than sRGB can show: red goes up, blue goes down.
        assert!(px[0] > 200 && px[2] < 50, "{px:?}");

        let mut img = make();
        assert!(!convert_to_srgb(&mut img, &srgb).unwrap());
        assert_eq!(img.to_rgb8().get_pixel(0, 0), &Rgb([200, 100, 50]));
    }

    #[test]
    fn end_to_end_all_formats_and_ops() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("src.png");
        RgbaImage::from_pixel(300, 200, Rgba([10, 200, 30, 128])).save(&src).unwrap();
        let tif = dir.path().join("src.tif");
        RgbImage::from_pixel(120, 80, Rgb([1, 2, 3])).save(&tif).unwrap();
        assert!(is_supported(&tif));
        assert_eq!(oriented_dimensions(&tif).unwrap(), (120, 80));

        for fmt in [Format::Jpg, Format::Png, Format::Webp] {
            let opts = EncodeOptions { format: fmt, quality: 90, srgb: true };
            let ops = [
                Op::Crop { crop: None, width: 64, height: 80 },
                Op::Fit { width: 64, height: 80, padding: 0.05, color: [255, 255, 255] },
                Op::Panorama { crop: None, count: 3, width: 64, height: 80 },
            ];
            for (i, op) in ops.iter().enumerate() {
                let outs: Vec<_> = (0..op.outputs()).map(|k| dir.path().join(format!("sub/o{i}_{k}.{}", fmt.ext()))).collect();
                process(&src, &outs, op, &opts).unwrap();
                for o in &outs {
                    let back = image::open(o).unwrap();
                    assert_eq!((back.width(), back.height()), (64, 80), "{fmt:?} {op:?}");
                }
            }
            let out = dir.path().join(format!("tif.{}", fmt.ext()));
            process(&tif, &[out.clone()], &Op::Crop { crop: None, width: 40, height: 40 }, &opts).unwrap();
        }
        assert_eq!(oriented_dimensions(&src).unwrap(), (300, 200));
    }
}
