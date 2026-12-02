//! "Fit + border" rendering: the whole photo placed on a solid frame, with per-side borders,
//! alignment, an equal-size cap, an optional keyline and rounded corners.
//! Pure (no Tauri types); mirrored by `fitLayout` in `src/crop.ts` for the live preview.

use image::{DynamicImage, Rgb, RgbImage};
use serde::{Deserialize, Serialize};

use crate::film::{self, FilmSpec};
use crate::imaging::{crop_resize, to_rgb_on};
use crate::text;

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

/// One line of text in the border below (or above) the photo. Tokens are already expanded by the frontend.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BorderText {
    pub text: String,
    /// Font size (em) as a fraction of the frame's shorter side; shrunk to fit a thin border.
    pub size: f64,
    pub color: [u8; 3],
    /// 0 = aligned with the photo's left edge, 0.5 = centered under it, 1 = right edge.
    pub align: f64,
    /// In the top border instead of the bottom one.
    #[serde(default)]
    pub top: bool,
}

/// Line height of border text in em ((ascent − descent) / em of JetBrains Mono); `fitText` in TS uses the same.
pub const TEXT_LINE: f64 = 1.32;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
    #[serde(default)]
    pub text: Option<BorderText>,
    /// 35mm film strip (rebate, sprocket holes, edge print) between the border and the photo.
    #[serde(default)]
    pub film: Option<FilmSpec>,
}

impl BorderSpec {
    pub fn uniform(color: [u8; 3], padding: f64) -> Self {
        BorderSpec { color, sides: [padding; 4], align: center(), keyline: None, radius: 0.0, long_edge: None, text: None, film: None }
    }
}

type Box4 = (u32, u32, u32, u32);

/// Image box (x, y, w, h) in pixels for an iw×ih photo inside a W×H frame.
pub fn fit_layout(iw: u32, ih: u32, w: u32, h: u32, b: &BorderSpec) -> Box4 {
    fit_boxes(iw, ih, w, h, b).1
}

/// (content, photo) boxes in pixels. The content box is the photo plus the film strip when there is one,
/// otherwise the photo itself; it is what gets fitted into the free area and aligned.
pub fn fit_boxes(iw: u32, ih: u32, w: u32, h: u32, b: &BorderSpec) -> (Box4, Box4) {
    let short = w.min(h) as f64;
    let [t, r, bo, l] = b.sides.map(|f| (f.clamp(0.0, 0.45) * short).round());
    let aw = (w as f64 - l - r).max(1.0);
    let ah = (h as f64 - t - bo).max(1.0);
    let (iwf, ihf) = (iw.max(1) as f64, ih.max(1) as f64);
    let vertical = film::is_vertical(iwf, ihf);
    // Film rebate per unit of photo short side.
    let (gx, gy) = if b.film.is_some() { film::margins(1.0, vertical) } else { (0.0, 0.0) };
    let ps = iwf.min(ihf);
    let mut s = (aw / (iwf + 2.0 * gx * ps)).min(ah / (ihf + 2.0 * gy * ps));
    if let Some(le) = b.long_edge.filter(|v| *v > 0.0) {
        s = s.min(le * short / iwf.max(ihf));
    }
    let mut fw = (iwf * s).round().clamp(1.0, aw);
    let mut fh = (ihf * s).round().clamp(1.0, ah);
    let (mx, my) = ((gx * fw.min(fh)).round(), (gy * fw.min(fh)).round());
    // Rounding the rebate can overshoot the free area by a pixel: take it from the photo.
    fw = (fw - (fw + 2.0 * mx - aw).max(0.0)).max(1.0);
    fh = (fh - (fh + 2.0 * my - ah).max(0.0)).max(1.0);
    let (cw, ch) = (fw + 2.0 * mx, fh + 2.0 * my);
    let x = (l + (aw - cw).max(0.0) * b.align[0].clamp(0.0, 1.0)).round();
    let y = (t + (ah - ch).max(0.0) * b.align[1].clamp(0.0, 1.0)).round();
    let content = (x as u32, y as u32, cw as u32, ch as u32);
    let photo = ((x + mx) as u32, (y + my) as u32, fw as u32, fh as u32);
    (content, photo)
}

/// Anti-aliased coverage (0..1) of the pixel centered at (px, py) by a rounded rectangle, with the edge
/// ramp spread over `soft` pixels (1 = plain anti-aliasing).
fn coverage_soft(px: f64, py: f64, (x0, y0, x1, y1): (f64, f64, f64, f64), r: f64, soft: f64) -> f64 {
    let (hw, hh) = ((x1 - x0) / 2.0, (y1 - y0) / 2.0);
    let r = r.min(hw).min(hh).max(0.0);
    let qx = (px - (x0 + hw)).abs() - (hw - r);
    let qy = (py - (y0 + hh)).abs() - (hh - r);
    let d = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r;
    (0.5 - d / soft.max(1.0)).clamp(0.0, 1.0)
}

fn blend(dst: &mut Rgb<u8>, src: [u8; 3], a: f64) {
    for c in 0..3 {
        dst[c] = (dst[c] as f64 * (1.0 - a) + src[c] as f64 * a).round() as u8;
    }
}

/// Fill a (rounded) rectangle given in float pixel coordinates.
pub(crate) fn fill_rect(canvas: &mut RgbImage, rect: (f64, f64, f64, f64), r: f64, color: [u8; 3]) {
    fill_rect_soft(canvas, rect, r, color, 1.0);
}

/// `fill_rect` with a soft edge `soft` pixels wide (centered on the edge).
pub(crate) fn fill_rect_soft(canvas: &mut RgbImage, rect: (f64, f64, f64, f64), r: f64, color: [u8; 3], soft: f64) {
    let (w, h) = canvas.dimensions();
    let pad = soft.max(1.0) / 2.0;
    let (x0, y0, x1, y1) = rect;
    let (sx, sy) = ((x0 - pad).floor().max(0.0) as u32, (y0 - pad).floor().max(0.0) as u32);
    let (ex, ey) = (((x1 + pad).ceil().max(0.0) as u32).min(w), ((y1 + pad).ceil().max(0.0) as u32).min(h));
    for y in sy..ey {
        for x in sx..ex {
            let a = coverage_soft(x as f64 + 0.5, y as f64 + 0.5, rect, r, soft);
            if a > 0.0 {
                blend(canvas.get_pixel_mut(x, y), color, a);
            }
        }
    }
}

/// Fit the whole image inside a W×H frame according to `b`.
pub fn fit_into(src: &DynamicImage, w: u32, h: u32, b: &BorderSpec) -> Result<DynamicImage, String> {
    let (w, h) = (w.max(1), h.max(1));
    let (content, photo) = fit_boxes(src.width(), src.height(), w, h, b);
    let (x, y, fw, fh) = photo;
    let scaled = crop_resize(src, (0.0, 0.0, src.width() as f64, src.height() as f64), (fw, fh))?;
    let inner = to_rgb_on(scaled, b.color);
    let mut canvas = RgbImage::from_pixel(w, h, Rgb(b.color));
    let short = w.min(h) as f64;
    let mut radius = b.radius.clamp(0.0, 0.25) * short;
    let mut soft = 1.0;
    let rect = (x as f64, y as f64, (x + fw) as f64, (y + fh) as f64);
    if let Some(f) = b.film.as_ref() {
        film::draw(&mut canvas, f, content, photo, b.color);
        // Camera gate: slightly rounded, soft-edged frame.
        let (gr, gs) = film::gate(f, fw.min(fh) as f64);
        radius = radius.max(gr);
        soft = gs;
    }

    if let Some(k) = b.keyline.filter(|k| k.width > 0.0) {
        let kw = (k.width.clamp(0.0, 0.05) * short).max(1.0);
        let outer = (rect.0 - kw, rect.1 - kw, rect.2 + kw, rect.3 + kw);
        fill_rect(&mut canvas, outer, if radius > 0.0 { radius + kw } else { 0.0 }, k.color);
    }

    if radius <= 0.0 && soft <= 1.0 {
        image::imageops::replace(&mut canvas, &inner, x as i64, y as i64);
    } else {
        for (ix, iy, p) in inner.enumerate_pixels() {
            let (cx, cy) = (x + ix, y + iy);
            let a = coverage_soft(cx as f64 + 0.5, cy as f64 + 0.5, rect, radius, soft);
            if a > 0.0 {
                blend(canvas.get_pixel_mut(cx, cy), p.0, a);
            }
        }
    }
    if let Some(t) = b.text.as_ref() {
        // Next to the film strip when there is one, else next to the photo.
        draw_text(&mut canvas, t, content);
    }
    Ok(DynamicImage::ImageRgb8(canvas))
}

/// Font size (em px) and baseline for border text: centered vertically in the band between the photo
/// and the frame edge, shrunk so the line box fits the band. `None` when there is no room.
pub fn text_layout(t: &BorderText, w: u32, h: u32, photo: (u32, u32, u32, u32)) -> Option<(f64, f64, f64)> {
    let short = w.min(h) as f64;
    let (x, y, fw, fh) = (photo.0 as f64, photo.1 as f64, photo.2 as f64, photo.3 as f64);
    let (band0, band1) = if t.top { (0.0, y) } else { (y + fh, h as f64) };
    let band = band1 - band0;
    let em = (t.size.clamp(0.0, 0.2) * short).min(band / TEXT_LINE);
    if t.text.trim().is_empty() || em < 4.0 {
        return None;
    }
    let (tw, asc, desc) = text::measure(&t.text, em);
    let mut left = x + (fw - tw) * t.align.clamp(0.0, 1.0);
    if tw < w as f64 {
        left = left.clamp(0.0, w as f64 - tw);
    }
    let baseline = band0 + (band - (asc + desc)) / 2.0 + asc;
    Some((em, left, baseline))
}

fn draw_text(canvas: &mut RgbImage, t: &BorderText, photo: (u32, u32, u32, u32)) {
    if let Some((em, left, baseline)) = text_layout(t, canvas.width(), canvas.height(), photo) {
        text::draw(canvas, &t.text, em, left, baseline, t.color);
    }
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
        let left = BorderSpec { align: [0.0, 0.0], ..b.clone() };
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
    fn border_text_json_from_frontend() {
        let b: BorderSpec = serde_json::from_str(
            r#"{"color":[255,255,255],"sides":[0.04,0.04,0.16,0.04],"align":[0.5,0.5],"keyline":null,"radius":0,"longEdge":null,
               "text":{"text":"Portra 400","size":0.02,"color":[0,0,0],"align":0,"top":false}}"#,
        )
        .unwrap();
        assert_eq!(b.text.unwrap().text, "Portra 400");
    }

    #[test]
    fn border_text_stays_in_the_border() {
        // Polaroid-like: thick bottom band; black text must land only in that band, never on the photo.
        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(100, 100, RED));
        let text = BorderText { text: "Portra 400 · M6".into(), size: 0.04, color: [0, 0, 0], align: 0.0, top: false };
        let b = BorderSpec { text: Some(text.clone()), ..spec([0.05, 0.05, 0.25, 0.05]) };
        let (x, y, fw, fh) = fit_layout(100, 100, 400, 400, &b);
        let out = fit_into(&src, 400, 400, &b).unwrap().to_rgb8();
        let ink: Vec<_> = out.enumerate_pixels().filter(|(_, _, p)| p.0[1] < 128 && p.0[0] < 128).map(|(px, py, _)| (px, py)).collect();
        assert!(ink.len() > 30, "text was drawn");
        assert!(ink.iter().all(|&(_, py)| py >= y + fh), "text never overlaps the photo");
        assert!(ink.iter().all(|&(px, _)| px >= x), "left-aligned with the photo");
        assert_eq!(out.get_pixel(x + fw / 2, y + fh / 2), &RED);

        // A thin top band shrinks the text to fit; an empty band draws nothing.
        let top = BorderText { top: true, size: 0.2, ..text.clone() };
        let (em, _, base) = text_layout(&top, 400, 400, (20, 10, 360, 300)).unwrap();
        assert!(em <= 10.0 / TEXT_LINE + 1e-9 && base <= 10.0);
        assert!(text_layout(&top, 400, 400, (20, 0, 360, 300)).is_none());
        assert!(text_layout(&BorderText { text: "  ".into(), ..text }, 400, 400, (20, 10, 360, 300)).is_none());
    }

    #[test]
    fn film_strip_wraps_the_photo() {
        let film = FilmSpec { label: "PORTRA 160".into(), frame: "01".into(), ink: [240, 160, 60], rebate: [20, 18, 15], marks: true, realism: 0.0, backlit: false };
        let b = BorderSpec { film: Some(film.clone()), ..BorderSpec::uniform(WHITE, 0.05) };
        // Landscape 3:2 in a 4:5 frame: rebate above/below, small gap left/right, all inside the border.
        let (c, p) = fit_boxes(300, 200, 1080, 1350, &b);
        assert_eq!(c.0, 54, "content fills the width inside the 5% border");
        assert_eq!(c.2, 1080 - 108);
        assert!(p.1 - c.1 > p.0 - c.0, "thicker rebate across the strip");
        assert_eq!((p.2 as f64 / p.3 as f64 * 100.0).round(), 150.0, "photo keeps its ratio");
        assert_eq!(fit_layout(300, 200, 1080, 1350, &b), p);
        // Portrait: the strip runs vertically.
        let (c, p) = fit_boxes(200, 300, 1080, 1350, &b);
        assert!(p.0 - c.0 > p.1 - c.1);
        // No film: content == photo, same as before.
        let plain = BorderSpec::uniform(WHITE, 0.1);
        let (c, p) = fit_boxes(200, 100, 100, 100, &plain);
        assert_eq!(c, p);

        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(300, 200, RED));
        let text = BorderText { text: "M6".into(), size: 0.03, color: [0, 0, 0], align: 0.0, top: false };
        let b = BorderSpec { text: Some(text), ..b };
        let (c, p) = fit_boxes(300, 200, 1080, 1350, &b);
        let out = fit_into(&src, 1080, 1350, &b).unwrap().to_rgb8();
        assert_eq!(out.get_pixel(p.0 + p.2 / 2, p.1 + p.3 / 2), &RED);
        assert_eq!(out.get_pixel(c.0 + 2, p.1 + p.3 / 2), &Rgb([20, 18, 15]), "rebate beside the photo");
        assert_eq!(out.get_pixel(20, 20), &Rgb(WHITE));
        // Border text sits below the strip, not just below the photo.
        let inside = |x: u32, y: u32| x >= c.0 && x < c.0 + c.2 && y >= c.1 && y < c.1 + c.3;
        let black: Vec<_> = out.enumerate_pixels().filter(|(x, y, q)| !inside(*x, *y) && q.0.iter().all(|v| *v < 60)).map(|(_, y, _)| y).collect();
        assert!(!black.is_empty() && black.iter().all(|&y| y >= c.1 + c.3));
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
