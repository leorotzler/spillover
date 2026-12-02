//! 35mm film strip around the photo: rebate, sprocket holes and edge printing (frame number, stock name,
//! barcode-style marks). Pure (no Tauri types); mirrored by `filmMarks` / `fitLayout` in `src/border.ts`.
//!
//! Geometry is defined in "strip space" in units of the photo's short side `s` (24 mm on real film):
//! `u` runs along the strip from the start of the content box, `v` runs across it, outward from the
//! photo edge. Side A is the top (horizontal strip) or right (vertical strip); side B the opposite side.
//! Portrait photos get a vertical strip, i.e. the horizontal layout turned 90° clockwise.
//!
//! `realism` (0..1) softens the clean drawing the way a scan looks: glowing, slightly blurred edge print,
//! a film base with grain and a lighter tone toward the photo, soft-edged holes with a dark rim, and a
//! rounded, soft camera gate around the photo (applied by `border::fit_into` via `gate`).

use image::RgbImage;
use serde::{Deserialize, Serialize};

use crate::border::{fill_rect, fill_rect_soft};
use crate::text::{self, Face};

/// Rebate across the strip on each long side of the photo.
pub const MARGIN: f64 = 5.5 / 24.0;
/// Frame gap at each end of the strip.
pub const GAP: f64 = 1.0 / 24.0;
pub const HOLE_W: f64 = 2.8 / 24.0;
pub const HOLE_H: f64 = 1.98 / 24.0;
pub const HOLE_R: f64 = 0.5 / 24.0;
pub const HOLE_PITCH: f64 = 4.75 / 24.0;
/// Distance of the holes' inner edge from the photo.
pub const HOLE_V: f64 = 1.51 / 24.0;
/// Edge-print band (v range).
pub const BAND: (f64, f64) = (3.6 / 24.0, 5.4 / 24.0);
/// Edge-print font size (em, Barlow Condensed); the line box (1.2 em) fits the band.
pub const EM: f64 = 1.45 / 24.0;
/// Line box of the edge font in em ((ascent − descent) / em); CSS line-height in the preview.
pub const EDGE_LINE: f64 = 1.2;
/// Scanner light; backlit holes mix it into the border color (`BACKLIT_MIX`).
pub const BACKLIT: [u8; 3] = [244, 246, 250];
pub const BACKLIT_MIX: f64 = 0.35;
/// Film-base tone near the photo at full realism (mixed into the rebate color).
pub const LIFT: [u8; 3] = [78, 62, 48];
/// Realism effect sizes (units of s, scaled by realism). Kept small: at 1080 px s ≈ 800 px, so
/// 0.01 mm ≈ 0.33 px; anything much larger reads as blur at full size even if the preview looks crisp.
pub const GATE_R: f64 = 0.3 / 24.0;
pub const GATE_SOFT: f64 = 0.04 / 24.0;
pub const HOLE_SOFT: f64 = 0.02 / 24.0;
pub const RIM: f64 = 0.08 / 24.0;
pub const RIM_SOFT: f64 = 0.08 / 24.0;
pub const INK_SOFT: f64 = 0.012 / 24.0;
pub const GLOW: f64 = 0.15 / 24.0;
/// Glow strength at full realism.
pub const GLOW_ALPHA: f64 = 0.35;
/// Grain amplitude in 8-bit levels at full realism.
pub const GRAIN: f64 = 9.0;
const BAR_UNIT: f64 = 0.4 / 24.0;
/// Decorative DX-style bar pattern (1 = bar).
const BARS: &[u8] = b"1101001110100110111001011";
/// Space between marks along the strip.
const SPACE: f64 = 1.2 / 24.0;
const TRI: f64 = 1.0 / 24.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilmSpec {
    /// Stock name, already expanded and uppercased by the frontend.
    #[serde(default)]
    pub label: String,
    /// Frame number, already expanded.
    #[serde(default)]
    pub frame: String,
    pub ink: [u8; 3],
    pub rebate: [u8; 3],
    /// Barcode bars and the "{frame}A ▸" mark on side B.
    #[serde(default)]
    pub marks: bool,
    /// 0 = clean drawing, 1 = full scan look.
    #[serde(default)]
    pub realism: f64,
    /// Holes show scanner light instead of the border color.
    #[serde(default)]
    pub backlit: bool,
}

fn mix(a: [u8; 3], b: [u8; 3], t: f64) -> [u8; 3] {
    let t = t.clamp(0.0, 1.0);
    [0, 1, 2].map(|i| (a[i] as f64 + (b[i] as f64 - a[i] as f64) * t).round() as u8)
}

/// Film-base color at `t` across the rebate (0 = film edge, 1 = photo edge). Mirrored by the preview gradient.
pub fn base_color(f: &FilmSpec, t: f64) -> [u8; 3] {
    mix(f.rebate, LIFT, 0.4 * f.realism.clamp(0.0, 1.0) * t)
}

/// Hole fill and rim colors. Holes always follow the border color; backlit lifts it toward scanner light.
pub fn hole_colors(f: &FilmSpec, border: [u8; 3]) -> ([u8; 3], [u8; 3]) {
    let hole = if f.backlit { mix(border, BACKLIT, BACKLIT_MIX) } else { border };
    (hole, mix(hole, f.rebate, 0.5 * f.realism.clamp(0.0, 1.0)))
}

/// Camera gate around the photo for a photo short side of `s` px: (corner radius, edge softness) in px.
pub fn gate(f: &FilmSpec, s: f64) -> (f64, f64) {
    let r = f.realism.clamp(0.0, 1.0);
    (r * GATE_R * s, (r * GATE_SOFT * s).max(1.0))
}

#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Hole,
    Bar,
    /// Triangle pointing along +u.
    Tri,
    Text(String),
}

/// One mark in strip space: `u..u+len` along, `v0..v1` across (outward from the photo).
#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub kind: Kind,
    pub side_b: bool,
    pub u: f64,
    pub len: f64,
    pub v0: f64,
    pub v1: f64,
}

/// Strip runs vertically (portrait photo).
pub fn is_vertical(iw: f64, ih: f64) -> bool {
    ih > iw
}

/// Rebate on (left/right, top/bottom) of a photo with short side `s`.
pub fn margins(s: f64, vertical: bool) -> (f64, f64) {
    if vertical { (MARGIN * s, GAP * s) } else { (GAP * s, MARGIN * s) }
}

fn text_len(t: &str) -> f64 {
    text::advance_em(Face::Edge, t) * EM
}

fn text(t: &str, side_b: bool, u: f64) -> Mark {
    Mark { kind: Kind::Text(t.to_string()), side_b, u, len: text_len(t), v0: BAND.0, v1: BAND.1 }
}

/// Bar runs starting at `u`; returns the marks and the pattern length.
fn bars(u: f64) -> (Vec<Mark>, f64) {
    let mut out = Vec::new();
    let mut i = 0;
    while i < BARS.len() {
        if BARS[i] == b'1' {
            let start = i;
            while i < BARS.len() && BARS[i] == b'1' {
                i += 1;
            }
            out.push(Mark { kind: Kind::Bar, side_b: true, u: u + start as f64 * BAR_UNIT, len: (i - start) as f64 * BAR_UNIT, v0: BAND.0, v1: BAND.1 });
        } else {
            i += 1;
        }
    }
    (out, BARS.len() as f64 * BAR_UNIT)
}

/// All marks for a strip of length `l` (in units of the photo's short side).
pub fn marks(l: f64, label: &str, frame: &str, with_marks: bool) -> Vec<Mark> {
    let mut out = Vec::new();
    // Sprocket holes: whole holes only, centered along the strip, on both sides.
    if l >= HOLE_W {
        let n = ((l - HOLE_W) / HOLE_PITCH).floor() as usize + 1;
        let u0 = (l - (n - 1) as f64 * HOLE_PITCH - HOLE_W) / 2.0;
        for i in 0..n {
            for side_b in [false, true] {
                out.push(Mark { kind: Kind::Hole, side_b, u: u0 + i as f64 * HOLE_PITCH, len: HOLE_W, v0: HOLE_V, v1: HOLE_V + HOLE_H });
            }
        }
    }
    let frame = frame.trim();
    let label = label.trim();
    let start = 0.08 * l;
    let after_frame = if frame.is_empty() { start } else { start + text_len(frame) + SPACE };

    // Side A: frame number, then the stock name.
    if !frame.is_empty() {
        out.push(text(frame, false, start));
    }
    if !label.is_empty() {
        out.push(text(label, false, (0.25 * l).max(after_frame)));
    }

    // Side B: frame number, bars, "{frame}A" + arrow, bars. Marks that don't fit are left out.
    if !frame.is_empty() {
        out.push(text(frame, true, start));
    }
    if with_marks {
        let end = l - GAP;
        let mut u = after_frame;
        let (b1, n1) = bars(u);
        if u + n1 <= end {
            out.extend(b1);
            u += n1 + SPACE;
        }
        if !frame.is_empty() {
            let fa = format!("{frame}A");
            let tw = text_len(&fa);
            if u + tw + SPACE / 2.0 + TRI <= end {
                out.push(text(&fa, true, u));
                let c = (BAND.0 + BAND.1) / 2.0;
                out.push(Mark { kind: Kind::Tri, side_b: true, u: u + tw + SPACE / 2.0, len: TRI, v0: c - TRI * 0.4, v1: c + TRI * 0.4 });
                u += tw + SPACE / 2.0 + TRI + SPACE;
            }
        }
        let (b2, n2) = bars(u);
        if u + n2 <= end {
            out.extend(b2);
        }
    }
    out
}

/// A mark's rectangle (x0, y0, x1, y1) in frame pixels. `content` and `photo` are (x, y, w, h).
pub fn place(m: &Mark, content: (f64, f64, f64, f64), photo: (f64, f64, f64, f64), vertical: bool) -> (f64, f64, f64, f64) {
    let (cx, cy, ..) = content;
    let (px, py, pw, ph) = photo;
    let s = pw.min(ph);
    let (a, b) = (m.u * s, (m.u + m.len) * s);
    let (v0, v1) = (m.v0 * s, m.v1 * s);
    match (vertical, m.side_b) {
        (false, false) => (cx + a, py - v1, cx + b, py - v0),
        (false, true) => (cx + a, py + ph + v0, cx + b, py + ph + v1),
        (true, false) => (px + pw + v0, cy + a, px + pw + v1, cy + b),
        (true, true) => (px - v1, cy + a, px - v0, cy + b),
    }
}

/// Anti-aliased triangle (supersampled), clipped to the canvas.
fn fill_tri(canvas: &mut RgbImage, pts: [(f64, f64); 3], color: [u8; 3]) {
    let (w, h) = canvas.dimensions();
    let xs = pts.map(|p| p.0);
    let ys = pts.map(|p| p.1);
    let (sx, ex) = (xs.iter().cloned().fold(f64::MAX, f64::min).floor().max(0.0) as u32, (xs.iter().cloned().fold(f64::MIN, f64::max).ceil() as u32).min(w));
    let (sy, ey) = (ys.iter().cloned().fold(f64::MAX, f64::min).floor().max(0.0) as u32, (ys.iter().cloned().fold(f64::MIN, f64::max).ceil() as u32).min(h));
    let edge = |a: (f64, f64), b: (f64, f64), p: (f64, f64)| (b.0 - a.0) * (p.1 - a.1) - (b.1 - a.1) * (p.0 - a.0);
    let area = edge(pts[0], pts[1], pts[2]);
    if area.abs() < 1e-9 {
        return;
    }
    const N: u32 = 4;
    for y in sy..ey {
        for x in sx..ex {
            let mut hit = 0;
            for j in 0..N {
                for i in 0..N {
                    let p = (x as f64 + (i as f64 + 0.5) / N as f64, y as f64 + (j as f64 + 0.5) / N as f64);
                    let e = [edge(pts[0], pts[1], p), edge(pts[1], pts[2], p), edge(pts[2], pts[0], p)];
                    if e.iter().all(|v| v * area >= 0.0) {
                        hit += 1;
                    }
                }
            }
            if hit > 0 {
                let a = hit as f64 / (N * N) as f64;
                let px = canvas.get_pixel_mut(x, y);
                for c in 0..3 {
                    px.0[c] = (px.0[c] as f64 * (1.0 - a) + color[c] as f64 * a).round() as u8;
                }
            }
        }
    }
}

/// Text centered across its band, rotated 90° clockwise on a vertical strip, clipped to `clip` (x0, y0, x1, y1).
fn draw_text(canvas: &mut RgbImage, t: &str, rect: (f64, f64, f64, f64), em: f64, vertical: bool, color: [u8; 3], clip: (f64, f64, f64, f64)) {
    let (x0, y0, x1, y1) = rect;
    let band = if vertical { x1 - x0 } else { y1 - y0 };
    let (tw, asc, desc) = text::measure_face(Face::Edge, t, em);
    let (mw, mh) = ((tw + em).ceil().max(1.0) as u32, band.ceil().max(1.0) as u32);
    // Coverage mask: white text on black, horizontal.
    let mut mask = RgbImage::new(mw, mh);
    let baseline = (band - (asc + desc)) / 2.0 + asc;
    text::draw_face(Face::Edge, &mut mask, t, em, 0.0, baseline, [255, 255, 255]);
    let mask = if vertical { image::imageops::rotate90(&mask) } else { mask };
    let (ox, oy) = (x0.round() as i64, y0.round() as i64);
    let (w, h) = canvas.dimensions();
    for (mx, my, p) in mask.enumerate_pixels() {
        let a = p.0[0] as f64 / 255.0;
        if a <= 0.0 {
            continue;
        }
        let (cx, cy) = (ox + mx as i64, oy + my as i64);
        if cx < 0 || cy < 0 || cx as u32 >= w || cy as u32 >= h {
            continue;
        }
        let (fx, fy) = (cx as f64 + 0.5, cy as f64 + 0.5);
        if fx < clip.0 || fy < clip.1 || fx > clip.2 || fy > clip.3 {
            continue;
        }
        let px = canvas.get_pixel_mut(cx as u32, cy as u32);
        for c in 0..3 {
            px.0[c] = (px.0[c] as f64 * (1.0 - a) + color[c] as f64 * a).round() as u8;
        }
    }
}

/// Cheap Gaussian approximation: three box blurs (horizontal + vertical) over a w×h buffer.
fn blur(buf: &[f32], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    let mut out = buf.to_vec();
    let r = (((12.0 * sigma * sigma / 3.0 + 1.0).sqrt() - 1.0) / 2.0).round() as usize;
    if r == 0 || w == 0 || h == 0 {
        return out;
    }
    let mut tmp = vec![0f32; w.max(h)];
    let pass = |data: &mut [f32], n: usize, stride: usize, start: usize, tmp: &mut [f32]| {
        let k = 1.0 / (2 * r + 1) as f32;
        let at = |i: isize| -> f32 { data[start + (i.clamp(0, n as isize - 1) as usize) * stride] };
        let mut acc: f32 = (-(r as isize)..=r as isize).map(at).sum();
        for i in 0..n {
            tmp[i] = acc * k;
            acc += at(i as isize + r as isize + 1) - at(i as isize - r as isize);
        }
        for i in 0..n {
            data[start + i * stride] = tmp[i];
        }
    };
    for _ in 0..3 {
        for y in 0..h {
            pass(&mut out, w, 1, y * w, &mut tmp);
        }
        for x in 0..w {
            pass(&mut out, h, w, x, &mut tmp);
        }
    }
    out
}

/// Deterministic grain in [-1, 1] for a pixel.
fn grain(x: u32, y: u32) -> f64 {
    let mut v = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77);
    v ^= v >> 15;
    v = v.wrapping_mul(0x2C1B_3C6D);
    v ^= v >> 12;
    (v & 0xFFFF) as f64 / 32767.5 - 1.0
}

/// Draw the strip: film base over the content box, holes (backlit or border color), edge printing.
/// `content` and `photo` are pixel rects (x, y, w, h); the photo is drawn afterwards by the caller.
pub fn draw(canvas: &mut RgbImage, f: &FilmSpec, content: (u32, u32, u32, u32), photo: (u32, u32, u32, u32), border: [u8; 3]) {
    let (cw, chh) = canvas.dimensions();
    let content = (content.0.min(cw), content.1.min(chh), content.2.min(cw - content.0.min(cw)), content.3.min(chh - content.1.min(chh)));
    let c = (content.0 as f64, content.1 as f64, content.2 as f64, content.3 as f64);
    let p = (photo.0 as f64, photo.1 as f64, photo.2 as f64, photo.3 as f64);
    let vertical = is_vertical(p.2, p.3);
    let s = p.2.min(p.3);
    let r = f.realism.clamp(0.0, 1.0);

    // Film base: lighter toward the photo, with grain.
    let margin = if vertical { p.0 - c.0 } else { p.1 - c.1 }.max(1.0);
    for y in content.1..content.1 + content.3 {
        for x in content.0..content.0 + content.2 {
            let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
            let d = if vertical { (fx - c.0).min(c.0 + c.2 - fx) } else { (fy - c.1).min(c.1 + c.3 - fy) };
            let mut col = base_color(f, (d / margin).clamp(0.0, 1.0));
            if r > 0.0 {
                let g = grain(x, y) * GRAIN * r;
                col = col.map(|v| (v as f64 + g).round().clamp(0.0, 255.0) as u8);
            }
            canvas.put_pixel(x, y, image::Rgb(col));
        }
    }
    if s <= 0.0 {
        return;
    }
    let l = if vertical { c.3 } else { c.2 } / s;
    let marks = marks(l, &f.label, &f.frame, f.marks);

    // Holes: soft edge, dark rim fading into the lit center.
    let (hole, rim) = hole_colors(f, border);
    let rim_w = r * RIM * s;
    for m in marks.iter().filter(|m| m.kind == Kind::Hole) {
        let q = place(m, c, p, vertical);
        let soft = (r * HOLE_SOFT * s).max(1.0);
        if rim_w >= 0.5 {
            fill_rect_soft(canvas, q, HOLE_R * s, rim, soft);
            let inner = (q.0 + rim_w, q.1 + rim_w, q.2 - rim_w, q.3 - rim_w);
            fill_rect_soft(canvas, inner, (HOLE_R * s - rim_w).max(0.0), hole, (r * RIM_SOFT * s).max(1.0));
        } else {
            fill_rect_soft(canvas, q, HOLE_R * s, hole, soft);
        }
    }

    // Edge print: drawn as a coverage mask over the content box, then softened and given a glow.
    let (mw, mh) = (content.2, content.3);
    if mw == 0 || mh == 0 {
        return;
    }
    let mut ink = RgbImage::new(mw, mh);
    let off = |q: (f64, f64, f64, f64)| (q.0 - c.0, q.1 - c.1, q.2 - c.0, q.3 - c.1);
    let full = (0.0, 0.0, mw as f64, mh as f64);
    for m in &marks {
        let q = off(place(m, c, p, vertical));
        match &m.kind {
            Kind::Hole => {}
            Kind::Bar => fill_rect(&mut ink, q, 0.0, [255; 3]),
            Kind::Tri => {
                let pts = if vertical {
                    [(q.0, q.1), (q.2, q.1), ((q.0 + q.2) / 2.0, q.3)]
                } else {
                    [(q.0, q.1), (q.0, q.3), (q.2, (q.1 + q.3) / 2.0)]
                };
                fill_tri(&mut ink, pts, [255; 3]);
            }
            Kind::Text(t) => draw_text(&mut ink, t, q, EM * s, vertical, [255; 3], full),
        }
    }
    let (w, h) = (mw as usize, mh as usize);
    let mask: Vec<f32> = ink.pixels().map(|px| px.0[0] as f32 / 255.0).collect();
    let alpha: Vec<f32> = if r > 0.0 {
        let soft = blur(&mask, w, h, r * INK_SOFT * s);
        let glow = blur(&mask, w, h, GLOW * s);
        let k = (GLOW_ALPHA * r) as f32;
        soft.iter().zip(&glow).map(|(a, g)| (a + g * k).min(1.0)).collect()
    } else {
        mask
    };
    for (i, a) in alpha.iter().enumerate() {
        if *a <= 0.002 {
            continue;
        }
        let (x, y) = (content.0 + (i % w) as u32, content.1 + (i / w) as u32);
        let px = canvas.get_pixel_mut(x, y);
        for ch in 0..3 {
            px.0[ch] = (px.0[ch] as f64 * (1.0 - *a as f64) + f.ink[ch] as f64 * *a as f64).round() as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    const INK: [u8; 3] = [240, 160, 60];
    const REBATE: [u8; 3] = [20, 18, 15];
    const WHITE: [u8; 3] = [255, 255, 255];

    fn spec() -> FilmSpec {
        FilmSpec { label: "PORTRA 160".into(), frame: "36".into(), ink: INK, rebate: REBATE, marks: true, realism: 0.0, backlit: false }
    }

    #[test]
    fn holes_are_whole_and_centered() {
        let l = 1.5 + 2.0 * GAP;
        let holes: Vec<_> = marks(l, "", "", false).into_iter().filter(|m| m.kind == Kind::Hole && !m.side_b).collect();
        assert_eq!(holes.len(), 8, "8 perforations per 35mm frame");
        let first = holes.first().unwrap();
        let last = holes.last().unwrap();
        assert!(first.u >= 0.0 && last.u + last.len <= l);
        assert!((first.u - (l - last.u - last.len)).abs() < 1e-9, "centered");
        assert!(holes.iter().all(|m| m.v1 < BAND.0 && m.v1 < MARGIN));
    }

    #[test]
    fn marks_fit_inside_the_strip() {
        for l in [1.0 + 2.0 * GAP, 1.25 + 2.0 * GAP, 1.5 + 2.0 * GAP] {
            for m in marks(l, "PORTRA 160", "36", true) {
                assert!(m.v1 <= MARGIN + 1e-9 && m.v0 >= 0.0, "{m:?}");
                if !matches!(m.kind, Kind::Text(_)) {
                    assert!(m.u >= 0.0 && m.u + m.len <= l + 1e-9, "{m:?} in {l}");
                }
            }
        }
        // Without marks, side B only has the frame number (and holes).
        let b: Vec<_> = marks(1.5, "X", "7", false).into_iter().filter(|m| m.side_b && m.kind != Kind::Hole).collect();
        assert_eq!(b, vec![text("7", true, 0.08 * 1.5)]);
    }

    #[test]
    fn landscape_strip_has_holes_above_and_below() {
        let (w, h) = (600u32, 400u32);
        let photo = (60u32, 120u32, 480u32, 160u32);
        let s = 160.0;
        let (mx, my) = margins(s, false);
        let content = (photo.0 - mx.round() as u32, photo.1 - my.round() as u32, photo.2 + 2 * mx.round() as u32, photo.3 + 2 * my.round() as u32);
        let mut canvas = RgbImage::from_pixel(w, h, Rgb(WHITE));
        draw(&mut canvas, &spec(), content, photo, WHITE);
        // Rebate around the photo, white outside the content box.
        assert_eq!(canvas.get_pixel(content.0 + 1, content.1 + content.3 / 2), &Rgb(REBATE));
        assert_eq!(canvas.get_pixel(content.0 - 2, content.1 + 2), &Rgb(WHITE));
        // A hole's center is border color, in both bands.
        let l = content.2 as f64 / s;
        let hole = marks(l, "", "", false).into_iter().find(|m| m.kind == Kind::Hole).unwrap();
        let c = |side_b| {
            let r = place(&Mark { side_b, ..hole.clone() }, (content.0 as f64, content.1 as f64, 0.0, 0.0), (60.0, 120.0, 480.0, 160.0), false);
            (((r.0 + r.2) / 2.0) as u32, ((r.1 + r.3) / 2.0) as u32)
        };
        let (ax, ay) = c(false);
        let (bx, by) = c(true);
        assert!(ay < photo.1 && by > photo.1 + photo.3);
        assert_eq!(canvas.get_pixel(ax, ay), &Rgb(WHITE));
        assert_eq!(canvas.get_pixel(bx, by), &Rgb(WHITE));
        // Edge print: orange ink only inside the content box, outside the photo.
        let ink: Vec<_> = canvas.enumerate_pixels().filter(|(_, _, p)| p.0[0] > 150 && p.0[2] < 120).map(|(x, y, _)| (x, y)).collect();
        assert!(ink.len() > 100, "edge print drawn");
        assert!(ink.iter().all(|&(x, y)| x >= content.0 && x < content.0 + content.2 && (y < photo.1 || y >= photo.1 + photo.3)));
        assert!(ink.iter().any(|&(_, y)| y < photo.1) && ink.iter().any(|&(_, y)| y >= photo.1 + photo.3), "both sides printed");
    }

    #[test]
    fn portrait_strip_is_vertical() {
        let photo = (150.0, 60.0, 160.0, 240.0);
        let (mx, my) = margins(160.0, true);
        assert!(mx > my);
        let content = (photo.0 - mx, photo.1 - my, 0.0, 0.0);
        let hole = marks(1.5, "", "", false).into_iter().find(|m| m.kind == Kind::Hole).unwrap();
        let a = place(&hole, content, photo, true);
        let b = place(&Mark { side_b: true, ..hole }, content, photo, true);
        assert!(a.0 >= photo.0 + photo.2, "side A right of the photo");
        assert!(b.2 <= photo.0, "side B left of the photo");
        assert!(a.3 - a.1 > a.2 - a.0, "holes run along the strip");

        // Rotated text lands only in the side bands.
        let mut canvas = RgbImage::from_pixel(460, 360, Rgb(WHITE));
        let content = ((150.0 - mx).round() as u32, (60.0 - my).round() as u32, (160.0 + 2.0 * mx).round() as u32, (240.0 + 2.0 * my).round() as u32);
        draw(&mut canvas, &spec(), content, (150, 60, 160, 240), WHITE);
        let ink: Vec<_> = canvas.enumerate_pixels().filter(|(_, _, p)| p.0[0] > 150 && p.0[2] < 120).map(|(x, y, _)| (x, y)).collect();
        assert!(ink.len() > 100);
        assert!(ink.iter().all(|&(x, _)| x < 150 || x >= 310));
    }

    #[test]
    fn realism_stays_inside_the_strip() {
        let photo = (60u32, 120u32, 480u32, 160u32);
        let (mx, my) = margins(160.0, false);
        let content = (photo.0 - mx.round() as u32, photo.1 - my.round() as u32, photo.2 + 2 * mx.round() as u32, photo.3 + 2 * my.round() as u32);
        let f = FilmSpec { realism: 1.0, backlit: true, ..spec() };
        let mut canvas = RgbImage::from_pixel(600, 400, Rgb(WHITE));
        draw(&mut canvas, &f, content, photo, WHITE);
        let inside = |x: u32, y: u32| x >= content.0 && x < content.0 + content.2 && y >= content.1 && y < content.1 + content.3;
        assert!(canvas.enumerate_pixels().all(|(x, y, p)| inside(x, y) || p == &Rgb(WHITE)), "nothing outside the strip");
        // Base is lighter next to the photo than at the film edge (averaged over a row to beat the grain).
        let row = |y: u32| (content.0 + 4..content.0 + 30).map(|x| canvas.get_pixel(x, y).0[0] as u32).sum::<u32>();
        assert!(row(photo.1 - 2) > row(content.1 + 1));
        // Backlit hole center is the border color lifted toward scanner light; the rim is darker.
        let l = content.2 as f64 / 160.0;
        let hole = marks(l, "", "", false).into_iter().find(|m| m.kind == Kind::Hole).unwrap();
        let q = place(&hole, (content.0 as f64, content.1 as f64, 0.0, 0.0), (60.0, 120.0, 480.0, 160.0), false);
        let (hx, hy) = (((q.0 + q.2) / 2.0) as u32, ((q.1 + q.3) / 2.0) as u32);
        let (lit, _) = hole_colors(&f, WHITE);
        assert_eq!(canvas.get_pixel(hx, hy), &Rgb(lit));
        assert!(canvas.get_pixel(q.0.floor() as u32, hy).0[0] < lit[0], "darker edge");
        // A colored border shows through backlit holes too.
        let blue = [40, 80, 200];
        let (h, _) = hole_colors(&f, blue);
        assert!(h[2] > h[0] && h != blue);
        // Glow spreads ink a little beyond the sharp glyphs.
        let count = |c: &RgbImage| c.pixels().filter(|p| p.0[0] > 60 && p.0[0] as i32 > p.0[2] as i32 + 20).count();
        let mut clean = RgbImage::from_pixel(600, 400, Rgb(WHITE));
        draw(&mut clean, &spec(), content, photo, WHITE);
        assert!(count(&canvas) > count(&clean));
    }

    #[test]
    fn blur_keeps_energy() {
        let mut buf = vec![0f32; 41 * 41];
        buf[20 * 41 + 20] = 1.0;
        let out = blur(&buf, 41, 41, 3.0);
        let sum: f32 = out.iter().sum();
        assert!((sum - 1.0).abs() < 1e-3 && out[20 * 41 + 20] < 0.1);
    }

    #[test]
    fn json_from_frontend() {
        let f: FilmSpec = serde_json::from_str(r#"{"label":"PORTRA 160","frame":"01","ink":[242,160,61],"rebate":[22,18,15],"marks":true,"realism":0.6,"backlit":true}"#).unwrap();
        assert_eq!(f.frame, "01");
        assert!(f.marks && f.backlit);
        assert_eq!(f.realism, 0.6);
    }
}
