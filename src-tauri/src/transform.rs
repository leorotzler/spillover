//! Scan tools: quarter-turn rotation, horizontal flip and straightening.
//! Applied after EXIF orientation; crops are normalized on the transformed image.
//! Pure module (no Tauri types) so it is unit-tested directly.

use image::DynamicImage;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

/// Mirrors the frontend `Slide.rotate / flipH / straighten`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Transform {
    /// Clockwise quarter turns in degrees: 0, 90, 180 or 270.
    pub rotate: u16,
    /// Mirror left/right (after the rotation).
    pub flip_h: bool,
    /// Fine rotation in degrees, clockwise positive (−10…10). The result is cropped to the
    /// largest centered rectangle with the same aspect ratio that has no empty corners.
    pub straighten: f64,
}

impl Transform {
    pub fn is_identity(&self) -> bool {
        self.rotate % 360 == 0 && !self.flip_h && self.straighten == 0.0
    }
}

/// Scale of the inner rectangle left after straightening a `w`×`h` image by `deg` (mirrors TS `straightenScale`).
pub fn straighten_scale(w: f64, h: f64, deg: f64) -> f64 {
    let t = deg.abs().to_radians();
    if t == 0.0 {
        return 1.0;
    }
    let (s, c) = t.sin_cos();
    (w / (w * c + h * s)).min(h / (w * s + h * c))
}

/// Size of the image after the transform.
pub fn transformed_size(w: u32, h: u32, t: &Transform) -> (u32, u32) {
    let (w, h) = if t.rotate % 180 == 90 { (h, w) } else { (w, h) };
    let k = straighten_scale(w as f64, h as f64, t.straighten);
    (((w as f64 * k).round() as u32).max(1), ((h as f64 * k).round() as u32).max(1))
}

pub fn apply(img: DynamicImage, t: &Transform) -> DynamicImage {
    if t.is_identity() {
        return img;
    }
    let img = match t.rotate % 360 {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    };
    let img = if t.flip_h { img.fliph() } else { img };
    if t.straighten == 0.0 {
        return img;
    }
    match img {
        DynamicImage::ImageRgba8(i) => DynamicImage::ImageRgba8(rotate_fine(&i, t.straighten)),
        other => DynamicImage::ImageRgb8(rotate_fine(&other.to_rgb8(), t.straighten)),
    }
}

/// Bilinear rotation by `deg` clockwise, cropped to the inner rectangle of the same aspect ratio.
fn rotate_fine<P>(src: &image::ImageBuffer<P, Vec<u8>>, deg: f64) -> image::ImageBuffer<P, Vec<u8>>
where
    P: image::Pixel<Subpixel = u8>,
{
    let (w, h) = src.dimensions();
    let k = straighten_scale(w as f64, h as f64, deg);
    let ow = ((w as f64 * k).round() as u32).max(1);
    let oh = ((h as f64 * k).round() as u32).max(1);
    let ch = P::CHANNEL_COUNT as usize;
    let (s, c) = deg.to_radians().sin_cos();
    let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
    let (ocx, ocy) = (ow as f64 / 2.0, oh as f64 / 2.0);
    let data = src.as_raw();
    let stride = w as usize * ch;
    let mut out = vec![0u8; ow as usize * oh as usize * ch];
    out.par_chunks_mut(ow as usize * ch).enumerate().for_each(|(y, row)| {
        let dy = y as f64 + 0.5 - ocy;
        for x in 0..ow as usize {
            let dx = x as f64 + 0.5 - ocx;
            // Inverse of a clockwise rotation (y points down).
            let sx = (cx + c * dx + s * dy - 0.5).clamp(0.0, w as f64 - 1.0);
            let sy = (cy - s * dx + c * dy - 0.5).clamp(0.0, h as f64 - 1.0);
            let (x0, y0) = (sx.floor() as usize, sy.floor() as usize);
            let (x1, y1) = ((x0 + 1).min(w as usize - 1), (y0 + 1).min(h as usize - 1));
            let (fx, fy) = (sx - x0 as f64, sy - y0 as f64);
            for k in 0..ch {
                let p = |xx: usize, yy: usize| data[yy * stride + xx * ch + k] as f64;
                let top = p(x0, y0) * (1.0 - fx) + p(x1, y0) * fx;
                let bot = p(x0, y1) * (1.0 - fx) + p(x1, y1) * fx;
                row[x * ch + k] = (top * (1.0 - fy) + bot * fy).round() as u8;
            }
        }
    });
    image::ImageBuffer::from_raw(ow, oh, out).expect("buffer size matches")
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    /// Left half red, right half blue.
    fn halves(w: u32, h: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_fn(w, h, |x, _| if x < w / 2 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) }))
    }

    #[test]
    fn identity_is_untouched() {
        let img = halves(40, 20);
        let out = apply(img.clone(), &Transform::default());
        assert_eq!(out.to_rgb8(), img.to_rgb8());
    }

    #[test]
    fn quarter_turns_and_flip() {
        let img = halves(40, 20);
        let r = apply(img.clone(), &Transform { rotate: 90, ..Default::default() }).to_rgb8();
        assert_eq!(r.dimensions(), (20, 40));
        // Clockwise: the left (red) half ends up on top.
        assert_eq!(r.get_pixel(10, 2), &Rgb([255, 0, 0]));
        assert_eq!(r.get_pixel(10, 37), &Rgb([0, 0, 255]));
        let f = apply(img, &Transform { flip_h: true, ..Default::default() }).to_rgb8();
        assert_eq!(f.get_pixel(2, 10), &Rgb([0, 0, 255]));
        assert_eq!(transformed_size(40, 20, &Transform { rotate: 270, ..Default::default() }), (20, 40));
    }

    #[test]
    fn straighten_scale_math() {
        assert_eq!(straighten_scale(100.0, 100.0, 0.0), 1.0);
        // Square by 45°: inner square side is 1/√2.
        assert!((straighten_scale(100.0, 100.0, 45.0) - 1.0 / 2f64.sqrt()).abs() < 1e-9);
        // Symmetric in the sign of the angle and keeps the aspect ratio.
        assert_eq!(straighten_scale(300.0, 200.0, 5.0), straighten_scale(300.0, 200.0, -5.0));
        assert_eq!(transformed_size(3000, 2000, &Transform { straighten: 0.0, ..Default::default() }), (3000, 2000));
    }

    #[test]
    fn straighten_has_no_empty_corners_and_turns_clockwise() {
        let w = 300;
        let h = 200;
        let solid = DynamicImage::ImageRgb8(RgbImage::from_pixel(w, h, Rgb([200, 100, 50])));
        let t = Transform { straighten: 7.0, ..Default::default() };
        let out = apply(solid, &t).to_rgb8();
        assert_eq!(out.dimensions(), transformed_size(w, h, &t));
        assert!(out.pixels().all(|p| p == &Rgb([200, 100, 50])), "corners must come from the image");

        // Clockwise: the top center shows what was left of the source center line (red), the bottom center what was right (blue).
        let out = apply(halves(w, h), &Transform { straighten: 8.0, ..Default::default() }).to_rgb8();
        let (ow, oh) = out.dimensions();
        assert_eq!(out.get_pixel(ow / 2, 1), &Rgb([255, 0, 0]));
        assert_eq!(out.get_pixel(ow / 2, oh - 2), &Rgb([0, 0, 255]));
    }

    #[test]
    fn json_shape() {
        let t: Transform = serde_json::from_str(r#"{"rotate":90,"flipH":true,"straighten":-2.5}"#).unwrap();
        assert_eq!(t, Transform { rotate: 90, flip_h: true, straighten: -2.5 });
        let d: Transform = serde_json::from_str("{}").unwrap();
        assert!(d.is_identity());
    }
}
