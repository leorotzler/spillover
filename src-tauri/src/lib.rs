pub mod border;
pub mod browse;
pub mod film;
pub mod imaging;
pub mod meta;
pub mod raw;
pub mod share;
pub mod text;
pub mod transform;

use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

use imaging::{EncodeOptions, Format, Op};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};

const PREVIEW_VERSION: u32 = 2;
const THUMB_SIZE: u32 = 320;
const PREVIEW_SIZE: u32 = 1600;

#[derive(Default)]
struct AppState {
    cancel: Arc<AtomicBool>,
    /// "Send to phone" server, if one is running.
    share: Mutex<Option<share::Share>>,
    /// Browse renditions (started by the first `browse_subscribe`).
    renderer: Mutex<Option<browse::Renderer>>,
}

// ---------- scanning ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImageInfo {
    path: String,
    name: String,
    width: u32,
    height: u32,
    bytes: u64,
    exif: Option<meta::ExifInfo>,
}

fn collect(path: &Path, recursive: bool, out: &mut Vec<PathBuf>) {
    if path.is_dir() {
        let Ok(rd) = std::fs::read_dir(path) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                if recursive {
                    collect(&p, true, out);
                }
            } else if imaging::is_supported(&p) {
                out.push(p);
            }
        }
    } else if imaging::is_supported(path) {
        out.push(path.to_path_buf());
    }
}

/// Accepts folders and/or files; returns supported images with oriented dimensions.
#[tauri::command]
async fn scan_paths(paths: Vec<String>, recursive: bool) -> Result<Vec<ImageInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut files = Vec::new();
        for p in &paths {
            collect(Path::new(p), recursive, &mut files);
        }
        files.sort();
        files.dedup();
        files
            .par_iter()
            .filter_map(|p| {
                let (width, height) = imaging::oriented_dimensions(p).ok()?;
                Some(ImageInfo {
                    path: p.to_string_lossy().into_owned(),
                    name: p.file_name()?.to_string_lossy().into_owned(),
                    width,
                    height,
                    bytes: std::fs::metadata(p).map(|m| m.len()).unwrap_or(0),
                    exif: meta::read_exif(p),
                })
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

// ---------- previews ----------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PreviewEvent {
    path: String,
    thumb: Option<String>,
    preview: Option<String>,
    error: Option<String>,
}

fn cache_key(path: &Path, srgb: bool) -> String {
    let mut h = DefaultHasher::new();
    PREVIEW_VERSION.hash(&mut h);
    srgb.hash(&mut h);
    path.hash(&mut h);
    if let Ok(m) = std::fs::metadata(path) {
        m.len().hash(&mut h);
        if let Ok(t) = m.modified() {
            t.hash(&mut h);
        }
    }
    format!("{:016x}", h.finish())
}

fn make_previews(src: &Path, cache: &Path, srgb: bool) -> Result<(PathBuf, PathBuf), String> {
    let key = cache_key(src, srgb);
    for ext in ["jpg", "webp"] {
        let (t, p) = (cache.join(format!("{key}_t.{ext}")), cache.join(format!("{key}_p.{ext}")));
        if t.exists() && p.exists() {
            return Ok((t, p));
        }
    }
    let img = imaging::load_oriented(src, srgb)?;
    // WebP keeps transparency; everything else is a JPEG.
    let (fmt, ext) = if img.color().has_alpha() { (Format::Webp, "webp") } else { (Format::Jpg, "jpg") };
    let opts = EncodeOptions { format: fmt, quality: 84, srgb };
    let p = imaging::scale_to_fit(&img, PREVIEW_SIZE)?;
    drop(img);
    let t = imaging::scale_to_fit(&p, THUMB_SIZE)?;
    let (thumb, preview) = (cache.join(format!("{key}_t.{ext}")), cache.join(format!("{key}_p.{ext}")));
    imaging::save(&p, &opts, &preview)?;
    imaging::save(&t, &opts, &thumb)?;
    Ok((thumb, preview))
}

/// Generates (or reuses cached) thumbnails and previews in parallel, streaming each result.
#[tauri::command]
fn generate_previews(app: AppHandle, paths: Vec<String>, srgb: bool, on_event: Channel<PreviewEvent>) -> Result<(), String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("previews");
    std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        paths.par_iter().for_each(|p| {
            let ev = match make_previews(Path::new(p), &cache, srgb) {
                Ok((t, v)) => PreviewEvent {
                    path: p.clone(),
                    thumb: Some(t.to_string_lossy().into_owned()),
                    preview: Some(v.to_string_lossy().into_owned()),
                    error: None,
                },
                Err(e) => PreviewEvent { path: p.clone(), thumb: None, preview: None, error: Some(e) },
            };
            let _ = on_event.send(ev);
        });
    });
    Ok(())
}

// ---------- browse ----------

#[tauri::command]
async fn browse_scan(dir: String) -> Result<browse::Listing, String> {
    tauri::async_runtime::spawn_blocking(move || browse::scan_folder(Path::new(&dir))).await.map_err(|e| e.to_string())?
}

/// Route rendition results to this channel (called once per UI load).
#[tauri::command]
fn browse_subscribe(app: AppHandle, state: State<'_, AppState>, on_event: Channel<browse::RenderEvent>) -> Result<(), String> {
    let mut slot = state.renderer.lock().map_err(|e| e.to_string())?;
    let sink = move |e: browse::RenderEvent| {
        let _ = on_event.send(e);
    };
    match slot.as_ref() {
        Some(r) => r.set_sink(sink),
        None => {
            let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("browse");
            std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
            // Leave a core free for the UI and exports.
            let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).saturating_sub(1).clamp(2, 8);
            *slot = Some(browse::Renderer::new(cache, threads, sink));
        }
    }
    Ok(())
}

/// Replace the waiting list of one lane (most wanted first).
#[tauri::command]
fn browse_request(state: State<'_, AppState>, lane: browse::Lane, paths: Vec<String>, max_edge: u32, srgb: bool) -> Result<(), String> {
    let slot = state.renderer.lock().map_err(|e| e.to_string())?;
    slot.as_ref().ok_or("browse_subscribe first")?.request(lane, paths, max_edge.clamp(64, 8192), srgb);
    Ok(())
}

fn browse_state_path(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("browse").join(browse::state_file_name(dir)))
}

/// Per-folder browse state (custom order, rotations); `null` if none was saved.
#[tauri::command]
fn browse_state_load(app: AppHandle, dir: String) -> Result<serde_json::Value, String> {
    match std::fs::read_to_string(browse_state_path(&app, &dir)?) {
        Ok(s) => Ok(serde_json::from_str(&s).unwrap_or(serde_json::Value::Null)),
        Err(_) => Ok(serde_json::Value::Null),
    }
}

#[tauri::command]
fn browse_state_save(app: AppHandle, dir: String, state: serde_json::Value) -> Result<(), String> {
    write_json_atomic(&browse_state_path(&app, &dir)?, &state)
}

// ---------- presentation ----------

const PRESENT_LABEL: &str = "presentation";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MonitorInfo {
    name: String,
    x: i32,
    y: i32,
    /// Physical pixels.
    width: u32,
    height: u32,
    scale: f64,
    primary: bool,
}

fn monitor_list(app: &AppHandle) -> Result<Vec<(MonitorInfo, tauri::Monitor)>, String> {
    let primary = app.primary_monitor().ok().flatten().map(|m| *m.position());
    let list = app.available_monitors().map_err(|e| e.to_string())?;
    Ok(list
        .into_iter()
        .enumerate()
        .map(|(i, m)| {
            let (p, s) = (*m.position(), *m.size());
            let info = MonitorInfo {
                name: m.name().cloned().unwrap_or_else(|| format!("Display {}", i + 1)),
                x: p.x,
                y: p.y,
                width: s.width,
                height: s.height,
                scale: m.scale_factor(),
                primary: primary == Some(p),
            };
            (info, m)
        })
        .collect())
}

#[tauri::command]
fn monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    Ok(monitor_list(&app)?.into_iter().map(|(i, _)| i).collect())
}

/// Open (or move) the fullscreen presentation window on the named monitor.
/// Async so the window is created off the main thread (avoids a deadlock on Windows).
#[tauri::command]
async fn present_open(app: AppHandle, monitor: Option<String>) -> Result<(), String> {
    let list = monitor_list(&app)?;
    let pick = list
        .iter()
        .find(|(i, _)| Some(&i.name) == monitor.as_ref())
        .or_else(|| list.iter().find(|(i, _)| !i.primary))
        .or_else(|| list.first())
        .map(|(i, _)| (i.x, i.y, i.width, i.height, i.scale));
    let win = match app.get_webview_window(PRESENT_LABEL) {
        Some(w) => {
            let _ = w.set_fullscreen(false);
            w
        }
        None => tauri::WebviewWindowBuilder::new(&app, PRESENT_LABEL, tauri::WebviewUrl::App("index.html".into()))
            .title("Spillover presentation")
            .decorations(false)
            .visible(false)
            .focused(true)
            .build()
            .map_err(|e| e.to_string())?,
    };
    if let Some((x, y, w, h, _)) = pick {
        // Move onto the monitor first; fullscreen then fills the monitor the window is on.
        win.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        win.set_size(tauri::PhysicalSize::new(w, h)).map_err(|e| e.to_string())?;
    }
    win.set_fullscreen(true).map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
fn present_close(app: AppHandle) {
    if let Some(w) = app.get_webview_window(PRESENT_LABEL) {
        let _ = w.destroy();
    }
}

// ---------- export ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportJob {
    path: String,
    op: Op,
    /// Rotation / flip / straighten applied before `op` (crops are on the transformed image).
    #[serde(default)]
    transform: transform::Transform,
    /// One base file name (no extension) per output; panoramas have several.
    names: Vec<String>,
    /// Optional subfolder of the output folder (e.g. one per carousel).
    subdir: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportRequest {
    jobs: Vec<ExportJob>,
    encode: EncodeOptions,
    out_dir: String,
    overwrite: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExportProgress {
    done: usize,
    total: usize,
    path: String,
    outputs: Vec<String>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportSummary {
    total: usize,
    succeeded: usize,
    failed: usize,
    files: usize,
    cancelled: bool,
    millis: u128,
    first_output: Option<String>,
    /// Every file written, in job order (for "Send to phone").
    outputs: Vec<String>,
}

fn sanitize(s: &str) -> String {
    s.chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '_' } else { c })
        .collect::<String>()
        .trim()
        .trim_end_matches('.')
        .to_string()
}

/// Build unique destination paths up front (sequentially) so parallel workers never collide,
/// and never let an export overwrite one of its own sources.
fn plan_outputs(req: &ExportRequest) -> Vec<Vec<PathBuf>> {
    let out_dir = Path::new(&req.out_dir);
    let ext = req.encode.format.ext();
    let key = |p: &Path| p.to_string_lossy().replace('\\', "/").to_lowercase();
    let sources: HashSet<String> = req.jobs.iter().map(|j| key(Path::new(&j.path))).collect();
    let mut used: HashSet<String> = HashSet::new();
    req.jobs
        .iter()
        .map(|j| {
            let dir = match j.subdir.as_deref().map(sanitize).filter(|s| !s.is_empty()) {
                Some(sub) => out_dir.join(sub),
                None => out_dir.to_path_buf(),
            };
            let stem = Path::new(&j.path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "image".into());
            (0..j.op.outputs())
                .map(|i| {
                    let base = j.names.get(i).map(|n| sanitize(n)).filter(|n| !n.is_empty()).unwrap_or_else(|| format!("{stem}_{:02}", i + 1));
                    let mut n = 1;
                    loop {
                        let file = if n == 1 { format!("{base}.{ext}") } else { format!("{base}_{n}.{ext}") };
                        let p = dir.join(&file);
                        let k = key(&p);
                        let taken = used.contains(&k) || sources.contains(&k) || (!req.overwrite && p.exists());
                        if !taken {
                            used.insert(k);
                            break p;
                        }
                        n += 1;
                    }
                })
                .collect()
        })
        .collect()
}

#[tauri::command]
async fn export(state: State<'_, AppState>, req: ExportRequest, on_progress: Channel<ExportProgress>) -> Result<ExportSummary, String> {
    std::fs::create_dir_all(&req.out_dir).map_err(|e| format!("Cannot create output folder: {e}"))?;
    let cancel = state.cancel.clone();
    cancel.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        let outputs = plan_outputs(&req);
        let total = req.jobs.len();
        let done = AtomicUsize::new(0);
        let ok = AtomicUsize::new(0);
        let files = AtomicUsize::new(0);
        let results: Vec<bool> = req.jobs.par_iter().zip(outputs.par_iter()).map(|(job, outs)| {
            if cancel.load(Ordering::Relaxed) {
                return false;
            }
            let res = imaging::process(Path::new(&job.path), outs, &job.op, &job.transform, &req.encode);
            if res.is_ok() {
                ok.fetch_add(1, Ordering::Relaxed);
                files.fetch_add(outs.len(), Ordering::Relaxed);
            }
            let d = done.fetch_add(1, Ordering::Relaxed) + 1;
            let _ = on_progress.send(ExportProgress {
                done: d,
                total,
                path: job.path.clone(),
                outputs: if res.is_ok() { outs.iter().map(|p| p.to_string_lossy().into_owned()).collect() } else { vec![] },
                error: res.as_ref().err().cloned(),
            });
            res.is_ok()
        }).collect();
        let succeeded = ok.load(Ordering::Relaxed);
        let finished = done.load(Ordering::Relaxed);
        ExportSummary {
            total,
            succeeded,
            failed: finished - succeeded,
            files: files.load(Ordering::Relaxed),
            cancelled: cancel.load(Ordering::Relaxed),
            millis: start.elapsed().as_millis(),
            first_output: outputs.first().and_then(|o| o.first()).map(|p| p.to_string_lossy().into_owned()),
            outputs: results.iter().zip(&outputs).filter(|(ok, _)| **ok).flat_map(|(_, o)| o.iter().map(|p| p.to_string_lossy().into_owned())).collect(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn cancel_export(state: State<'_, AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

// ---------- colors ----------

fn open_rgb(path: &str) -> Result<image::DynamicImage, String> {
    let mut r = image::ImageReader::open(path).map_err(|e| e.to_string())?.with_guessed_format().map_err(|e| e.to_string())?;
    r.no_limits();
    r.decode().map_err(|e| e.to_string())
}

// ---------- send to phone ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareInfo {
    url: String,
    qr_svg: String,
    seconds: u64,
}

/// Serve `files` (and the caption) to phones on the same network; replaces any running share.
#[tauri::command]
fn share_start(state: State<'_, AppState>, files: Vec<String>, caption: Option<String>) -> Result<ShareInfo, String> {
    let mut slot = state.share.lock().map_err(|e| e.to_string())?;
    *slot = None; // stop the previous one first
    let files: Vec<PathBuf> = files.into_iter().map(PathBuf::from).filter(|p| p.is_file()).collect();
    let bind = std::net::SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED), 0);
    let s = share::start(files, caption, bind, share::lan_ip(), share::DEFAULT_TTL)?;
    let info = ShareInfo { qr_svg: share::qr_svg(&s.url)?, url: s.url.clone(), seconds: share::DEFAULT_TTL.as_secs() };
    *slot = Some(s);
    Ok(info)
}

#[tauri::command]
fn share_stop(state: State<'_, AppState>) {
    if let Ok(mut slot) = state.share.lock() {
        *slot = None;
    }
}

/// Write a small text file (caption + alt text) into the output folder; returns its path.
#[tauri::command]
fn write_text_file(out_dir: String, subdir: Option<String>, name: String, text: String) -> Result<String, String> {
    let mut dir = PathBuf::from(out_dir);
    if let Some(sub) = subdir.as_deref().map(sanitize).filter(|s| !s.is_empty()) {
        dir.push(sub);
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let name = sanitize(&name);
    let path = dir.join(format!("{}.txt", if name.is_empty() { "caption" } else { &name }));
    std::fs::write(&path, text).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Palette of a (preview) image for "border color from photo".
#[tauri::command]
async fn image_colors(path: String) -> Result<border::Palette, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(border::palette(&open_rgb(&path)?))).await.map_err(|e| e.to_string())?
}

/// Eyedropper: color at normalized (x, y) of a (preview) image.
#[tauri::command]
async fn pick_color(path: String, x: f64, y: f64) -> Result<[u8; 3], String> {
    tauri::async_runtime::spawn_blocking(move || Ok(border::pick(&open_rgb(&path)?, x, y))).await.map_err(|e| e.to_string())?
}

// ---------- settings, projects & misc ----------

fn write_json_atomic(p: &Path, value: &serde_json::Value) -> Result<(), String> {
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut tmp = p.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, p).map_err(|e| e.to_string())
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json"))
}

#[tauri::command]
fn load_settings(app: AppHandle) -> Result<serde_json::Value, String> {
    match std::fs::read_to_string(settings_path(&app)?) {
        Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string()),
        Err(_) => Ok(serde_json::Value::Null),
    }
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: serde_json::Value) -> Result<(), String> {
    write_json_atomic(&settings_path(&app)?, &settings)
}

#[tauri::command]
fn save_project(path: String, project: serde_json::Value) -> Result<(), String> {
    write_json_atomic(Path::new(&path), &project)
}

#[tauri::command]
fn load_project(path: String) -> Result<serde_json::Value, String> {
    let s = std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))?;
    serde_json::from_str(&s).map_err(|e| format!("Not a valid project file: {e}"))
}

/// Show a file (selected) or folder in Explorer / Finder.
#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        if p.is_file() {
            c.arg(format!("/select,{}", p.display()));
        } else {
            c.arg(p);
        }
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        if p.is_file() {
            c.arg("-R");
        }
        c.arg(p);
        c
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(if p.is_file() { p.parent().unwrap_or(p) } else { p });
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .on_window_event(|win, ev| {
            if let tauri::WindowEvent::Destroyed = ev {
                let app = win.app_handle();
                if win.label() == PRESENT_LABEL {
                    let _ = app.emit_to("main", "present:closed", ());
                } else if win.label() == "main" {
                    if let Some(w) = app.get_webview_window(PRESENT_LABEL) {
                        let _ = w.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            scan_paths,
            generate_previews,
            export,
            cancel_export,
            write_text_file,
            share_start,
            share_stop,
            load_settings,
            save_settings,
            save_project,
            load_project,
            reveal_path,
            image_colors,
            pick_color,
            browse_scan,
            browse_subscribe,
            browse_request,
            browse_state_load,
            browse_state_save,
            monitors,
            present_open,
            present_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(path: &str, names: &[&str], op: Op, subdir: Option<&str>) -> ExportJob {
        ExportJob { path: path.into(), op, transform: Default::default(), names: names.iter().map(|s| s.to_string()).collect(), subdir: subdir.map(Into::into) }
    }

    fn crop() -> Op {
        Op::Crop { crop: None, width: 1080, height: 1350 }
    }

    fn req(jobs: Vec<ExportJob>, out_dir: &str) -> ExportRequest {
        ExportRequest { jobs, encode: EncodeOptions { format: Format::Jpg, quality: 90, srgb: true }, out_dir: out_dir.into(), overwrite: true }
    }

    fn names(r: &ExportRequest) -> Vec<String> {
        plan_outputs(r).into_iter().flatten().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn carousel_names_are_numbered_and_unique() {
        let r = req(vec![job("C:/in/a.jpg", &["01_a"], crop(), None), job("C:/in/a.jpg", &["01_a"], crop(), None), job("C:/in/b.png", &["02_b"], crop(), None)], "C:/out");
        assert_eq!(names(&r), vec!["01_a.jpg", "01_a_2.jpg", "02_b.jpg"]);
    }

    #[test]
    fn panorama_gets_one_name_per_tile() {
        let op = Op::Panorama { crop: None, count: 3, width: 1080, height: 1350 };
        let r = req(vec![job("C:/in/wide.jpg", &["pano_01", "pano_02", "pano_03"], op, Some("Pano"))], "C:/out");
        let out = plan_outputs(&r);
        assert_eq!(out[0].len(), 3);
        assert!(out[0][2].ends_with("Pano/pano_03.jpg"));
    }

    #[test]
    fn missing_names_fall_back_to_stem() {
        let op = Op::Panorama { crop: None, count: 2, width: 10, height: 10 };
        let r = req(vec![job("C:/in/wide.jpg", &[], op, None)], "C:/out");
        assert_eq!(names(&r), vec!["wide_01.jpg", "wide_02.jpg"]);
    }

    #[test]
    fn never_overwrites_a_source() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("a.jpg");
        std::fs::write(&src, b"x").unwrap();
        let d = dir.path().to_string_lossy().to_string();
        let r = req(vec![job(&src.to_string_lossy(), &["a"], crop(), None)], &d);
        assert_eq!(names(&r), vec!["a_2.jpg"]);
    }

    #[test]
    fn subdirs_are_sanitized() {
        let r = req(vec![job("C:/in/a.jpg", &["x"], crop(), Some("Trip: day/1"))], "C:/out");
        assert!(plan_outputs(&r)[0][0].ends_with("Trip_ day_1/x.jpg"));
    }

    #[test]
    fn op_json_shape() {
        let op: Op = serde_json::from_str(r#"{"kind":"fit","width":1080,"height":1350,"border":{"color":[255,255,255],"sides":[0.05,0.05,0.05,0.05]}}"#).unwrap();
        assert!(matches!(op, Op::Fit { width: 1080, .. }));
        let op: Op = serde_json::from_str(r#"{"kind":"panorama","crop":{"x":0,"y":0,"w":1,"h":0.5},"count":3,"width":1080,"height":1350}"#).unwrap();
        assert_eq!(op.outputs(), 3);
    }
}
