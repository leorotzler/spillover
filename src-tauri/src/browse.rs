//! Browse mode: fast folder listing and cached renditions (grid thumbnails and screen-size images),
//! made on a small worker pool with two priority lanes. No Tauri types in here.

use std::collections::{HashSet, VecDeque};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::UNIX_EPOCH;

use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbImage};
use serde::{Deserialize, Serialize};

use crate::imaging::{self, EncodeOptions, Format};
use crate::raw;

/// Bump when renditions change so old cache files are not reused.
const BROWSE_VERSION: u32 = 1;

pub fn is_browsable(path: &Path) -> bool {
    imaging::is_supported(path) || raw::is_raw(path)
}

fn is_jpeg(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("jpg") || e.eq_ignore_ascii_case("jpeg"))
}

// ---------- listing ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub name: String,
    pub bytes: u64,
    /// Modified time, ms since the epoch.
    pub mtime: u64,
    pub raw: bool,
}

#[derive(Debug, Serialize)]
pub struct Folder {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    pub entries: Vec<Entry>,
    pub folders: Vec<Folder>,
}

/// List one folder (not recursive). Reads directory entries only, never image headers.
pub fn scan_folder(dir: &Path) -> Result<Listing, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let (mut entries, mut folders) = (Vec::new(), Vec::new());
    for e in rd.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            folders.push(Folder { name, path: p.to_string_lossy().into_owned() });
        } else if is_browsable(&p) {
            let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            entries.push(Entry { raw: raw::is_raw(&p), path: p.to_string_lossy().into_owned(), name, bytes: meta.len(), mtime });
        }
    }
    Ok(Listing { entries, folders })
}

/// File name for a folder's saved browse state (order, rotations).
pub fn state_file_name(dir: &str) -> String {
    let mut h = DefaultHasher::new();
    dir.replace('\\', "/").trim_end_matches('/').to_lowercase().hash(&mut h);
    format!("{:016x}.json", h.finish())
}

// ---------- renditions ----------

pub fn cache_key(path: &Path, max_edge: u32, srgb: bool) -> String {
    let mut h = DefaultHasher::new();
    BROWSE_VERSION.hash(&mut h);
    srgb.hash(&mut h);
    max_edge.hash(&mut h);
    path.hash(&mut h);
    if let Ok(m) = std::fs::metadata(path) {
        m.len().hash(&mut h);
        if let Ok(t) = m.modified() {
            t.hash(&mut h);
        }
    }
    format!("{:016x}", h.finish())
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rendition {
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
}

/// Cached (or newly made) image of `src` whose long edge is at most `max_edge`, EXIF orientation applied.
pub fn rendition(src: &Path, cache: &Path, max_edge: u32, srgb: bool) -> Result<Rendition, String> {
    let key = cache_key(src, max_edge, srgb);
    for ext in ["jpg", "webp"] {
        let p = cache.join(format!("{key}.{ext}"));
        if let Ok((width, height)) = image::image_dimensions(&p) {
            return Ok(Rendition { path: p, width, height });
        }
    }
    let img = imaging::scale_to_fit(&decode(src, max_edge, srgb)?, max_edge)?;
    let (format, ext) = if img.color().has_alpha() { (Format::Webp, "webp") } else { (Format::Jpg, "jpg") };
    let quality = if max_edge <= 600 { 82 } else { 90 };
    let out = cache.join(format!("{key}.{ext}"));
    // Write to a temp name first so a half-written file is never picked up as a cache hit.
    let tmp = cache.join(format!("{key}.{}.tmp", std::process::id()));
    imaging::save(&img, &EncodeOptions { format, quality, srgb }, &tmp)?;
    std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
    Ok(Rendition { path: out, width: img.width(), height: img.height() })
}

/// Decode `src` at (at least) `max_edge` on the long side, oriented and (optionally) in sRGB.
pub fn decode(src: &Path, max_edge: u32, srgb: bool) -> Result<DynamicImage, String> {
    if raw::is_raw(src) {
        let p = raw::embedded_preview(src)?;
        decode_jpeg(&p.jpeg, max_edge, srgb, p.orientation)
    } else if is_jpeg(src) {
        let bytes = std::fs::read(src).map_err(|e| format!("{}: {e}", src.display()))?;
        decode_jpeg(&bytes, max_edge, srgb, None)
    } else {
        imaging::load_oriented(src, srgb)
    }
}

/// JPEG decode that uses DCT scaling (1/2, 1/4, 1/8) when the target is much smaller than the image.
/// `orientation` (EXIF 1..=8) overrides the JPEG's own EXIF orientation (RAW containers).
pub fn decode_jpeg(bytes: &[u8], max_edge: u32, srgb: bool, orientation: Option<u8>) -> Result<DynamicImage, String> {
    let mut d = jpeg_decoder::Decoder::new(Cursor::new(bytes));
    d.read_info().map_err(|e| e.to_string())?;
    let info = d.info().ok_or("not a JPEG")?;
    let (w, h) = (info.width as u32, info.height as u32);
    let s = max_edge as f64 / w.max(h).max(1) as f64;
    let rgb_like = matches!(info.pixel_format, jpeg_decoder::PixelFormat::RGB24 | jpeg_decoder::PixelFormat::L8);
    if s >= 0.5 || !rgb_like {
        return decode_jpeg_full(bytes, srgb, orientation);
    }
    let req = (((w as f64 * s).ceil() as u32).clamp(1, 65535) as u16, ((h as f64 * s).ceil() as u32).clamp(1, 65535) as u16);
    d.scale(req.0, req.1).map_err(|e| e.to_string())?;
    let px = d.decode().map_err(|e| e.to_string())?;
    let info = d.info().ok_or("not a JPEG")?;
    let (sw, sh) = (info.width as u32, info.height as u32);
    let rgb = match info.pixel_format {
        jpeg_decoder::PixelFormat::RGB24 => RgbImage::from_raw(sw, sh, px).ok_or("buffer size mismatch")?,
        _ => DynamicImage::ImageLuma8(image::GrayImage::from_raw(sw, sh, px).ok_or("buffer size mismatch")?).to_rgb8(),
    };
    let mut img = DynamicImage::ImageRgb8(rgb);
    if srgb {
        if let Some(icc) = d.icc_profile() {
            let _ = imaging::convert_to_srgb(&mut img, &icc);
        }
    }
    let o = orientation
        .and_then(Orientation::from_exif)
        .or_else(|| d.exif_data().and_then(|x| Orientation::from_exif_chunk(x.strip_prefix(b"Exif\0\0").unwrap_or(x))))
        .unwrap_or(Orientation::NoTransforms);
    img.apply_orientation(o);
    Ok(img)
}

fn decode_jpeg_full(bytes: &[u8], srgb: bool, orientation: Option<u8>) -> Result<DynamicImage, String> {
    let mut r = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Jpeg);
    r.no_limits();
    let mut dec = r.into_decoder().map_err(|e| e.to_string())?;
    let o = orientation.and_then(Orientation::from_exif).unwrap_or_else(|| dec.orientation().unwrap_or(Orientation::NoTransforms));
    let icc = if srgb { dec.icc_profile().ok().flatten() } else { None };
    let mut img = imaging::normalize(DynamicImage::from_decoder(dec).map_err(|e| e.to_string())?);
    if let Some(icc) = icc {
        let _ = imaging::convert_to_srgb(&mut img, &icc);
    }
    img.apply_orientation(o);
    Ok(img)
}

// ---------- worker pool ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    /// Screen-size images for the detail view and the presentation (served first).
    Display,
    /// Grid / filmstrip thumbnails.
    Thumb,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderEvent {
    pub path: String,
    pub lane: Lane,
    pub src: Option<String>,
    pub width: u32,
    pub height: u32,
    pub error: Option<String>,
}

type Sink = Arc<dyn Fn(RenderEvent) + Send + Sync>;

struct Job {
    path: String,
    max_edge: u32,
    srgb: bool,
}

struct Queue {
    display: VecDeque<Job>,
    thumb: VecDeque<Job>,
    busy: HashSet<(Lane, String)>,
    sink: Sink,
}

/// Renders requested paths on a few background threads. Each `request` replaces the waiting
/// list of its lane, so the UI can always send "what is visible now, then the rest".
pub struct Renderer {
    shared: Arc<(Mutex<Queue>, Condvar)>,
}

impl Renderer {
    pub fn new(cache: PathBuf, threads: usize, sink: impl Fn(RenderEvent) + Send + Sync + 'static) -> Self {
        let q = Queue { display: VecDeque::new(), thumb: VecDeque::new(), busy: HashSet::new(), sink: Arc::new(sink) };
        let shared = Arc::new((Mutex::new(q), Condvar::new()));
        for _ in 0..threads.max(1) {
            let shared = shared.clone();
            let cache = cache.clone();
            std::thread::spawn(move || worker(&shared, &cache));
        }
        Renderer { shared }
    }

    /// Send events somewhere else (a new UI channel after a reload).
    pub fn set_sink(&self, sink: impl Fn(RenderEvent) + Send + Sync + 'static) {
        if let Ok(mut q) = self.shared.0.lock() {
            q.sink = Arc::new(sink);
        }
    }

    pub fn request(&self, lane: Lane, paths: Vec<String>, max_edge: u32, srgb: bool) {
        let Ok(mut q) = self.shared.0.lock() else { return };
        let mut seen = HashSet::new();
        let jobs: VecDeque<Job> = paths
            .into_iter()
            .filter(|p| !q.busy.contains(&(lane, p.clone())) && seen.insert(p.clone()))
            .map(|path| Job { path, max_edge, srgb })
            .collect();
        match lane {
            Lane::Display => q.display = jobs,
            Lane::Thumb => q.thumb = jobs,
        }
        self.shared.1.notify_all();
    }
}

fn worker(shared: &(Mutex<Queue>, Condvar), cache: &Path) {
    loop {
        let (lane, job, sink) = {
            let Ok(mut q) = shared.0.lock() else { return };
            loop {
                if let Some(j) = q.display.pop_front() {
                    break (Lane::Display, j, q.sink.clone());
                }
                if let Some(j) = q.thumb.pop_front() {
                    break (Lane::Thumb, j, q.sink.clone());
                }
                q = match shared.1.wait(q) {
                    Ok(q) => q,
                    Err(_) => return,
                };
            }
        };
        if let Ok(mut q) = shared.0.lock() {
            q.busy.insert((lane, job.path.clone()));
        }
        let res = std::panic::catch_unwind(|| rendition(Path::new(&job.path), cache, job.max_edge, job.srgb)).unwrap_or_else(|_| Err("decoder crashed".into()));
        if let Ok(mut q) = shared.0.lock() {
            q.busy.remove(&(lane, job.path.clone()));
        }
        sink(match res {
            Ok(r) => RenderEvent { path: job.path, lane, src: Some(r.path.to_string_lossy().into_owned()), width: r.width, height: r.height, error: None },
            Err(e) => RenderEvent { path: job.path, lane, src: None, width: 0, height: 0, error: Some(e) },
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    fn write_jpeg(p: &Path, w: u32, h: u32) {
        let img = RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 128]));
        image::DynamicImage::ImageRgb8(img).save_with_format(p, ImageFormat::Jpeg).unwrap();
    }

    #[test]
    fn scan_lists_images_raws_and_folders() {
        let d = tempfile::tempdir().unwrap();
        write_jpeg(&d.path().join("a.jpg"), 8, 8);
        std::fs::write(d.path().join("b.NEF"), b"x").unwrap();
        std::fs::write(d.path().join("notes.txt"), b"x").unwrap();
        std::fs::write(d.path().join(".hidden.jpg"), b"x").unwrap();
        std::fs::create_dir(d.path().join("day 2")).unwrap();
        let l = scan_folder(d.path()).unwrap();
        let mut names: Vec<_> = l.entries.iter().map(|e| (e.name.as_str(), e.raw)).collect();
        names.sort();
        assert_eq!(names, vec![("a.jpg", false), ("b.NEF", true)]);
        assert_eq!(l.folders.len(), 1);
        assert_eq!(l.folders[0].name, "day 2");
    }

    #[test]
    fn cache_key_depends_on_size() {
        let p = Path::new("C:/x/a.jpg");
        assert_ne!(cache_key(p, 400, true), cache_key(p, 2560, true));
        assert_eq!(cache_key(p, 400, true), cache_key(p, 400, true));
        assert_eq!(state_file_name("C:\\Photos\\"), state_file_name("c:/photos"));
    }

    #[test]
    fn scaled_jpeg_rendition_and_cache_hit() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("wide.jpg");
        write_jpeg(&src, 1600, 800);
        let cache = d.path().join("cache");
        std::fs::create_dir(&cache).unwrap();
        let r = rendition(&src, &cache, 200, true).unwrap();
        assert_eq!((r.width, r.height), (200, 100));
        let again = rendition(&src, &cache, 200, true).unwrap();
        assert_eq!(again, r);
        // Large target: full decode path.
        let big = rendition(&src, &cache, 1200, true).unwrap();
        assert_eq!((big.width, big.height), (1200, 600));
    }

    #[test]
    fn raw_orientation_from_container_is_applied() {
        // ORF-like TIFF with orientation 6 (rotate 90°) and a 64×32 JPEG via 0x0201/0x0202.
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 80).encode_image(&RgbImage::new(64, 32)).unwrap();
        let mut b = b"II*\0".to_vec();
        b.extend(8u32.to_le_bytes());
        b.extend(3u16.to_le_bytes());
        let data_off = 8 + 2 + 12 * 3 + 4;
        for (tag, typ, val) in [(0x0112u16, 3u16, 6u32), (0x0201, 4, data_off), (0x0202, 4, jpeg.len() as u32)] {
            b.extend(tag.to_le_bytes());
            b.extend(typ.to_le_bytes());
            b.extend(1u32.to_le_bytes());
            b.extend(val.to_le_bytes());
        }
        b.extend(0u32.to_le_bytes());
        b.extend(&jpeg);
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("x.orf");
        std::fs::write(&src, b).unwrap();
        let img = decode(&src, 1000, false).unwrap();
        assert_eq!((img.width(), img.height()), (32, 64));
    }

    #[test]
    fn renderer_streams_results() {
        let d = tempfile::tempdir().unwrap();
        let paths: Vec<String> = (0..4)
            .map(|i| {
                let p = d.path().join(format!("{i}.jpg"));
                write_jpeg(&p, 300, 200);
                p.to_string_lossy().into_owned()
            })
            .collect();
        let cache = d.path().join("c");
        std::fs::create_dir(&cache).unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let r = Renderer::new(cache, 2, move |e| {
            let _ = tx.lock().unwrap().send(e);
        });
        r.request(Lane::Thumb, paths.clone(), 60, true);
        r.request(Lane::Display, vec![paths[3].clone()], 150, true);
        let mut got = Vec::new();
        for _ in 0..5 {
            got.push(rx.recv_timeout(Duration::from_secs(10)).unwrap());
        }
        assert!(got.iter().all(|e| e.error.is_none()));
        assert_eq!(got.iter().filter(|e| e.lane == Lane::Thumb).count(), 4);
        let disp = got.iter().find(|e| e.lane == Lane::Display).unwrap();
        assert_eq!((disp.width, disp.height), (150, 100));
    }
}
