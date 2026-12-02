import { useEffect, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";

/**
 * "Send to phone": serves the last export on the local network and shows a QR code.
 * The server stops when the dialog closes or after 15 minutes.
 */
export function SendToPhone({ files, caption, onClose }: { files: string[]; caption?: string; onClose: () => void }) {
  const [info, setInfo] = useState<api.ShareInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const notify = useStore((s) => s.notify);

  useEffect(() => {
    let live = true;
    api.shareStart(files, caption || null).then(
      (i) => {
        if (!live) return;
        setInfo(i);
        setLeft(i.seconds);
      },
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
      api.shareStop().catch(() => {});
    };
  }, [files, caption]);

  useEffect(() => {
    if (!info) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [info]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copyUrl = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.url);
      notify("Link copied");
    } catch {
      /* ignore */
    }
  };

  const expired = !!info && left === 0;
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal share" role="dialog" aria-label="Send to phone">
        <div className="panel-title">
          <h2>Send to phone</h2>
          <button className="icon" onClick={onClose} title="Close and stop sharing (Esc)">
            ✕
          </button>
        </div>
        {error ? (
          <p className="hint warn">{error}</p>
        ) : !info ? (
          <p className="hint">Starting…</p>
        ) : (
          <div className="share-body">
            {/* SVG made by our own Rust command from the share URL. */}
            <div className={`qr ${expired ? "expired" : ""}`} dangerouslySetInnerHTML={{ __html: info.qrSvg }} />
            <div className="share-text">
              <p>
                Scan with your phone's camera to open <b>{files.length}</b> file{files.length === 1 ? "" : "s"}
                {caption ? " and the caption" : ""}. Long-press a photo to save it.
              </p>
              <button className="link-btn mono-path" onClick={copyUrl} title="Copy link">
                {info.url}
              </button>
              <p className="hint">
                {expired ? (
                  <span className="warn">Expired. Close and send again.</span>
                ) : (
                  <>
                    Stops in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} or when you close this.
                  </>
                )}
              </p>
              <p className="hint">
                Phone and computer must be on the same Wi-Fi. On Windows, allow Spillover on private networks the first time the firewall asks. Only these files are
                shared, read-only, behind a random link.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
