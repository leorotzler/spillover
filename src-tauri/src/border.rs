//! "Fit + border" rendering: the whole photo placed on a solid frame, with per-side borders,
//! alignment, an equal-size cap, an optional keyline and rounded corners.
//! Pure (no Tauri types); mirrored by `fitLayout` in `src/crop.ts` for the live preview.

use image::{DynamicImage, Rgb, RgbImage};
use serde::{Deserialize, Serialize};

use crate::imaging::{crop_resize, to_rgb_on};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Keyline {
    /// Line width as a fraction of the frame's shorter side.
    pub width: f64,
    pub color: [u8; 3],
}

fn center() -> [f64; 2] {
    [0.5, 0.5]
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BorderSpec {
    pub color: [u8; 3],
    /// Top, right, bottom, left as fractions of the frame's shorter side.
    pub sides: [f64; 4],
    /// Where the image sits in the free area: 0 = left/top, 0.5 = centered, 1 = right/bottom.
    #[serde(default = "center")]
    pub align: [f64; 2],
    #[serde(default)]
    pub keyline: Option<Keyline>,
    /// Corner radius as a fraction of the frame's shorter side.
    #[serde(default)]
    pub radius: f64,
    /// Equal-size mode: cap the image's long edge at this fraction of the frame's shorter side,
    /// so every slide in a carousel shows its photo at the same "print size".
    #[serde(default)]
    pub long_edge: Option<f64>,
}

impl BorderSpec {
    pub fn uniform(color: [u8; 3], padding: f64) -> Self {
        BorderSpec { color, sides: [padding; 4], align: center(), keyline: None, radius: 0.0, long_edge: None }
    }
}

/// Image box (x, y, w, h) in pixels for an iw×ih photo inside a W×H frame.
pub fn fit_layout(iw: u32, ih: u32, w: u32, h: u32, b: &BorderSpec) -> (u32, u32, u32, u32) {
    let short = w.min(h) as f64;
    let [t, r, bo, l] = b.sides.map(|f| (f.clamp(0.0, 0.45) * short).round());
    let aw = (w as f64 - l - r).max(1.0);
    let ah = (h as f64 - t - bo).max(1.0);
    let mut s = (aw / iw.max(1) as f64).min(ah / ih.max(1) as f64);
    if let Some(le) = b.long_edge.filter(|v| *v > 0.0) {
        s = s.min(le * short / iw.max(ih).max(1) as f64);
    }
    let fw = (iw as f64 * s).round().clamp(1.0, aw);
    let fh = (ih as f64 * s).round().clamp(1.0, ah);
    let x = (l + (aw - fw) * b.align[0].clamp(0.0, 1.0)).round();
    let y = (t + (ah - fh) * b.align[1].clamp(0.0, 1.0)).round();
    (x as u32, y as u32, fw as u32, fh as u32)
}

/// Anti-aliased coverage (0..1) of the pixel centered at (px, py) by a rounded rectangle.
fn coverage(px: f64, py: f64, x0: f64, y0: f64, x1: f64, y1: f64, r: f64) -> f64 {
    let (hw, hh) = ((x1 - x0) / 2.0, (y1 - y0) / 2.0);
    let r = r.min(hw).min(hh).max(0.0);
    let qx = (px - (x0 + hw)).abs() - (hw - r);
    let qy = (py - (y0 + hh)).abs() - (hh - r);
    let d = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r;
    (0.5 - d).clamp(0.0, 1.0)
}

fn blend(dst: &mut Rgb<u8>, src: [u8; 3], a: f64) {
    for c in 0..3 {
        dst[c] = (dst[c] as f64 * (1.0 - a) + src[c] as f64 * a).round() as u8;
    }
}

/// Fill a (rounded) rectangle given in float pixel coordinates.
fn fill_rect(canvas: &mut RgbImage, (x0, y0, x1, y1): (f64, f64, f64, f64), r: f64, color: [u8; 3]) {
    let (w, h) = canvas.dimensions();
    let (sx, sy) = (x0.floor().max(0.0) as u32, y0.floor().max(0.0) as u32);
    let (ex, ey) = ((x1.ceil() as u32).min(w), (y1.ceil() as u32).min(h));
    for y in sy..ey {
        for x in sx..ex {
            let a = coverage(x as f64 + 0.5, y as f64 + 0.5, x0, y0, x1, y1, r);
            if a > 0.0 {
                blend(canvas.get_pixel_mut(x, y), color, a);
            }
        }
    }
}

/// Fit the whole image inside a W×H frame according to `b`.
pub fn fit_into(src: &DynamicImage, w: u32, h: u32, b: &BorderSpec) -> Result<DynamicImage, String> {
    let (w, h) = (w.max(1), h.max(1));
    let (x, y, fw, fh) = fit_layout(src.width(), src.height(), w, h, b);
    let scaled = crop_resize(src, (0.0, 0.0, src.width() as f64, src.height() as f64), (fw, fh))?;
    let inner = to_rgb_on(scaled, b.color);
    let mut canvas = RgbImage::from_pixel(w, h, Rgb(b.color));
    let short = w.min(h) as f64;
    let radius = b.radius.clamp(0.0, 0.25) * short;
    let rect = (x as f64, y as f64, (x + fw) as f64, (y + fh) as f64);

    if let Some(k) = b.keyline.filter(|k| k.width > 0.0) {
        let kw = (k.width.clamp(0.0, 0.05) * short).max(1.0);
        let outer = (rect.0 - kw, rect.1 - kw, rect.2 + kw, rect.3 + kw);
        fill_rect(&mut canvas, outer, if radius > 0.0 { radius + kw } else { 0.0 }, k.color);
    }

    if radius <= 0.0 {
        image::imageops::replace(&mut canvas, &inner, x as i64, y as i64);
    } else {
        for (ix, iy, p) in inner.enumerate_pixels() {
            let (cx, cy) = (x + ix, y + iy);
            let a = coverage(cx as f64 + 0.5, cy as f64 + 0.5, rect.0, rect.1, rect.2, rect.3, radius);
            if a > 0.0 {
                blend(canvas.get_pixel_mut(cx, cy), p.0, a);
            }
        }
    }
    Ok(DynamicImage::ImageRgb8(canvas))
}

/// Colors taken from a photo, for "border color from photo".
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Palette {
    pub average: [u8; 3],
    /// Mean of the darkest 10 % of pixels.
    pub dark: [u8; 3],
    /// Mean of the lightest 10 % of pixels.
    pub light: [u8; 3],
    /// Up to 4 distinct dominant colors, most common first.
    pub dominant: Vec<[u8; 3]>,
}

fn mean(px: &[[u8; 3]]) -> [u8; 3] {
    let n = px.len().max(1) as u64;
    let mut sum = [0u64; 3];
    for p in px {
        for c in 0..3 {
            sum[c] += p[c] as u64;
        }
    }
    sum.map(|v| ((v + n / 2) / n) as u8)
}

fn luma(p: &[u8; 3]) -> u32 {
    2126 * p[0] as u32 + 7152 * p[1] as u32 + 722 * p[2] as u32
}

fn dist(a: [u8; 3], b: [u8; 3]) -> f64 {
    (0..3).map(|c| (a[c] as f64 - b[c] as f64).powi(2)).sum::<f64>().sqrt()
}

pub fn palette(img: &DynamicImage) -> Palette {
    let small = img.thumbnail(64, 64).to_rgb8();
    let mut px: Vec<[u8; 3]> = small.pixels().map(|p| p.0).collect();
    let average = mean(&px);
    px.sort_by_key(luma);
    let tenth = (px.len() / 10).max(1);
    let dark = mean(&px[..tenth]);
    let light = mean(&px[px.len() - tenth..]);

    // 3 bits per channel → 512 buckets; average color per bucket, most common first.
    let mut buckets = vec![([0u64; 3], 0u64); 512];
    for p in &px {
        let i = ((p[0] >> 5) as usize) << 6 | ((p[1] >> 5) as usize) << 3 | (p[2] >> 5) as usize;
        for c in 0..3 {
            buckets[i].0[c] += p[c] as u64;
        }
        buckets[i].1 += 1;
    }
    // Ignore colors covering under 2 % of the photo (noise, resampled edges).
    let min = (px.len() as u64 / 50).max(1);
    let mut ranked: Vec<_> = buckets.into_iter().filter(|b| b.1 >= min).collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1));
    let mut dominant: Vec<[u8; 3]> = Vec::new();
    for (sum, n) in ranked {
        let c = sum.map(|v| (v / n) as u8);
        if dominant.iter().all(|d| dist(*d, c) > 48.0) {
            dominant.push(c);
            if dominant.len() == 4 {
                break;
            }
        }
    }
    Palette { average, dark, light, dominant }
}

/// Average color of a small area around normalized (x, y).
pub fn pick(img: &DynamicImage, x: f64, y: f64) -> [u8; 3] {
    let rgb = img.to_rgb8();
    let (w, h) = rgb.dimensions();
    let cx = (x.clamp(0.0, 1.0) * (w - 1) as f64).round() as i64;
    let cy = (y.clamp(0.0, 1.0) * (h - 1) as f64).round() as i64;
    let mut px = Vec::new();
    for dy in -2..=2 {
        for dx in -2..=2 {
            let (sx, sy) = (cx + dx, cy + dy);
            if sx >= 0 && sy >= 0 && (sx as u32) < w && (sy as u32) < h {
                px.push(rgb.get_pixel(sx as u32, sy as u32).0);
            }
        }
    }
    mean(&px)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    const WHITE: [u8; 3] = [255, 255, 255];
    const RED: Rgb<u8> = Rgb([255, 0, 0]);

    fn spec(sides: [f64; 4]) -> BorderSpec {
        BorderSpec { sides, ..BorderSpec::uniform(WHITE, 0.0) }
    }

    #[test]
    fn uniform_border_keeps_whole_image() {
        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(200, 100, RED));
        assert_eq!(fit_layout(200, 100, 100, 100, &spec([0.0; 4])), (0, 25, 100, 50));
        let out = fit_into(&src, 100, 100, &spec([0.0; 4])).unwrap().to_rgb8();
        assert_eq!(out.get_pixel(50, 5), &Rgb(WHITE), "top border");
        assert_eq!(out.get_pixel(50, 50), &RED, "image");
        // 10% padding on every side → 80 px wide area.
        assert_eq!(fit_layout(200, 100, 100, 100, &BorderSpec::uniform(WHITE, 0.1)), (10, 30, 80, 40));
    }

    #[test]
    fn gallery_bottom_and_alignment() {
        // Thicker bottom: area is 80×65, a square image becomes 65×65 sitting on the top border.
        let b = spec([0.1, 0.1, 0.25, 0.1]);
        assert_eq!(fit_layout(100, 100, 100, 100, &b), (18, 10, 65, 65));
        let left = BorderSpec { align: [0.0, 0.0], ..b };
        assert_eq!(fit_layout(100, 100, 100, 100, &left).0, 10);
        let right = BorderSpec { align: [1.0, 1.0], ..b };
        assert_eq!(fit_layout(100, 100, 100, 100, &right).0, 25);
    }

    #[test]
    fn equal_size_caps_the_long_edge() {
        // 4:5 frame: a landscape photo fills the width (long edge 100); a portrait would be 125 tall.
        let b = BorderSpec { long_edge: Some(1.0), ..spec([0.0; 4]) };
        let (_, _, lw, lh) = fit_layout(200, 100, 100, 125, &b);
        let (_, _, pw, ph) = fit_layout(100, 200, 100, 125, &b);
        assert_eq!((lw, lh), (100, 50));
        assert_eq!((pw, ph), (50, 100), "portrait shrinks to the same long edge");
    }

    #[test]
    fn keyline_surrounds_the_image() {
        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(50, 50, RED));
        let b = BorderSpec { keyline: Some(Keyline { width: 0.02, color: [0, 0, 0] }), ..BorderSpec::uniform(WHITE, 0.25) };
        let out = fit_into(&src, 100, 100, &b).unwrap().to_rgb8();
        // Image spans 25..75; a 2 px black line sits at 23..25.
        assert_eq!(out.get_pixel(24, 50), &Rgb([0, 0, 0]));
        assert_eq!(out.get_pixel(23, 50), &Rgb([0, 0, 0]));
        assert_eq!(out.get_pixel(22, 50), &Rgb(WHITE));
        assert_eq!(out.get_pixel(25, 50), &RED);
    }

    #[test]
    fn rounded_corners_show_the_border() {
        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(80, 80, RED));
        let b = BorderSpec { radius: 0.1, ..BorderSpec::uniform(WHITE, 0.1) };
        let out = fit_into(&src, 100, 100, &b).unwrap().to_rgb8();
        assert_eq!(out.get_pixel(10, 10), &Rgb(WHITE), "corner is cut");
        assert_eq!(out.get_pixel(50, 10), &RED, "edge middle is image");
        assert_eq!(out.get_pixel(50, 50), &RED);
    }

    #[test]
    fn alpha_is_flattened_onto_the_border_color() {
        let src = DynamicImage::ImageRgba8(RgbaImage::from_pixel(100, 100, Rgba([0, 0, 0, 0])));
        let out = fit_into(&src, 50, 50, &BorderSpec::uniform([0, 0, 0], 0.0)).unwrap().to_rgb8();
        assert!(out.pixels().all(|p| p == &Rgb([0, 0, 0])));
    }

    #[test]
    fn palette_finds_the_main_colors() {
        let mut img = RgbImage::new(100, 100);
        for (x, _, p) in img.enumerate_pixels_mut() {
            *p = if x < 70 { Rgb([200, 30, 30]) } else { Rgb([20, 40, 200]) };
        }
        let pal = palette(&DynamicImage::ImageRgb8(img));
        assert_eq!(pal.dominant.len(), 2);
        assert!(pal.dominant[0][0] > 180, "red is most common: {:?}", pal.dominant);
        assert!(pal.dominant[1][2] > 180, "then blue");
        assert!(luma(&pal.dark) < luma(&pal.light));
    }

    #[test]
    fn pick_reads_the_spot() {
        let mut img = RgbImage::from_pixel(50, 50, Rgb([0, 0, 0]));
        for y in 0..50 {
            for x in 40..50 {
                img.put_pixel(x, y, Rgb([250, 250, 0]));
            }
        }
        let img = DynamicImage::ImageRgb8(img);
        assert_eq!(pick(&img, 0.95, 0.5), [250, 250, 0]);
        assert_eq!(pick(&img, 0.1, 0.5), [0, 0, 0]);
    }

    #[test]
    fn json_shape() {
        let b: BorderSpec = serde_json::from_str(r#"{"color":[1,2,3],"sides":[0.1,0.1,0.3,0.1],"keyline":{"width":0.002,"color":[0,0,0]},"longEdge":0.8}"#).unwrap();
        assert_eq!(b.align, [0.5, 0.5]);
        assert_eq!(b.long_edge, Some(0.8));
    }
}
