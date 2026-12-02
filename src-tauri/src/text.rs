//! Border text, drawn with the embedded JetBrains Mono (SIL OFL 1.1, see assets/fonts/OFL.txt).
//! The frontend mirrors the layout in CSS with the same font and a line height of
//! (ascent − descent) / em = 1.32, so the preview matches the export.
//! Film edge print uses Barlow Condensed SemiBold (OFL, assets/fonts/OFL-BarlowCondensed.txt), whose
//! vertical metrics were unified (ascent 1.0, descent 0.2 em) so CSS uses the same line box (1.2).

use std::sync::OnceLock;

use ab_glyph::{Font, FontRef, PxScale, ScaleFont, point};
use image::{Rgb, RgbImage};

static MONO_TTF: &[u8] = include_bytes!("../assets/fonts/JetBrainsMono-Regular.ttf");
static EDGE_TTF: &[u8] = include_bytes!("../assets/fonts/BarlowCondensed-SemiBold.ttf");

/// Embedded typefaces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Face {
    /// JetBrains Mono: border text.
    Mono,
    /// Barlow Condensed SemiBold: film edge print.
    Edge,
}

fn font_of(face: Face) -> &'static FontRef<'static> {
    static MONO: OnceLock<FontRef<'static>> = OnceLock::new();
    static EDGE: OnceLock<FontRef<'static>> = OnceLock::new();
    match face {
        Face::Mono => MONO.get_or_init(|| FontRef::try_from_slice(MONO_TTF).expect("embedded font is valid")),
        Face::Edge => EDGE.get_or_init(|| FontRef::try_from_slice(EDGE_TTF).expect("embedded font is valid")),
    }
}

/// ab_glyph scales by ascent − descent; CSS `font-size` is the em. Convert so both agree.
fn scale_for(face: Face, em_px: f64) -> PxScale {
    let f = font_of(face);
    let em = f.units_per_em().unwrap_or(1000.0) as f64;
    PxScale::from((em_px * f.height_unscaled() as f64 / em) as f32)
}

/// Width of `text` in em, without kerning (the edge font has no kerning; CSS sets `font-kerning: none`).
pub fn advance_em(face: Face, text: &str) -> f64 {
    let f = font_of(face);
    let em = f.units_per_em().unwrap_or(1000.0) as f64;
    text.chars().map(|c| f.h_advance_unscaled(f.glyph_id(c)) as f64).sum::<f64>() / em
}

/// Line box of one line of text at `em_px`: (width, ascent, descent below baseline, both positive).
pub fn measure(text: &str, em_px: f64) -> (f64, f64, f64) {
    measure_face(Face::Mono, text, em_px)
}

/// `measure` for any face.
pub fn measure_face(face: Face, text: &str, em_px: f64) -> (f64, f64, f64) {
    let f = font_of(face).as_scaled(scale_for(face, em_px));
    let mut w = 0.0f32;
    let mut prev = None;
    for c in text.chars() {
        let id = f.glyph_id(c);
        if let Some(p) = prev {
            w += f.kern(p, id);
        }
        w += f.h_advance(id);
        prev = Some(id);
    }
    (w as f64, f.ascent() as f64, -f.descent() as f64)
}

/// Draw one line with its left edge at `x` and baseline at `baseline` (anti-aliased, clipped to the canvas).
pub fn draw(canvas: &mut RgbImage, text: &str, em_px: f64, x: f64, baseline: f64, color: [u8; 3]) {
    draw_face(Face::Mono, canvas, text, em_px, x, baseline, color);
}

/// `draw` for any face.
pub fn draw_face(face: Face, canvas: &mut RgbImage, text: &str, em_px: f64, x: f64, baseline: f64, color: [u8; 3]) {
    let scale = scale_for(face, em_px);
    let font = font_of(face);
    let f = font.as_scaled(scale);
    let (cw, ch) = (canvas.width() as i32, canvas.height() as i32);
    let mut pen = x as f32;
    let mut prev = None;
    for c in text.chars() {
        let id = f.glyph_id(c);
        if let Some(p) = prev {
            pen += f.kern(p, id);
        }
        let glyph = id.with_scale_and_position(scale, point(pen, baseline as f32));
        pen += f.h_advance(id);
        prev = Some(id);
        let Some(outline) = font.outline_glyph(glyph) else { continue };
        let bb = outline.px_bounds();
        outline.draw(|gx, gy, cov| {
            let (px, py) = (bb.min.x as i32 + gx as i32, bb.min.y as i32 + gy as i32);
            if px < 0 || py < 0 || px >= cw || py >= ch || cov <= 0.0 {
                return;
            }
            let a = cov.min(1.0) as f64;
            let p: &mut Rgb<u8> = canvas.get_pixel_mut(px as u32, py as u32);
            for i in 0..3 {
                p.0[i] = (p.0[i] as f64 * (1.0 - a) + color[i] as f64 * a).round() as u8;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monospace_metrics() {
        let (w1, a, d) = measure("A", 100.0);
        let (w5, ..) = measure("ABCDE", 100.0);
        // JetBrains Mono: advance 0.6 em, ascent 1.02 em, descent 0.3 em.
        assert!((w1 - 60.0).abs() < 0.5, "{w1}");
        assert!((w5 - 300.0).abs() < 1.0, "{w5}");
        assert!((a - 102.0).abs() < 0.5 && (d - 30.0).abs() < 0.5, "{a} {d}");
        assert_eq!(measure("", 50.0).0, 0.0);
    }

    #[test]
    fn edge_face_metrics() {
        // Unified metrics: ascent 1.0 em, descent 0.2 em → line box 1.2 em (CSS line-height in the preview).
        let (_, a, d) = measure_face(Face::Edge, "A", 100.0);
        assert!((a - 100.0).abs() < 0.5 && (d - 20.0).abs() < 0.5, "{a} {d}");
        // Condensed and proportional; width equals the sum of advances (no kerning).
        let (w, ..) = measure_face(Face::Edge, "PORTRA 160", 100.0);
        assert!((w - advance_em(Face::Edge, "PORTRA 160") * 100.0).abs() < 0.5);
        assert!(advance_em(Face::Edge, "I") < advance_em(Face::Edge, "M"));
        assert!(advance_em(Face::Edge, "PORTRA 160") < advance_em(Face::Mono, "PORTRA 160"));
    }

    #[test]
    fn draws_ink_where_asked_and_clips() {
        let mut img = RgbImage::from_pixel(200, 60, Rgb([255, 255, 255]));
        draw(&mut img, "Portra 400", 20.0, 10.0, 40.0, [0, 0, 0]);
        let ink: Vec<_> = img.enumerate_pixels().filter(|(_, _, p)| p.0[0] < 128).map(|(x, y, _)| (x, y)).collect();
        assert!(ink.len() > 50);
        // Glyphs sit between the cap height and the baseline (+ a little for descenders).
        assert!(ink.iter().all(|&(x, y)| x >= 10 && (40 - 20..=40 + 6).contains(&y)), "ink outside the line box");
        // Text running off the canvas must not panic.
        draw(&mut img, "a long line that does not fit at all", 30.0, 150.0, 70.0, [0, 0, 0]);
    }
}
