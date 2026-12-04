import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { CropEditor } from "./components/CropEditor";
import { ExportPanel, runExport } from "./components/ExportPanel";
import { Inspector, useStraightening } from "./components/Inspector";
import { Library } from "./components/Library";
import { GridPreview, PhonePreview } from "./components/PhonePreview";
import { SetList } from "./components/SetList";
import { SettingsDialog } from "./components/SettingsDialog";
import { SlideRender } from "./components/SlideRender";
import { unviewPoint, viewItem } from "./crop";
import { SlideStrip } from "./components/SlideStrip";
import * as api from "./api";
import { fileSrc } from "./api";
import { fitLayout, fitSpecFor, rgbToHex } from "./border";
import { usePicker } from "./components/BorderControls";
import { useDrag } from "./drag";
import { MOD, baseName, dirOf, joinPath, modKey } from "./platform";
import { allPresets, frameRatio, presetOfSlide, turnSlide, useCurrent, useLibraryMap, useStore } from "./store";
import { KIND_LABELS, type AppMode, type View } from "./types";
import { Browse } from "./components/browse/Browse";
import { initBrowse, openDropped, useBrowse } from "./browseStore";
import { initPresentBus } from "./present";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./App.css";

const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "tif", "tiff"];
const PROJECT_FILTER = [{ name: "Spillover project", extensions: ["spillover"] }];
const MODES: { id: AppMode; label: string; title: string }[] = [
  { id: "instagram", label: "Instagram", title: `Sets, framing and export (${MOD}Shift+1)` },
  { id: "browse", label: "Browse", title: `Browse a folder and present it (${MOD}Shift+2)` },
];
const VIEWS: { id: View; label: string }[] = [
  { id: "edit", label: "Edit" },
  { id: "phone", label: "Phone" },
  { id: "grid", label: "Grid" },
];

async function confirmDiscard() {
  if (!useStore.getState().dirty) return true;
  return ask("You have unsaved changes in this project. Discard them?", { title: "Spillover", kind: "warning", okLabel: "Discard", cancelLabel: "Cancel" });
}

export default function App() {
  const settingsLoaded = useStore((s) => s.settingsLoaded);
  const settings = useStore((s) => s.settings);
  const view = useStore((s) => s.view);
  const mode = useStore((s) => s.settings.mode);
  const browseFolder = useBrowse((s) => s.folder);
  const projectPath = useStore((s) => s.projectPath);
  const dirty = useStore((s) => s.dirty);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const picking = usePicker((s) => !!s.target);
  const straightening = useStraightening();
  const toast = useStore((s) => s.toast);
  const { set, slide, index } = useCurrent();
  const lib = useLibraryMap();
  const drag = useDrag((s) => s.drag);
  const ghost = { x: useDrag((s) => s.x), y: useDrag((s) => s.y), thumb: useDrag((s) => s.thumb) };
  const [fileOver, setFileOver] = useState(false);
  const presenting = useBrowse((s) => !!s.present);
  const st = useStore.getState();

  useEffect(() => {
    useStore.getState().init();
    initBrowse();
    initPresentBus();
  }, []);

  // Hide the webview's own context menu (reload, share, inspect…); keep it in text fields for copy/paste.
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      const editable = t.closest("textarea, [contenteditable]") || (t instanceof HTMLInputElement && !["range", "checkbox", "color"].includes(t.type));
      if (!editable) e.preventDefault();
    };
    window.addEventListener("contextmenu", onMenu);
    return () => window.removeEventListener("contextmenu", onMenu);
  }, []);

  // Theme: "system" follows the OS via prefers-color-scheme.
  useEffect(() => {
    const el = document.documentElement;
    if (settings.theme === "system") delete el.dataset.theme;
    else el.dataset.theme = settings.theme;
  }, [settings.theme]);

  // Window title shows the project and unsaved state (or the browsed folder).
  useEffect(() => {
    const name = projectPath ? baseName(projectPath).replace(/\.spillover$/, "") : "Untitled";
    const title = mode === "browse" ? `${browseFolder ? baseName(browseFolder) : "Browse"} — Spillover` : `${dirty ? "• " : ""}${name} — Spillover`;
    getCurrentWindow()
      .setTitle(title)
      .catch(() => {});
  }, [projectPath, dirty, mode, browseFolder]);

  // Ask before closing with unsaved changes.
  useEffect(() => {
    const un = getCurrentWindow().onCloseRequested(async (e) => {
      if (!(await confirmDiscard())) e.preventDefault();
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  // Native file drops: add to the library, and to a set when dropped on its strip or row.
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent(async (e) => {
      const p = e.payload;
      if (p.type === "enter" || p.type === "over") setFileOver(true);
      else if (p.type === "leave") setFileOver(false);
      else if (p.type === "drop") {
        setFileOver(false);
        // Browse: open the dropped folder (or the folder of a dropped file).
        if (useStore.getState().settings.mode === "browse") {
          if (p.paths[0] && !useBrowse.getState().present) openDropped(p.paths[0]);
          return;
        }
        const dpr = window.devicePixelRatio || 1;
        const el = document.elementFromPoint(p.position.x / dpr, p.position.y / dpr);
        const setId = el?.closest<HTMLElement>("[data-strip-set]")?.dataset.stripSet ?? el?.closest<HTMLElement>("[data-drop-set]")?.dataset.dropSet;
        const found = await useStore.getState().importPaths(p.paths);
        if (setId && found.length) useStore.getState().addSlides(setId, found);
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  const importFolder = async () => {
    const dir = await open({ directory: true, defaultPath: settings.inDir || undefined });
    if (typeof dir !== "string") return;
    st.update({ inDir: dir, outDir: settings.outDir || joinPath(dir, "spillover") });
    st.importPaths([dir]);
  };

  const addFiles = async (toSet?: string) => {
    const files = await open({ multiple: true, defaultPath: settings.inDir || undefined, filters: [{ name: "Images", extensions: IMAGE_EXTS }] });
    if (!files?.length) return;
    st.update({ inDir: dirOf(files[0]), outDir: settings.outDir || joinPath(dirOf(files[0]), "spillover") });
    const found = await st.importPaths(files);
    if (toSet && found.length) useStore.getState().addSlides(toSet, found);
  };

  const saveProject = async (as = false) => {
    let path = useStore.getState().projectPath;
    if (!path || as) {
      const p = await save({ filters: PROJECT_FILTER, defaultPath: path ?? (settings.inDir ? joinPath(settings.inDir, "project.spillover") : "project.spillover") });
      if (!p) return;
      path = p;
    }
    try {
      await useStore.getState().saveProject(path);
      st.notify(`Saved ${baseName(path)}`);
    } catch (e) {
      st.notify(`Save failed: ${e}`);
    }
  };

  const openProject = async () => {
    if (!(await confirmDiscard())) return;
    const p = await open({ filters: PROJECT_FILTER, defaultPath: settings.inDir || undefined });
    if (typeof p !== "string") return;
    try {
      await useStore.getState().openProject(p);
    } catch (e) {
      st.notify(String(e instanceof Error ? e.message : e));
    }
  };

  const newProject = async () => {
    if (await confirmDiscard()) st.newProject();
  };

  // Keyboard shortcuts (Cmd on Mac, Ctrl elsewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (e.key === "Escape" && s.settingsOpen) return s.setSettingsOpen(false);
      if (e.key === "Escape" && usePicker.getState().target) return usePicker.setState({ target: null });
      const t = e.target as HTMLElement;
      const typing = t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA";
      if (modKey(e) && e.shiftKey && (e.code === "Digit1" || e.code === "Digit2") && !useBrowse.getState().present) {
        e.preventDefault();
        return s.update({ mode: e.code === "Digit1" ? "instagram" : "browse" });
      }
      // Browse mode has its own keys (components/browse/Browse.tsx).
      if (s.settings.mode === "browse") {
        if (modKey(e) && e.key === ",") (e.preventDefault(), s.setSettingsOpen(true));
        return;
      }
      if (modKey(e)) {
        const k = e.key.toLowerCase();
        // Undo/redo of the sets; inside text fields the native text undo wins.
        if ((k === "z" || k === "y") && !typing && !s.settingsOpen) {
          e.preventDefault();
          if (k === "y" || e.shiftKey) s.redo();
          else s.undo();
          return;
        }
        const run: Record<string, () => void> = {
          s: () => saveProject(e.shiftKey),
          o: () => openProject(),
          e: () => {
            const cur = s.sets.find((x) => x.id === s.currentSetId);
            if (cur && !s.exp.running) runExport(e.shiftKey ? s.sets : [cur]);
          },
          ",": () => s.setSettingsOpen(true),
          "1": () => s.setView("edit"),
          "2": () => s.setView("phone"),
          "3": () => s.setView("grid"),
        };
        if (run[k]) {
          e.preventDefault();
          run[k]();
        }
        return;
      }
      if (typing || s.settingsOpen) return;
      const cur = s.sets.find((x) => x.id === s.currentSetId);
      const sl = cur?.kind === "panorama" ? cur.slides[0] : cur?.slides[s.currentSlide];
      if (e.key === "ArrowRight") (s.stepSlide(1), e.preventDefault());
      else if (e.key === "ArrowLeft") (s.stepSlide(-1), e.preventDefault());
      else if (!cur || !sl) return;
      else if (e.key.toLowerCase() === "r") s.setCrop(cur.id, sl.id, null);
      else if (e.key === "[" || e.key === "]") turnSlide(cur.id, sl, e.key === "]" ? 1 : -1);
      else if (e.key.toLowerCase() === "f" && cur.kind !== "panorama") s.patchSlide(cur.id, sl.id, { fit: !sl.fit });
      else if ((e.key === "Delete" || e.key === "Backspace") && s.view === "edit") s.removeSlide(cur.id, cur.kind === "panorama" ? 0 : s.currentSlide);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!settingsLoaded) return <div className="app" />;

  const presets = allPresets(settings);
  const raw = slide && lib.get(slide.path);
  const item = raw && viewItem(raw, slide);
  const ratio = set && slide ? frameRatio(set, slide, presets) : 1;
  const preset = set ? presetOfSlide(set, slide, presets) : undefined;
  const slideCount = set ? (set.kind === "panorama" ? 1 : set.slides.length) : 0;

  return (
    <div className={`app ${fileOver ? "file-over" : ""}`}>
      <header className="toolbar">
        <div className="brand">
          <span className="brand-mark" />
          spillover
        </div>
        <div className="seg modes">
          {MODES.map((m) => (
            <button key={m.id} className={mode === m.id ? "on" : ""} onClick={() => st.update({ mode: m.id })} title={m.title} disabled={!!presenting && m.id !== mode}>
              {m.label}
            </button>
          ))}
        </div>
        {mode === "instagram" && (
          <>
        <div className="project" title={projectPath ?? "Not saved yet"}>
          {projectPath ? baseName(projectPath) : "untitled"}
          {dirty && <span className="dirty" title="Unsaved changes" />}
        </div>
        <div className="tb-group">
          <button className="ghost" onClick={newProject} title="New project">
            New
          </button>
          <button className="ghost" onClick={openProject} title={`Open project (${MOD}O)`}>
            Open
          </button>
          <button className="ghost" onClick={() => saveProject()} title={`Save project (${MOD}S, ${MOD}Shift+S to save as)`}>
            Save
          </button>
        </div>
        <div className="tb-group">
          <button className="ghost icon" onClick={st.undo} disabled={!canUndo} title={`Undo (${MOD}Z)`}>
            ↶
          </button>
          <button className="ghost icon" onClick={st.redo} disabled={!canRedo} title={`Redo (${MOD}Shift+Z)`}>
            ↷
          </button>
        </div>
        <div className="tb-sep" />
        <div className="tb-group">
          <button onClick={importFolder}>Import folder</button>
          <button onClick={() => addFiles()}>Add files</button>
        </div>
          </>
        )}
        {import.meta.env.DEV && <DevPathInput />}
        <div className="spacer" />
        {mode === "instagram" && (
          <div className="seg views">
            {VIEWS.map((v, i) => (
              <button key={v.id} className={view === v.id ? "on" : ""} onClick={() => st.setView(v.id)} title={`${MOD}${i + 1}`}>
                {v.label}
              </button>
            ))}
          </div>
        )}
        <button className="icon gear" onClick={() => st.setSettingsOpen(true)} title={`Settings (${MOD},)`}>
          ⚙
        </button>
      </header>

      {mode === "browse" ? (
        <main className="body">
          <Browse />
        </main>
      ) : (
      <main className="body">
        <aside className="left">
          <SetList />
          <Library onImport={() => addFiles()} />
        </aside>

        <section className="center">
          {view === "phone" ? (
            <PhonePreview />
          ) : view === "grid" ? (
            <GridPreview />
          ) : set && slide && item ? (
            <>
              {slide.fit ? (
                <div className="fit-stage">
                  <div
                    className={`fit-frame ${picking ? "picking" : ""}`}
                    style={{ ["--r" as string]: ratio }}
                    onClick={(e) => {
                      const target = usePicker.getState().target;
                      const spec = fitSpecFor(set, slide, lib, presets, settings.handle);
                      if (!target || !spec || !item.preview) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      const box = fitLayout(item.width, item.height, ratio, spec.border, spec.longEdge);
                      const u = ((e.clientX - r.left) / r.width - box.x) / box.w;
                      const v = ((e.clientY - r.top) / r.height - box.y) / box.h;
                      if (u < 0 || u > 1 || v < 0 || v > 1) return;
                      const [ou, ov] = unviewPoint(item, u, v);
                      usePicker.setState({ target: null });
                      api.pickColor(item.preview, ou, ov).then((c) => {
                        const color = rgbToHex(c);
                        const s = useStore.getState();
                        const cur = s.sets.find((x) => x.id === target.setId);
                        const sl = cur?.slides.find((x) => x.id === target.slideId);
                        if (target.slideId && sl) s.patchSlide(target.setId, sl.id, { border: { ...sl.border, color } });
                        else s.setBorder(target.setId, { color });
                      }, () => {});
                    }}
                  >
                    <SlideRender item={item} ratio={ratio} fit={fitSpecFor(set, slide, lib, presets, settings.handle)} hi />
                  </div>
                </div>
              ) : (
                <CropEditor
                  key={`${set.id}|${slide.id}|${ratio}`}
                  item={item}
                  ratio={ratio}
                  rect={slide.crop}
                  divisions={set.kind === "panorama" ? set.panoCount : 1}
                  onChange={(r) => st.setCrop(set.id, slide.id, r)}
                />
              )}
              {straightening && <div className="straighten-grid" />}
              <div className="editor-bar">
                {set.kind !== "panorama" && (
                  <>
                    <button className="sm" onClick={() => st.stepSlide(-1)} disabled={index === 0}>
                      ←
                    </button>
                    <span className="muted">
                      {String(index + 1).padStart(2, "0")}/{String(slideCount).padStart(2, "0")}
                    </span>
                    <button className="sm" onClick={() => st.stepSlide(1)} disabled={index >= slideCount - 1}>
                      →
                    </button>
                  </>
                )}
                <span className="info">
                  <b>{item.name}</b> → {set.kind === "panorama" ? `${set.panoCount} × ` : ""}
                  {preset?.width}×{preset?.height}
                </span>
                <div className="spacer" />
                <span className="keys muted">
                  {slide.fit ? "F crop instead" : "drag · scroll to zoom · dbl-click / R reset"} · [ ] rotate
                  {set.kind !== "panorama" && !slide.fit ? " · F fit" : ""}
                </span>
              </div>
            </>
          ) : (
            <div className="empty">
              <div className="empty-mark" />
              <h2>{set?.kind === "panorama" ? "Drop one wide image" : `Fill ${set?.name ?? "a set"}`}</h2>
              <p className="muted">
                {set?.kind === "panorama"
                  ? "It gets split into seamless slides that line up as you swipe."
                  : "Drop images on the window, double-click them in the library, or drag them onto the strip below."}
              </p>
              <div className="row center-row">
                <button className="primary" onClick={() => addFiles(set?.id)}>
                  Add images to {set ? KIND_LABELS[set.kind].toLowerCase() : "set"}
                </button>
                <button onClick={importFolder}>Import folder</button>
              </div>
            </div>
          )}
          <SlideStrip onAdd={() => addFiles(set?.id)} />
        </section>

        <aside className="right">
          <Inspector />
          <ExportPanel />
        </aside>
      </main>
      )}

      {drag && (
        <div className="drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
          {ghost.thumb && <img src={fileSrc(ghost.thumb)} alt="" />}
          {(drag.kind === "library" || drag.kind === "browse") && drag.paths.length > 1 && <span>{drag.paths.length}</span>}
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
      <SettingsDialog />
    </div>
  );
}

/** Dev-only: load a path without the native dialog (handy for testing). */
function DevPathInput() {
  const [v, setV] = useState("");
  return (
    <input
      className="dev-path"
      placeholder="dev: path ⏎"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && v.trim()) {
          if (useStore.getState().settings.mode === "browse") openDropped(v.trim());
          else useStore.getState().importPaths([v.trim()]);
          setV("");
        }
      }}
    />
  );
}
