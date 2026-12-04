//! Camera RAW files: find the embedded JPEG preview (no demosaicing).
//! Pure (no Tauri types) and works on any `Read + Seek`, so the tests use in-memory buffers.
//!
//! - TIFF-based RAWs (NEF, ARW, DNG, CR2, ORF, PEF, RW2, SRW, …): JPEGs referenced from IFD0,
//!   SubIFDs, the EXIF IFD and Panasonic's `JpgFromRaw` tag. The largest baseline JPEG wins.
//! - RAF (Fujifilm): JPEG offset/length in the fixed header.
//! - CR3 (Canon, ISO-BMFF): the full-size JPEG of the first track, else the `PRVW` preview.
//! - Anything else: the largest complete JPEG found by scanning the file.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

pub const RAW_EXTS: [&str; 17] = [
    "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "dng", "orf", "rw2", "pef", "srw", "3fr", "iiq", "rwl",
];

pub fn is_raw(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| RAW_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// An embedded JPEG and the orientation (EXIF 1..=8) the RAW container asks for.
/// `orientation: None` means "use the JPEG's own EXIF orientation" (e.g. RAF).
#[derive(Debug, Clone)]
pub struct Preview {
    pub jpeg: Vec<u8>,
    pub orientation: Option<u8>,
}

/// Never read more than this for one preview (guards against corrupt offsets).
const MAX_JPEG: u64 = 80 << 20;

pub fn embedded_preview(path: &Path) -> Result<Preview, String> {
    let f = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut r = BufReader::with_capacity(64 << 10, f);
    preview_from(&mut r).ok_or_else(|| "no embedded preview found".to_string())
}

pub fn preview_from<R: Read + Seek>(r: &mut R) -> Option<Preview> {
    let mut head = [0u8; 16];
    r.seek(SeekFrom::Start(0)).ok()?;
    let n = read_up_to(r, &mut head);
    let head = &head[..n];
    let found = if head.starts_with(b"FUJIFILMCCD-RAW") {
        raf(r)
    } else if head.len() >= 12 && &head[4..8] == b"ftyp" {
        cr3(r)
    } else if head.starts_with(b"II") || head.starts_with(b"MM") {
        tiff(r, 0).and_then(|t| best_candidate(r, &t.candidates).map(|jpeg| Preview { jpeg, orientation: t.orientation }))
    } else {
        None
    };
    found.or_else(|| scan(r))
}

fn read_up_to<R: Read>(r: &mut R, buf: &mut [u8]) -> usize {
    let mut n = 0;
    while n < buf.len() {
        match r.read(&mut buf[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => n += k,
        }
    }
    n
}

fn read_at<R: Read + Seek>(r: &mut R, off: u64, len: u64) -> Option<Vec<u8>> {
    if len == 0 || len > MAX_JPEG {
        return None;
    }
    r.seek(SeekFrom::Start(off)).ok()?;
    let mut buf = vec![0u8; len as usize];
    r.read_exact(&mut buf).ok()?;
    Some(buf)
}

/// Read each candidate (largest first) and return the first complete baseline/progressive JPEG.
fn best_candidate<R: Read + Seek>(r: &mut R, cands: &[(u64, u64)]) -> Option<Vec<u8>> {
    let mut c: Vec<(u64, u64)> = cands.iter().copied().filter(|&(_, l)| l >= 64).collect();
    c.sort_by(|a, b| b.1.cmp(&a.1));
    c.dedup();
    for (off, len) in c {
        let Some(buf) = read_at(r, off, len) else { continue };
        if let Some(end) = jpeg_extent(&buf, 0) {
            let mut buf = buf;
            buf.truncate(end);
            return Some(buf);
        }
    }
    None
}

// ---------- JPEG structure ----------

/// If a displayable JPEG (SOF0/1/2, not lossless) starts at `start`, return the offset just past its EOI.
pub fn jpeg_extent(b: &[u8], start: usize) -> Option<usize> {
    if b.get(start..start + 2)? != [0xFF, 0xD8] {
        return None;
    }
    let mut i = start + 2;
    let mut sof = None;
    loop {
        // Skip fill bytes.
        while *b.get(i)? == 0xFF && *b.get(i + 1)? == 0xFF {
            i += 1;
        }
        if *b.get(i)? != 0xFF {
            return None;
        }
        let m = *b.get(i + 1)?;
        i += 2;
        match m {
            0xD9 => return if matches!(sof, Some(0xC0..=0xC2)) { Some(i) } else { None },
            0x01 | 0xD0..=0xD7 => continue,
            _ => {}
        }
        let len = u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]) as usize;
        if len < 2 {
            return None;
        }
        if matches!(m, 0xC0..=0xCF) && !matches!(m, 0xC4 | 0xC8 | 0xCC) {
            sof = Some(m);
        }
        i += len;
        if m == 0xDA {
            // Entropy-coded data: runs until a marker that isn't a stuffed 0x00 or a restart marker.
            loop {
                if *b.get(i)? == 0xFF {
                    let n = *b.get(i + 1)?;
                    if n != 0x00 && !(0xD0..=0xD7).contains(&n) {
                        break;
                    }
                    i += 2;
                } else {
                    i += 1;
                }
            }
        }
    }
}

/// Fallback: scan the whole file and keep the largest complete JPEG.
fn scan<R: Read + Seek>(r: &mut R) -> Option<Preview> {
    r.seek(SeekFrom::Start(0)).ok()?;
    let mut buf = Vec::new();
    r.take(400 << 20).read_to_end(&mut buf).ok()?;
    let mut best: Option<(usize, usize)> = None;
    let mut i = 0;
    while i + 3 < buf.len() {
        if buf[i] == 0xFF && buf[i + 1] == 0xD8 && buf[i + 2] == 0xFF {
            if let Some(end) = jpeg_extent(&buf, i) {
                if best.is_none_or(|(s, e)| end - i > e - s) {
                    best = Some((i, end));
                }
                i = end;
                continue;
            }
        }
        i += 1;
    }
    let (s, e) = best?;
    Some(Preview { jpeg: buf[s..e].to_vec(), orientation: None })
}

// ---------- TIFF ----------

#[derive(Default, Debug)]
struct TiffInfo {
    orientation: Option<u8>,
    candidates: Vec<(u64, u64)>,
}

struct Tiff<'a, R> {
    r: &'a mut R,
    base: u64,
    le: bool,
}

impl<R: Read + Seek> Tiff<'_, R> {
    fn bytes<const N: usize>(&mut self, off: u64) -> Option<[u8; N]> {
        self.r.seek(SeekFrom::Start(self.base + off)).ok()?;
        let mut b = [0u8; N];
        self.r.read_exact(&mut b).ok()?;
        Some(b)
    }
    fn u16(&self, b: [u8; 2]) -> u16 {
        if self.le { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) }
    }
    fn u32(&self, b: [u8; 4]) -> u32 {
        if self.le { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) }
    }
    /// Values of a SHORT/LONG/IFD entry (at most 64).
    fn values(&mut self, typ: u16, count: u32, raw: [u8; 4]) -> Vec<u64> {
        let size = match typ {
            3 => 2,
            4 | 13 => 4,
            _ => return vec![],
        };
        let count = count.min(64) as usize;
        let total = size * count;
        let data: Vec<u8> = if total <= 4 {
            raw[..total].to_vec()
        } else {
            let off = self.u32(raw) as u64;
            let mut v = vec![0u8; total];
            if self.r.seek(SeekFrom::Start(self.base + off)).is_err() || self.r.read_exact(&mut v).is_err() {
                return vec![];
            }
            v
        };
        data.chunks_exact(size)
            .map(|c| if size == 2 { self.u16([c[0], c[1]]) as u64 } else { self.u32([c[0], c[1], c[2], c[3]]) as u64 })
            .collect()
    }
}

/// Parse a TIFF structure starting at `base` (file offset of the "II"/"MM" header).
fn tiff<R: Read + Seek>(r: &mut R, base: u64) -> Option<TiffInfo> {
    let mut t = Tiff { r, base, le: true };
    let hdr: [u8; 8] = t.bytes(0)?;
    t.le = match &hdr[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let first = t.u32([hdr[4], hdr[5], hdr[6], hdr[7]]) as u64;
    let mut info = TiffInfo::default();
    let mut queue = vec![(first, true)];
    let mut seen = Vec::new();
    while let Some((off, is_ifd0)) = queue.pop() {
        if off == 0 || seen.contains(&off) || seen.len() > 32 {
            continue;
        }
        seen.push(off);
        let Some(n) = t.bytes::<2>(off).map(|b| t.u16(b)) else { continue };
        if n == 0 || n > 1000 {
            continue;
        }
        let (mut jpeg_off, mut jpeg_len, mut compression) = (None, None, None);
        let (mut strips, mut strip_lens) = (Vec::new(), Vec::new());
        for k in 0..n as u64 {
            let Some(e) = t.bytes::<12>(off + 2 + 12 * k) else { break };
            let tag = t.u16([e[0], e[1]]);
            let typ = t.u16([e[2], e[3]]);
            let count = t.u32([e[4], e[5], e[6], e[7]]);
            let raw = [e[8], e[9], e[10], e[11]];
            match tag {
                0x0112 if is_ifd0 => info.orientation = t.values(typ, 1, raw).first().map(|&v| v as u8).filter(|v| (1..=8).contains(v)),
                0x0103 => compression = t.values(typ, 1, raw).first().copied(),
                0x0111 => strips = t.values(typ, count, raw),
                0x0117 => strip_lens = t.values(typ, count, raw),
                0x0201 => jpeg_off = t.values(typ, 1, raw).first().copied(),
                0x0202 => jpeg_len = t.values(typ, 1, raw).first().copied(),
                // SubIFDs / EXIF IFD.
                0x014A | 0x8769 => queue.extend(t.values(if typ == 13 { 4 } else { typ }, count, raw).into_iter().map(|o| (o, false))),
                // Panasonic RW2 "JpgFromRaw": an embedded JPEG blob (type UNDEFINED).
                0x002E if typ == 7 && count > 4 => info.candidates.push((base + t.u32(raw) as u64, count as u64)),
                _ => {}
            }
        }
        if let (Some(o), Some(l)) = (jpeg_off, jpeg_len) {
            info.candidates.push((base + o, l));
        }
        if matches!(compression, Some(6) | Some(7)) && strips.len() == 1 && strip_lens.len() == 1 {
            info.candidates.push((base + strips[0], strip_lens[0]));
        }
        if is_ifd0 || off == first {
            // IFD0's chain (IFD1 usually holds the thumbnail; NEF/CR2 keep more there).
            if let Some(next) = t.bytes::<4>(off + 2 + 12 * n as u64).map(|b| t.u32(b) as u64) {
                queue.push((next, false));
            }
        }
    }
    Some(info)
}

// ---------- RAF ----------

fn raf<R: Read + Seek>(r: &mut R) -> Option<Preview> {
    r.seek(SeekFrom::Start(84)).ok()?;
    let mut b = [0u8; 8];
    r.read_exact(&mut b).ok()?;
    let off = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as u64;
    let len = u32::from_be_bytes([b[4], b[5], b[6], b[7]]) as u64;
    let jpeg = best_candidate(r, &[(off, len)])?;
    Some(Preview { jpeg, orientation: None })
}

// ---------- CR3 (ISO base media file format) ----------

const CANON_UUID: [u8; 16] = [0x85, 0xc0, 0xb6, 0x87, 0x82, 0x0f, 0x11, 0xe0, 0x81, 0x11, 0xf4, 0xce, 0x46, 0x2b, 0x6a, 0x48];
const PREVIEW_UUID: [u8; 16] = [0xea, 0xf4, 0x2b, 0x5e, 0x1c, 0x98, 0x4b, 0x88, 0xb9, 0xfb, 0xb7, 0xdc, 0x40, 0x6e, 0x4d, 0x16];

/// One box: (type, payload start, payload end).
fn boxes<R: Read + Seek>(r: &mut R, start: u64, end: u64) -> Vec<([u8; 4], u64, u64)> {
    let mut out = Vec::new();
    let mut pos = start;
    while pos + 8 <= end && out.len() < 512 {
        if r.seek(SeekFrom::Start(pos)).is_err() {
            break;
        }
        let mut h = [0u8; 8];
        if r.read_exact(&mut h).is_err() {
            break;
        }
        let mut size = u32::from_be_bytes([h[0], h[1], h[2], h[3]]) as u64;
        let typ = [h[4], h[5], h[6], h[7]];
        let mut header = 8;
        if size == 1 {
            let mut l = [0u8; 8];
            if r.read_exact(&mut l).is_err() {
                break;
            }
            size = u64::from_be_bytes(l);
            header = 16;
        } else if size == 0 {
            size = end - pos;
        }
        if size < header || pos + size > end {
            break;
        }
        out.push((typ, pos + header, pos + size));
        pos += size;
    }
    out
}

fn uuid_of<R: Read + Seek>(r: &mut R, start: u64) -> Option<[u8; 16]> {
    r.seek(SeekFrom::Start(start)).ok()?;
    let mut u = [0u8; 16];
    r.read_exact(&mut u).ok()?;
    Some(u)
}

fn cr3<R: Read + Seek>(r: &mut R) -> Option<Preview> {
    let len = r.seek(SeekFrom::End(0)).ok()?;
    let top = boxes(r, 0, len);
    let mut orientation = None;
    let mut cands = Vec::new();
    for &(typ, s, e) in &top {
        if &typ == b"moov" {
            let inner = boxes(r, s, e);
            for &(t, s2, e2) in &inner {
                if &t == b"uuid" && uuid_of(r, s2) == Some(CANON_UUID) {
                    for (t3, s3, _) in boxes(r, s2 + 16, e2) {
                        if &t3 == b"CMT1" {
                            orientation = tiff(r, s3).and_then(|i| i.orientation);
                        }
                    }
                }
            }
            // First track = full-size JPEG: one sample at co64[0] with stsz size.
            if let Some(&(_, ts, te)) = inner.iter().find(|b| &b.0 == b"trak") {
                if let Some(c) = cr3_track_jpeg(r, ts, te) {
                    cands.push(c);
                }
            }
        } else if &typ == b"uuid" && uuid_of(r, s) == Some(PREVIEW_UUID) {
            // uuid payload: 16-byte id, 8 bytes, then a PRVW box.
            for (t, s2, e2) in boxes(r, s + 24, e) {
                if &t == b"PRVW" {
                    if let Some(buf) = read_at(r, s2, (e2 - s2).min(MAX_JPEG)) {
                        if let Some(i) = buf.windows(3).position(|w| w == [0xFF, 0xD8, 0xFF]) {
                            cands.push((s2 + i as u64, e2 - s2 - i as u64));
                        }
                    }
                }
            }
        }
    }
    let jpeg = best_candidate(r, &cands)?;
    Some(Preview { jpeg, orientation })
}

fn cr3_track_jpeg<R: Read + Seek>(r: &mut R, s: u64, e: u64) -> Option<(u64, u64)> {
    let find = |r: &mut R, s: u64, e: u64, name: &[u8; 4]| boxes(r, s, e).into_iter().find(|b| &b.0 == name);
    let (_, ms, me) = find(r, s, e, b"mdia")?;
    let (_, is, ie) = find(r, ms, me, b"minf")?;
    let (_, ss, se) = find(r, is, ie, b"stbl")?;
    let stbl = boxes(r, ss, se);
    let &(_, zs, _) = stbl.iter().find(|b| &b.0 == b"stsz")?;
    // stsz: version/flags(4), sample_size(4), count(4), [sizes]
    let z = read_at(r, zs, 16)?;
    let mut size = u32::from_be_bytes([z[4], z[5], z[6], z[7]]) as u64;
    if size == 0 {
        size = u32::from_be_bytes([z[12], z[13], z[14], z[15]]) as u64;
    }
    let off = if let Some(&(_, cs, _)) = stbl.iter().find(|b| &b.0 == b"co64") {
        let c = read_at(r, cs, 16)?;
        u64::from_be_bytes([c[8], c[9], c[10], c[11], c[12], c[13], c[14], c[15]])
    } else {
        let &(_, cs, _) = stbl.iter().find(|b| &b.0 == b"stco")?;
        let c = read_at(r, cs, 12)?;
        u32::from_be_bytes([c[8], c[9], c[10], c[11]]) as u64
    };
    Some((off, size))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    /// A small but valid baseline JPEG.
    fn jpeg(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x * 7) as u8, (y * 5) as u8, 90]));
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 80).encode_image(&img).unwrap();
        out
    }

    fn dims(b: &[u8]) -> (u32, u32) {
        let img = image::load_from_memory_with_format(b, image::ImageFormat::Jpeg).unwrap();
        (img.width(), img.height())
    }

    #[test]
    fn jpeg_extent_finds_the_end() {
        let j = jpeg(40, 30);
        let mut b = vec![1, 2, 3];
        b.extend(&j);
        b.extend([9, 9, 9]);
        assert_eq!(jpeg_extent(&b, 3), Some(3 + j.len()));
        assert_eq!(jpeg_extent(&b, 0), None);
        // Truncated data is rejected.
        assert_eq!(jpeg_extent(&j[..j.len() - 10], 0), None);
    }

    /// Little-endian TIFF: IFD0 (orientation 6, small thumb via 0x0201) → SubIFD with a big JPEG strip.
    fn tiff_raw(small: &[u8], big: &[u8]) -> Vec<u8> {
        let mut b = b"II*\0".to_vec();
        b.extend(8u32.to_le_bytes());
        let ifd0 = 8u32;
        let ifd0_entries = 4u16;
        let ifd0_size = 2 + 12 * ifd0_entries as u32 + 4;
        let sub = ifd0 + ifd0_size;
        let sub_entries = 3u16;
        let sub_size = 2 + 12 * sub_entries as u32 + 4;
        let small_off = sub + sub_size;
        let big_off = small_off + small.len() as u32;
        let entry = |b: &mut Vec<u8>, tag: u16, typ: u16, count: u32, val: u32| {
            b.extend(tag.to_le_bytes());
            b.extend(typ.to_le_bytes());
            b.extend(count.to_le_bytes());
            b.extend(val.to_le_bytes());
        };
        b.extend(ifd0_entries.to_le_bytes());
        entry(&mut b, 0x0112, 3, 1, 6);
        entry(&mut b, 0x014A, 4, 1, sub);
        entry(&mut b, 0x0201, 4, 1, small_off);
        entry(&mut b, 0x0202, 4, 1, small.len() as u32);
        b.extend(0u32.to_le_bytes());
        b.extend(sub_entries.to_le_bytes());
        entry(&mut b, 0x0103, 3, 1, 6);
        entry(&mut b, 0x0111, 4, 1, big_off);
        entry(&mut b, 0x0117, 4, 1, big.len() as u32);
        b.extend(0u32.to_le_bytes());
        b.extend(small);
        b.extend(big);
        b
    }

    #[test]
    fn tiff_raw_picks_largest_jpeg_and_orientation() {
        let data = tiff_raw(&jpeg(16, 12), &jpeg(64, 48));
        let p = preview_from(&mut Cursor::new(data)).unwrap();
        assert_eq!(p.orientation, Some(6));
        assert_eq!(dims(&p.jpeg), (64, 48));
    }

    #[test]
    fn raf_header_offsets() {
        let j = jpeg(50, 40);
        let mut b = b"FUJIFILMCCD-RAW 0201FF383501".to_vec();
        b.resize(84, 0);
        b.extend(100u32.to_be_bytes());
        b.extend((j.len() as u32).to_be_bytes());
        b.resize(100, 0);
        b.extend(&j);
        b.extend([0u8; 32]);
        let p = preview_from(&mut Cursor::new(b)).unwrap();
        assert_eq!(p.orientation, None);
        assert_eq!(dims(&p.jpeg), (50, 40));
    }

    fn bmff(typ: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut b = ((payload.len() + 8) as u32).to_be_bytes().to_vec();
        b.extend(typ);
        b.extend(payload);
        b
    }

    #[test]
    fn cr3_full_size_track_and_orientation() {
        let big = jpeg(80, 60);
        let small = jpeg(20, 15);
        // CMT1 = TIFF with orientation 8 in IFD0.
        let mut cmt1 = b"II*\0".to_vec();
        cmt1.extend(8u32.to_le_bytes());
        cmt1.extend(1u16.to_le_bytes());
        cmt1.extend(0x0112u16.to_le_bytes());
        cmt1.extend(3u16.to_le_bytes());
        cmt1.extend(1u32.to_le_bytes());
        cmt1.extend(8u32.to_le_bytes());
        cmt1.extend(0u32.to_le_bytes());
        let mut canon = CANON_UUID.to_vec();
        canon.extend(bmff(b"CMT1", &cmt1));
        let ftyp = bmff(b"ftyp", b"crx \0\0\0\x01crx isom");
        // Placeholder offset; patched below once the layout is known.
        let build = |off: u64| {
            let mut stsz = vec![0u8; 4];
            stsz.extend((big.len() as u32).to_be_bytes());
            stsz.extend(1u32.to_be_bytes());
            let mut co64 = vec![0u8; 4];
            co64.extend(1u32.to_be_bytes());
            co64.extend(off.to_be_bytes());
            let stbl = bmff(b"stbl", &[bmff(b"stsz", &stsz), bmff(b"co64", &co64)].concat());
            let trak = bmff(b"trak", &bmff(b"mdia", &bmff(b"minf", &stbl)));
            let moov = bmff(b"moov", &[bmff(b"uuid", &canon), trak].concat());
            let mut prv = PREVIEW_UUID.to_vec();
            prv.extend([0u8; 8]);
            prv.extend(bmff(b"PRVW", &[vec![0u8; 16], small.clone()].concat()));
            [ftyp.clone(), moov, bmff(b"uuid", &prv)].concat()
        };
        let head = build(0);
        let mut file = build(head.len() as u64 + 8);
        file.extend(bmff(b"mdat", &big));
        let p = preview_from(&mut Cursor::new(file)).unwrap();
        assert_eq!(p.orientation, Some(8));
        assert_eq!(dims(&p.jpeg), (80, 60));
    }

    #[test]
    fn unknown_container_falls_back_to_scan() {
        let mut b = vec![0x42u8; 200];
        b.extend(jpeg(10, 10));
        b.extend([0u8; 50]);
        b.extend(jpeg(30, 20));
        let p = preview_from(&mut Cursor::new(b)).unwrap();
        assert_eq!(dims(&p.jpeg), (30, 20));
    }

    #[test]
    fn raw_extensions() {
        assert!(is_raw(Path::new("a/B.CR3")));
        assert!(is_raw(Path::new("x.nef")));
        assert!(!is_raw(Path::new("x.jpg")));
    }
}
