//! Camera, lens and exposure from EXIF, formatted for display and border text.
//! Pure (no Tauri types).

use std::io::{BufRead, BufReader, Seek};
use std::path::Path;

use exif::{Exif, In, Tag, Value};
use serde::Serialize;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExifInfo {
    /// "Fujifilm X100V" (make is dropped when the model already starts with it).
    pub camera: Option<String>,
    pub lens: Option<String>,
    /// "23mm"
    pub focal: Option<String>,
    /// "f/2.8"
    pub f_number: Option<String>,
    /// "1/250s" or "2s"
    pub shutter: Option<String>,
    pub iso: Option<u32>,
    /// "2024-05-01"
    pub date: Option<String>,
}

impl ExifInfo {
    fn is_empty(&self) -> bool {
        *self == ExifInfo::default()
    }
}

/// EXIF of an image file, or `None` when it has none worth showing (scans, exports, PNGs).
pub fn read_exif(path: &Path) -> Option<ExifInfo> {
    let f = std::fs::File::open(path).ok()?;
    read_from(&mut BufReader::new(f))
}

pub fn read_from<R: BufRead + Seek>(r: &mut R) -> Option<ExifInfo> {
    let exif = exif::Reader::new().read_from_container(r).ok()?;
    let info = from_exif(&exif);
    (!info.is_empty()).then_some(info)
}

fn text(exif: &Exif, tag: Tag) -> Option<String> {
    let f = exif.get_field(tag, In::PRIMARY)?;
    match &f.value {
        Value::Ascii(parts) => {
            let s = parts.iter().map(|p| String::from_utf8_lossy(p).trim_matches(char::from(0)).trim().to_string()).find(|s| !s.is_empty())?;
            Some(s)
        }
        _ => None,
    }
}

fn number(exif: &Exif, tag: Tag) -> Option<f64> {
    let f = exif.get_field(tag, In::PRIMARY)?;
    let v = match &f.value {
        Value::Rational(v) => v.first().map(|r| r.to_f64()),
        Value::SRational(v) => v.first().map(|r| r.to_f64()),
        Value::Short(v) => v.first().map(|&x| x as f64),
        Value::Long(v) => v.first().map(|&x| x as f64),
        _ => None,
    }?;
    (v.is_finite() && v > 0.0).then_some(v)
}

pub fn from_exif(exif: &Exif) -> ExifInfo {
    ExifInfo {
        camera: camera_name(text(exif, Tag::Make).as_deref(), text(exif, Tag::Model).as_deref()),
        lens: text(exif, Tag::LensModel),
        focal: number(exif, Tag::FocalLength).map(|v| format!("{}mm", trim_num(v))),
        f_number: number(exif, Tag::FNumber).map(|v| format!("f/{}", trim_num(v))),
        shutter: number(exif, Tag::ExposureTime).map(fmt_shutter),
        iso: number(exif, Tag::PhotographicSensitivity).map(|v| v.round() as u32),
        date: text(exif, Tag::DateTimeOriginal).or_else(|| text(exif, Tag::DateTime)).and_then(|d| fmt_date(&d)),
    }
}

/// Make + model without repeating the brand ("Canon" + "Canon EOS R6" → "Canon EOS R6").
pub fn camera_name(make: Option<&str>, model: Option<&str>) -> Option<String> {
    let make = make.map(|m| {
        // "NIKON CORPORATION", "FUJIFILM Corporation" → first word.
        let first = m.split_whitespace().next().unwrap_or(m);
        if m.to_lowercase().contains("corporation") || m.to_lowercase().contains("company") { first.to_string() } else { m.to_string() }
    });
    match (make, model) {
        (_, Some(model)) if model.is_empty() => None,
        (Some(make), Some(model)) => {
            let brand = make.split_whitespace().next().unwrap_or(&make).to_lowercase();
            if model.to_lowercase().starts_with(&brand) { Some(model.to_string()) } else { Some(format!("{make} {model}")) }
        }
        (None, Some(model)) => Some(model.to_string()),
        (Some(make), None) => Some(make),
        (None, None) => None,
    }
}

fn trim_num(v: f64) -> String {
    let s = format!("{:.1}", v);
    s.trim_end_matches(".0").to_string()
}

/// 0.004 → "1/250s", 0.5 → "1/2s", 2.0 → "2s", 1.3 → "1.3s".
pub fn fmt_shutter(t: f64) -> String {
    if t >= 1.0 { format!("{}s", trim_num(t)) } else { format!("1/{}s", (1.0 / t).round() as u64) }
}

/// "2024:05:01 12:00:00" → "2024-05-01".
pub fn fmt_date(s: &str) -> Option<String> {
    let d = s.get(..10)?;
    let parts: Vec<&str> = d.split([':', '-']).collect();
    (parts.len() == 3 && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_digit())) && parts[0] != "0000").then(|| parts.join("-"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use exif::{Field, Rational};
    use std::io::Cursor;

    #[test]
    fn formatting() {
        assert_eq!(fmt_shutter(1.0 / 250.0), "1/250s");
        assert_eq!(fmt_shutter(0.5), "1/2s");
        assert_eq!(fmt_shutter(2.0), "2s");
        assert_eq!(fmt_date("2024:05:01 12:00:00").as_deref(), Some("2024-05-01"));
        assert_eq!(fmt_date("0000:00:00 00:00:00"), None);
        assert_eq!(camera_name(Some("Canon"), Some("Canon EOS R6")).as_deref(), Some("Canon EOS R6"));
        assert_eq!(camera_name(Some("NIKON CORPORATION"), Some("NIKON Z 6")).as_deref(), Some("NIKON Z 6"));
        assert_eq!(camera_name(Some("FUJIFILM"), Some("X100V")).as_deref(), Some("FUJIFILM X100V"));
        assert_eq!(camera_name(None, None), None);
    }

    #[test]
    fn reads_fields_from_a_tiff_container() {
        let fields = [
            Field { tag: Tag::Make, ifd_num: In::PRIMARY, value: Value::Ascii(vec![b"Leica Camera AG".to_vec()]) },
            Field { tag: Tag::Model, ifd_num: In::PRIMARY, value: Value::Ascii(vec![b"LEICA Q2".to_vec()]) },
            Field { tag: Tag::FNumber, ifd_num: In::PRIMARY, value: Value::Rational(vec![Rational { num: 28, denom: 10 }]) },
            Field { tag: Tag::ExposureTime, ifd_num: In::PRIMARY, value: Value::Rational(vec![Rational { num: 1, denom: 500 }]) },
            Field { tag: Tag::FocalLength, ifd_num: In::PRIMARY, value: Value::Rational(vec![Rational { num: 28, denom: 1 }]) },
            Field { tag: Tag::PhotographicSensitivity, ifd_num: In::PRIMARY, value: Value::Short(vec![200]) },
            Field { tag: Tag::DateTimeOriginal, ifd_num: In::PRIMARY, value: Value::Ascii(vec![b"2023:08:14 18:30:00".to_vec()]) },
        ];
        let mut w = exif::experimental::Writer::new();
        for f in &fields {
            w.push_field(f);
        }
        let mut buf = Cursor::new(Vec::new());
        w.write(&mut buf, false).unwrap();
        buf.set_position(0);
        let info = read_from(&mut buf).expect("exif");
        assert_eq!(
            info,
            ExifInfo {
                camera: Some("LEICA Q2".into()),
                lens: None,
                focal: Some("28mm".into()),
                f_number: Some("f/2.8".into()),
                shutter: Some("1/500s".into()),
                iso: Some(200),
                date: Some("2023-08-14".into()),
            }
        );
    }
}
