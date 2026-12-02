import { open } from "@tauri-apps/plugin-dialog";
import * as api from "../api";
import { buildJobs, fileName, outputCount } from "../export";
import { captionFile } from "../meta";
import { stemOf } from "../platform";
import { allPresets, useCurrent, useStore } from "../store";
import { useState } from "react";
import { CAROUSEL_LIMIT, type Format, type PostSet } from "../types";
import { SendToPhone } from "./SendToPhone";

const FORMATS: Format[] = ["jpg", "png", "webp"];

export async function runExport(sets: PostSet[]) {
  const st = useStore.getState();
  const { settings, setExp, notify } = st;
  if (!settings.outDir) {
    const dir = await open({ directory: true, title: "Choose an output folder", defaultPath: settings.inDir || undefined });
    if (typeof dir !== "string") return;
    st.update({ outDir: dir });
  }
  const s = useStore.getState().settings;
  const lib = new Map(useStore.getState().library.map((i) => [i.path, i]));
  const jobs = buildJobs(sets, lib, allPresets(s), s);
  if (!jobs.length) {
    notify("Nothing to export — add images to a set first.");
    return;
  }
  const caption = sets.map(captionFile).filter(Boolean).join("\n\n———\n\n");
  setExp({ running: true, done: 0, total: jobs.length, errors: [], summary: undefined, caption });
  try {
    const summary = await api.runExport(
      { jobs, encode: { format: s.format, quality: s.quality, srgb: s.srgb }, outDir: s.outDir, overwrite: s.overwrite },
      (p) => {
        const cur = useStore.getState().exp;
        setExp({ done: Math.max(cur.done, p.done), errors: p.error ? [...cur.errors, { path: p.path, error: p.error }] : cur.errors });
      },
    );
    setExp({ running: false, summary });
    if (s.writeCaption && !summary.cancelled) {
      for (const set of sets) {
        const text = captionFile(set);
        if (!text) continue;
        const sub = s.subfolders ? set.name : null;
        await api.writeTextFile(s.outDir, sub, sub ? "caption" : `${set.name} caption`, text).catch((e) => notify(`Caption file: ${e}`));
      }
    }
  } catch (e) {
    setExp({ running: false, errors: [{ path: "", error: String(e) }] });
  }
}

export function ExportPanel() {
  const settings = useStore((s) => s.settings);
  const sets = useStore((s) => s.sets);
  const exp = useStore((s) => s.exp);
  const { set } = useCurrent();
  const { update } = useStore.getState();
  const [sharing, setSharing] = useState(false);

  const pickOut = async () => {
    const dir = await open({ directory: true, defaultPath: settings.outDir || settings.inDir || undefined });
    if (typeof dir === "string") update({ outDir: dir });
  };

  const pct = exp.total ? Math.round((exp.done / exp.total) * 100) : 0;
  const totalFiles = sets.reduce((n, s) => n + outputCount(s), 0);
  const curFiles = set ? outputCount(set) : 0;
  const over = set?.kind === "carousel" && set.slides.length > CAROUSEL_LIMIT;
  const first = set?.slides[0];
  const example = set && first ? fileName(settings.pattern, { n: 1, name: stemOf(first.path), set: set.name, w: 1080, h: 1350 }) : null;

  return (
    <section className="panel">
      <h3>Export</h3>

      <div className="field">
        <span className="label">Output folder</span>
        <div className="row">
          <input className="grow mono-path" readOnly value={settings.outDir} placeholder="Choose a folder…" onClick={pickOut} title={settings.outDir} />
          <button onClick={pickOut}>…</button>
        </div>
      </div>

      <div className="field">
        <span className="label">Format</span>
        <div className="seg">
          {FORMATS.map((f) => (
            <button key={f} className={settings.format === f ? "on" : ""} onClick={() => update({ format: f })}>
              {f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {settings.format !== "png" && (
        <div className="field">
          <span className="label">
            Quality <b>{settings.quality}</b>
          </span>
          <input type="range" min={60} max={100} value={settings.quality} onChange={(e) => update({ quality: +e.target.value })} />
          <span className="hint">Instagram re-compresses uploads; 90 is a good balance.</span>
        </div>
      )}

      <div className="field">
        <span className="label">File name</span>
        <input value={settings.pattern} onChange={(e) => update({ pattern: e.target.value })} spellCheck={false} />
        <span className="hint">
          {"{n} {name} {set} {w} {h}"}
          {example && (
            <>
              {" "}
              → <code>{example}.{settings.format}</code>
            </>
          )}
        </span>
      </div>

      <label className="check">
        <input type="checkbox" checked={settings.subfolders} onChange={(e) => update({ subfolders: e.target.checked })} />
        <span>One folder per set</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.overwrite} onChange={(e) => update({ overwrite: e.target.checked })} />
        <span>Overwrite existing files</span>
      </label>
      <label className="check" title="caption.txt with the caption and alt texts, next to the images">
        <input type="checkbox" checked={settings.writeCaption} onChange={(e) => update({ writeCaption: e.target.checked })} />
        <span>Write caption.txt</span>
      </label>

      <div className="export-buttons">
        <button className="primary big" disabled={!curFiles || exp.running} onClick={() => set && runExport([set])}>
          Export {set?.name} · {curFiles}
        </button>
        <button disabled={!totalFiles || exp.running || sets.length < 2} onClick={() => runExport(sets)}>
          Export all sets · {totalFiles}
        </button>
        {over && <span className="hint warn">This carousel has more than {CAROUSEL_LIMIT} slides; Instagram won't accept them all.</span>}
      </div>

      {(exp.running || exp.summary || exp.errors.length > 0) && (
        <div className="progress-box">
          <div className="bar">
            <div style={{ width: `${exp.running ? pct : 100}%` }} />
          </div>
          <div className="row between">
            <span className="small">
              {exp.running
                ? `Exporting ${exp.done}/${exp.total}…`
                : exp.summary
                  ? `${exp.summary.cancelled ? "Cancelled" : "Done"} · ${exp.summary.files} files${exp.summary.failed ? ` · ${exp.summary.failed} failed` : ""} · ${(exp.summary.millis / 1000).toFixed(1)}s`
                  : "Export failed"}
            </span>
            {exp.running ? (
              <button className="sm" onClick={() => api.cancelExport()}>
                Cancel
              </button>
            ) : (
              exp.summary &&
              exp.summary.files > 0 && (
                <div className="row">
                  <button className="sm" onClick={() => setSharing(true)} title="Open the exported files on your phone via a QR code">
                    Send to phone
                  </button>
                  <button className="sm" onClick={() => api.revealPath(exp.summary?.firstOutput ?? settings.outDir)}>
                    Show files
                  </button>
                </div>
              )
            )}
          </div>
          {exp.errors.length > 0 && (
            <ul className="errors">
              {exp.errors.slice(0, 20).map((e, i) => (
                <li key={i} title={e.path}>
                  <b>{e.path.split(/[\\/]/).pop()}</b> {e.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {sharing && exp.summary && <SendToPhone files={exp.summary.outputs} caption={exp.caption} onClose={() => setSharing(false)} />}
    </section>
  );
}
