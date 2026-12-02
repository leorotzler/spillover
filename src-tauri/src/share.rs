//! "Send to phone": a tiny, read-only HTTP server on the local network that serves only the files of
//! the last export, behind a random token, for a limited time. The phone opens it by scanning a QR code.
//! No Tauri types in here so it can be tested directly.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime};

use tiny_http::{Header, Response, Server};

pub const DEFAULT_TTL: Duration = Duration::from_secs(15 * 60);

/// A running share. Dropping it stops the server.
pub struct Share {
    pub url: String,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Share {
    pub fn is_running(&self) -> bool {
        self.thread.as_ref().is_some_and(|t| !t.is_finished())
    }
}

impl Drop for Share {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum Route {
    /// "/token" → redirect to "/token/" so relative links work.
    Slash,
    Page,
    /// File by index; `true` = as a download (attachment).
    File(usize, bool),
    NotFound,
}

/// Map a request URL to what to serve. Only `/token/`, `/token/f/<i>` and `/token/d/<i>` exist;
/// files are addressed by index, so no path from the request ever reaches the file system.
pub fn route(token: &str, url: &str) -> Route {
    let path = url.split(['?', '#']).next().unwrap_or("");
    let Some(rest) = path.strip_prefix('/').and_then(|p| p.strip_prefix(token)) else { return Route::NotFound };
    match rest {
        "" => Route::Slash,
        "/" => Route::Page,
        _ if !rest.starts_with('/') => Route::NotFound,
        _ => {
            let mut parts = rest[1..].splitn(2, '/');
            let kind = parts.next().unwrap_or("");
            let idx = parts.next().unwrap_or("");
            if !idx.chars().all(|c| c.is_ascii_digit()) || idx.is_empty() || idx.len() > 6 {
                return Route::NotFound;
            }
            let i: usize = idx.parse().unwrap_or(usize::MAX);
            match kind {
                "f" => Route::File(i, false),
                "d" => Route::File(i, true),
                _ => Route::NotFound,
            }
        }
    }
}

/// 128 random bits as hex (seeded from the OS through `RandomState`).
pub fn new_token() -> String {
    let mut out = String::new();
    for i in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(i);
        h.write_u128(SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// This computer's address on the local network (the interface that would route to the internet).
/// Nothing is sent: connecting a UDP socket only picks a route.
pub fn lan_ip() -> IpAddr {
    UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("8.8.8.8:80").map(|_| s))
        .and_then(|s| s.local_addr())
        .map(|a| a.ip())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST))
}

pub fn qr_svg(text: &str) -> Result<String, String> {
    let code = qrcode::QrCode::new(text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(code.render::<qrcode::render::svg::Color>().min_dimensions(240, 240).quiet_zone(true).build())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn file_name(p: &std::path::Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn mime(p: &std::path::Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

pub fn page_html(files: &[PathBuf], caption: Option<&str>) -> String {
    let items: String = files
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let n = esc(&file_name(p));
            format!(r#"<figure><img src="f/{i}" alt="{n}" loading="lazy"><figcaption><span>{n}</span><a href="d/{i}" download="{n}">Download</a></figcaption></figure>"#)
        })
        .collect();
    let cap = caption.filter(|c| !c.trim().is_empty()).map(|c| {
        format!(r#"<section class="cap"><div class="row"><b>Caption</b><button onclick="copyCap()">Copy</button></div><textarea id="cap" readonly>{}</textarea></section>"#, esc(c))
    });
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Spillover</title>
<style>
:root{{color-scheme:dark}}body{{margin:0;background:#000;color:#eee;font:14px ui-monospace,Menlo,Consolas,monospace}}
header{{padding:18px 16px 6px}}h1{{font-size:16px;margin:0 0 6px;color:#80ed99}}p{{margin:0;color:#999;font-size:12px;line-height:1.5}}
main{{padding:8px 16px 40px;display:flex;flex-direction:column;gap:18px}}figure{{margin:0}}img{{width:100%;display:block;border-radius:6px;background:#111}}
figcaption{{display:flex;justify-content:space-between;gap:8px;padding:6px 2px;font-size:12px;color:#aaa}}figcaption span{{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
a{{color:#57cc99}}.cap textarea{{width:100%;box-sizing:border-box;min-height:120px;background:#111;color:#eee;border:1px solid #333;border-radius:6px;padding:8px;font:inherit}}
.row{{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}}button{{background:#57cc99;color:#000;border:0;border-radius:6px;padding:6px 12px;font:inherit;font-weight:700}}
</style></head><body><header><h1>spillover · {count} file{s}</h1><p>Long-press a photo and choose “Save to Photos” (iPhone) or “Download image” (Android). Swipe order = file order.</p></header>
<main>{cap}{items}</main>
<script>function copyCap(){{var t=document.getElementById('cap');t.removeAttribute('readonly');t.select();t.setSelectionRange(0,1e6);try{{document.execCommand('copy')}}catch(e){{}}t.setAttribute('readonly','');t.blur()}}</script></body></html>"#,
        count = files.len(),
        s = if files.len() == 1 { "" } else { "s" },
        cap = cap.unwrap_or_default(),
        items = items,
    )
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("valid header")
}

fn serve(req: tiny_http::Request, token: &str, files: &[PathBuf], page: &str) {
    let no_store = header("Cache-Control", "no-store");
    let res = match route(token, req.url()) {
        Route::Slash => req.respond(Response::empty(303).with_header(header("Location", &format!("/{token}/"))).with_header(no_store)),
        Route::Page => req.respond(Response::from_string(page).with_header(header("Content-Type", "text/html; charset=utf-8")).with_header(no_store)),
        Route::File(i, download) => match files.get(i).and_then(|p| std::fs::File::open(p).ok().map(|f| (p, f))) {
            Some((p, f)) => {
                let mut r = Response::from_file(f).with_header(header("Content-Type", mime(p))).with_header(no_store);
                if download {
                    let name = file_name(p).replace('"', "");
                    r = r.with_header(header("Content-Disposition", &format!("attachment; filename=\"{name}\"")));
                }
                req.respond(r)
            }
            None => req.respond(Response::from_string("Not found").with_status_code(404)),
        },
        Route::NotFound => req.respond(Response::from_string("Not found").with_status_code(404)),
    };
    let _ = res;
}

/// Start serving `files` on `bind` (port 0 = any free port). The URL uses `public_ip`.
pub fn start(files: Vec<PathBuf>, caption: Option<String>, bind: SocketAddr, public_ip: IpAddr, ttl: Duration) -> Result<Share, String> {
    if files.is_empty() {
        return Err("Nothing to send: export something first.".into());
    }
    let server = Server::http(bind).map_err(|e| format!("Cannot start the share server: {e}"))?;
    let port = server.server_addr().to_ip().map(|a| a.port()).ok_or("no port")?;
    let token = new_token();
    let host = match public_ip {
        IpAddr::V6(ip) => format!("[{ip}]"),
        IpAddr::V4(ip) => ip.to_string(),
    };
    let url = format!("http://{host}:{port}/{token}/");
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let page = page_html(&files, caption.as_deref());
    let thread = std::thread::spawn(move || {
        let deadline = Instant::now() + ttl;
        while !flag.load(Ordering::SeqCst) && Instant::now() < deadline {
            if let Ok(Some(req)) = server.recv_timeout(Duration::from_millis(250)) {
                serve(req, &token, &files, &page);
            }
        }
    });
    Ok(Share { url, stop, thread: Some(thread) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    const T: &str = "abc123";

    #[test]
    fn routes() {
        assert_eq!(route(T, "/abc123"), Route::Slash);
        assert_eq!(route(T, "/abc123/"), Route::Page);
        assert_eq!(route(T, "/abc123/?x=1"), Route::Page);
        assert_eq!(route(T, "/abc123/f/0"), Route::File(0, false));
        assert_eq!(route(T, "/abc123/d/12"), Route::File(12, true));
        // Wrong or missing token, unknown paths, anything that looks like a path.
        for bad in ["/", "/abc123f/0", "/abc123//f/0", "/abc12/", "/abc1234/", "/xyz/f/0", "/abc123/f/", "/abc123/f/../../etc/passwd", "/abc123/f/0/../1", "/abc123/f/-1", "/abc123/x/0", "/abc123/f/%2e%2e", "/abc123/../abc123/f/0"] {
            assert_eq!(route(T, bad), Route::NotFound, "{bad}");
        }
    }

    #[test]
    fn tokens_are_random_hex() {
        let (a, b) = (new_token(), new_token());
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn page_escapes_names_and_caption() {
        let html = page_html(&[PathBuf::from("a<b>.jpg")], Some("hi <script>"));
        assert!(html.contains("a&lt;b&gt;.jpg") && html.contains("hi &lt;script&gt;"));
        assert!(!html.contains("<script>alert") && html.contains(r#"src="f/0""#));
    }

    #[test]
    fn qr_is_svg() {
        assert!(qr_svg("http://192.168.1.2:1234/abc/").unwrap().starts_with("<?xml"));
    }

    fn get(addr: SocketAddr, path: &str) -> (u16, Vec<u8>) {
        let mut s = TcpStream::connect(addr).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").unwrap();
        let mut buf = Vec::new();
        s.read_to_end(&mut buf).unwrap();
        let head_end = buf.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let status = String::from_utf8_lossy(&buf[9..12]).parse().unwrap();
        (status, buf[head_end + 4..].to_vec())
    }

    #[test]
    fn serves_only_the_shared_files() {
        let dir = tempfile::tempdir().unwrap();
        let shared = dir.path().join("01_one.jpg");
        let secret = dir.path().join("secret.txt");
        std::fs::write(&shared, b"JPEGDATA").unwrap();
        std::fs::write(&secret, b"nope").unwrap();
        let share = start(vec![shared], Some("caption".into()), "127.0.0.1:0".parse().unwrap(), IpAddr::V4(Ipv4Addr::LOCALHOST), DEFAULT_TTL).unwrap();
        let url = share.url.clone();
        let rest = url.strip_prefix("http://").unwrap();
        let (hostport, path) = rest.split_once('/').unwrap();
        let addr: SocketAddr = hostport.parse().unwrap();
        let base = format!("/{path}");
        let token = path.trim_end_matches('/');

        let (st, body) = get(addr, &base);
        assert_eq!(st, 200);
        assert!(String::from_utf8_lossy(&body).contains("01_one.jpg"));
        assert_eq!(get(addr, &format!("{base}f/0")), (200, b"JPEGDATA".to_vec()));
        assert_eq!(get(addr, &format!("{base}f/1")).0, 404, "index past the list");
        assert_eq!(get(addr, &format!("/{token}x/f/0")).0, 404, "wrong token");
        assert_eq!(get(addr, "/secret.txt").0, 404);
        assert_eq!(get(addr, &format!("{base}f/../secret.txt")).0, 404);
        assert_eq!(get(addr, &format!("/{token}")).0, 303);

        drop(share);
        // Stopped: new connections fail or are never answered.
        assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_err() || {
            let mut s = TcpStream::connect(addr).unwrap();
            s.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
            let _ = write!(s, "GET {base} HTTP/1.1\r\nHost: x\r\n\r\n");
            let mut b = [0u8; 1];
            !matches!(s.read(&mut b), Ok(n) if n > 0)
        });
    }

    #[test]
    fn expires() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("a.jpg");
        std::fs::write(&f, b"x").unwrap();
        let share = start(vec![f], None, "127.0.0.1:0".parse().unwrap(), IpAddr::V4(Ipv4Addr::LOCALHOST), Duration::from_millis(100)).unwrap();
        std::thread::sleep(Duration::from_millis(600));
        assert!(!share.is_running());
    }
}
