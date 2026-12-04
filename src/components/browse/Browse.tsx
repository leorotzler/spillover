import { useEffect } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { gridLayout, useBrowse, type BrowseSort } from "../../browseStore";
import { MOD, baseName, dirOf, modKey } from "../../platform";
import { presentKey } from "../../present";
import { useStore } from "../../store";
import { BrowseDetail } from "./BrowseDetail";
import { BrowseGrid } from "./BrowseGrid";
import { PresenterView } from "./PresenterView";

const SORTS: { id: BrowseSort; label: string; title: string }[] = [
  { id: "name", label: "Name", title: "By file name" },
  { id: "date", label: "Date", title: "By file modified date" },
  { id: "custom", label: "Custom", title: "Your own order: drag images to rearrange" },
];

export async function chooseFolder() {
  const start = useBrowse.getState().folder ?? (useStore.getState().settings.browseFolder || undefined);
  const dir = await open({ directory: true, defaultPath: start });
  if (typeof dir === "string") useBrowse.getState().open(dir);
}

/** The images an action applies to: the selection, or the current image. */
const targets = () => {
  const s = useBrowse.getState();
  return s.selected.size ? s.list.filter((p) => s.selected.has(p)) : s.current ? [s.current] : [];
};

async function addToInstagram() {
  const s = useBrowse.getState();
  const paths = targets();
  const ok = paths.filter((p) => !s.byPath[p]?.raw);
  const st = useStore.getState();
  if (!ok.length) return st.notify("RAW files can’t be added to Instagram sets yet.");
  const found = await st.importPaths(ok);
  const skipped = paths.length - ok.length;
  st.notify(`Added ${found.length} to the Instagram library${skipped ? ` (${skipped} RAW skipped)` : ""}.`);
}

export function Browse() {
  const folder = useBrowse((s) => s.folder);
  const view = useBrowse((s) => s.view);
  const presenting = useBrowse((s) => !!s.present);
  const loading = useBrowse((s) => s.loading);
  const empty = useBrowse((s) => s.list.length === 0);
  const lastFolder = useStore((s) => s.settings.browseFolder);

  // Reopen the last folder the first time Browse is shown.
  useEffect(() => {
    const s = useBrowse.getState();
    if (!s.folder && !s.loading && lastFolder) s.open(lastFolder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keys (the app-wide handler leaves browse mode to us).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const app = useStore.getState();
      if (app.settingsOpen || app.settings.mode !== "browse") return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
      const s = useBrowse.getState();
      if (s.present) {
        if (presentKey(e.key)) e.preventDefault();
        return;
      }
      if (modKey(e)) {
        const k = e.key.toLowerCase();
        if (k === "a") (s.selectAll(), e.preventDefault());
        else if (e.key === "Enter") (s.play(), e.preventDefault());
        else if (k === "o") (chooseFolder(), e.preventDefault());
        return;
      }
      const vertical = s.view === "grid" ? gridLayout.cols : 1;
      const run: Record<string, () => void> = {
        ArrowRight: () => s.step(1),
        ArrowLeft: () => s.step(-1),
        ArrowDown: () => s.step(vertical),
        ArrowUp: () => s.step(-vertical),
        Home: () => s.step(-s.list.length),
        End: () => s.step(s.list.length),
        Enter: () => s.setView("detail"),
        " ": () => s.setView(s.view === "grid" ? "detail" : "grid"),
        Escape: () => s.setView("grid"),
        "[": () => s.rotateBy(targets(), -1),
        "]": () => s.rotateBy(targets(), 1),
        F5: () => s.play(),
      };
      if (run[e.key]) {
        e.preventDefault();
        run[e.key]();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (presenting) return <PresenterView />;

  return (
    <div className="browse">
      <BrowseBar />
      {!folder ? (
        <div className="empty">
          <div className="empty-mark" />
          <h2>Browse a folder</h2>
          <p className="muted">JPG, PNG, WebP, TIFF and camera RAW files (CR3, NEF, ARW, RAF, DNG, …). Rotations and your own order are saved by the app; your files are never changed.</p>
          <div className="row center-row">
            <button className="primary" onClick={chooseFolder}>
              Open folder
            </button>
          </div>
        </div>
      ) : empty ? (
        <div className="empty">
          {loading ? <span className="spin" /> : <h2>No images here</h2>}
          {!loading && <p className="muted">Pick a subfolder above or open another folder.</p>}
        </div>
      ) : view === "grid" ? (
        <BrowseGrid />
      ) : (
        <BrowseDetail />
      )}
    </div>
  );
}

function BrowseBar() {
  const folder = useBrowse((s) => s.folder);
  const folders = useBrowse((s) => s.folders);
  const count = useBrowse((s) => s.list.length);
  const selected = useBrowse((s) => s.selected.size);
  const sort = useBrowse((s) => s.sort);
  const view = useBrowse((s) => s.view);
  const monitors = useBrowse((s) => s.monitors);
  const settings = useStore((s) => s.settings);
  const update = useStore.getState().update;
  const b = useBrowse.getState();
  const recent = settings.browseRecent.filter((d) => d !== folder);
  const parent = folder ? dirOf(folder) : "";
  const monitor = monitors.find((m) => m.name === settings.presentMonitor) ?? monitors.find((m) => !m.primary) ?? monitors[0];

  return (
    <div className="browse-bar">
      <button onClick={chooseFolder} title={`Open folder (${MOD}O)`}>
        Open folder
      </button>
      {folder && (
        <>
          <button className="ghost icon" onClick={() => b.open(parent)} disabled={!parent || parent === folder} title={`Up to ${parent}`}>
            ↑
          </button>
          <span className="bfolder" title={folder}>
            {baseName(folder) || folder}
          </span>
        </>
      )}
      {folders.length > 0 && (
        <select value="" onChange={(e) => e.target.value && b.open(e.target.value)} title="Subfolders">
          <option value="">{folders.length} subfolder{folders.length > 1 ? "s" : ""}</option>
          {folders.map((f) => (
            <option key={f.path} value={f.path}>
              {f.name}
            </option>
          ))}
        </select>
      )}
      {recent.length > 0 && (
        <select value="" onChange={(e) => e.target.value && b.open(e.target.value)} title="Recent folders">
          <option value="">Recent</option>
          {recent.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      )}
      {folder && (
        <span className="muted small">
          {count} image{count === 1 ? "" : "s"}
          {selected > 1 ? ` · ${selected} selected` : ""}
        </span>
      )}
      <div className="spacer" />
      {folder && count > 0 && (
        <>
          <div className="seg" title="Order (also the presentation order)">
            {SORTS.map((x) => (
              <button key={x.id} className={sort === x.id ? "on" : ""} onClick={() => b.setSort(x.id)} title={x.title}>
                {x.label}
              </button>
            ))}
          </div>
          {view === "grid" && (
            <input
              type="range"
              className="bsize"
              min={110}
              max={360}
              step={10}
              value={settings.browseThumbSize}
              onChange={(e) => update({ browseThumbSize: +e.target.value })}
              title="Thumbnail size"
            />
          )}
          <div className="seg">
            <button className={view === "grid" ? "on" : ""} onClick={() => b.setView("grid")} title="Grid (Esc)">
              Grid
            </button>
            <button className={view === "detail" ? "on" : ""} onClick={() => b.setView("detail")} title="Detail (Enter)">
              Detail
            </button>
          </div>
          <div className="tb-group">
            <button className="ghost icon" onClick={() => b.rotateBy(targets(), -1)} title="Rotate left ([)">
              ⟲
            </button>
            <button className="ghost icon" onClick={() => b.rotateBy(targets(), 1)} title="Rotate right (])">
              ⟳
            </button>
          </div>
          <button onClick={addToInstagram} title="Add the selected images to the Instagram library">
            → Instagram
          </button>
          <div className="tb-sep" />
          {monitors.length > 1 && (
            <select value={monitor?.name ?? ""} onChange={(e) => update({ presentMonitor: e.target.value })} title="Present on this display" onFocus={() => b.loadMonitors()}>
              {monitors.map((m, i) => (
                <option key={m.name + i} value={m.name}>
                  {m.name} · {m.width}×{m.height}
                  {m.primary ? " (main)" : ""}
                </option>
              ))}
            </select>
          )}
          <input type="color" className="bbg" value={settings.presentBg} onChange={(e) => update({ presentBg: e.target.value })} title="Presentation background" />
          <button className="primary" onClick={b.play} title={`Play from the current image, or only the selected ones (F5, ${MOD}Enter)`}>
            ▶ Play{selected > 1 ? ` ${selected}` : ""}
          </button>
        </>
      )}
    </div>
  );
}
