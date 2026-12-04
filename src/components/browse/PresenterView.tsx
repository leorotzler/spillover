import { useEffect, useState } from "react";
import { bestSrc, useBrowse } from "../../browseStore";
import { useStore } from "../../store";
import { FitImg } from "./FitImg";

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
};

/** Main window while presenting: what the audience sees now, what comes next, and a timer. */
export function PresenterView() {
  const present = useBrowse((s) => s.present);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  if (!present) return null;
  const { list, index, blank, monitor, startedAt } = present;
  const st = useBrowse.getState();
  const ratio = monitor ? monitor.width / monitor.height : 16 / 9;
  const atEnd = index >= list.length - 1;

  return (
    <div className="presenter">
      <div className="pv-main">
        <div className="pv-head">
          <h3>On screen{blank && <span className="warn"> · blanked</span>}</h3>
          <span className="pv-count">
            {index + 1} <span className="muted">/ {list.length}</span>
          </span>
        </div>
        <Screen path={list[index]} ratio={ratio} blank={blank} />
        <div className="pv-name muted">{st.byPath[list[index]]?.name}</div>
      </div>
      <aside className="pv-side">
        <div className="pv-head">
          <h3>Next</h3>
        </div>
        {atEnd ? (
          <div className="pv-end muted" style={{ aspectRatio: String(ratio) }}>
            End of presentation
          </div>
        ) : (
          <Screen path={list[index + 1]} ratio={ratio} blank={false} />
        )}
        <div className="pv-name muted">{atEnd ? "" : st.byPath[list[index + 1]]?.name}</div>

        <div className="pv-timer" title="Time since you pressed Play">
          {mmss(now - startedAt)}
        </div>
        <div className="pv-clock muted">{new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>

        <div className="row pv-nav">
          <button className="grow" onClick={() => st.presentGo(index - 1)} disabled={index === 0}>
            ← Back
          </button>
          <button className="grow primary" onClick={() => st.presentGo(index + 1)} disabled={atEnd}>
            Next →
          </button>
        </div>
        <div className="row">
          <button className="grow" onClick={st.toggleBlank}>
            {blank ? "Show image" : "Blank screen"} (B)
          </button>
          <button className="grow danger" onClick={st.endPresent}>
            End (Esc)
          </button>
        </div>
        <p className="muted small pv-keys">→ Space PageDown next · ← PageUp back · Home / End</p>
        {monitor && (
          <p className="muted small">
            On {monitor.name} · {monitor.width}×{monitor.height}
          </p>
        )}
      </aside>
    </div>
  );
}

/** A slide as the audience sees it: the monitor's shape, the background color, the image fitted. */
function Screen({ path, ratio, blank }: { path: string | undefined; ratio: number; blank: boolean }) {
  const bg = useStore((s) => s.settings.presentBg);
  const r = useBrowse((s) => bestSrc(s, path));
  const rotate = useBrowse((s) => (path ? (s.rotate[path] ?? 0) : 0));
  return (
    <div className="pv-screen" style={{ aspectRatio: String(ratio), background: bg, ["--r" as string]: ratio }}>
      {!blank && r && <FitImg src={r.src} w={r.w} h={r.h} rotate={rotate} />}
    </div>
  );
}
