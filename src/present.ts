/**
 * Main window ⇄ presentation window messages. The main window is the source of truth:
 * it sends what to show; the presentation window sends key presses back.
 */
import { emitTo, listen } from "@tauri-apps/api/event";
import { bestSrc, useBrowse } from "./browseStore";
import { useStore } from "./store";
import type { Rotation } from "./types";

export interface ShowMsg {
  /** Cache file of the image (display rendition, or thumbnail until that is ready). */
  src: string | null;
  w: number;
  h: number;
  rotate: Rotation;
  bg: string;
  fade: boolean;
  blank: boolean;
  /** Changes when the slide changes (drives the crossfade). */
  slide: string;
}

export const EV_SHOW = "present:show";
export const EV_KEY = "present:key";
export const EV_READY = "present:ready";
export const EV_CLOSED = "present:closed";
export const PRESENT_WINDOW = "presentation";

/** Keys that control a running presentation (also used by clickers: PageUp/PageDown, B, Esc). */
export function presentKey(key: string): boolean {
  const s = useBrowse.getState();
  const p = s.present;
  if (!p) return false;
  if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key)) s.presentGo(p.index + 1);
  else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(key)) s.presentGo(p.index - 1);
  else if (key === "Home") s.presentGo(0);
  else if (key === "End") s.presentGo(p.list.length - 1);
  else if (key === "b" || key === "B" || key === ".") s.toggleBlank();
  else if (key === "Escape") s.endPresent();
  else return false;
  return true;
}

function message(): ShowMsg | null {
  const s = useBrowse.getState();
  const p = s.present;
  if (!p) return null;
  const path = p.list[p.index];
  const r = bestSrc(s, path);
  const st = useStore.getState().settings;
  return { src: r?.src ?? null, w: r?.w ?? 1, h: r?.h ?? 1, rotate: s.rotate[path] ?? 0, bg: st.presentBg, fade: st.presentFade, blank: p.blank, slide: `${p.index}|${path}` };
}

let last = "";
function push(force = false) {
  const m = message();
  if (!m) {
    last = "";
    return;
  }
  const json = JSON.stringify(m);
  if (!force && json === last) return;
  last = json;
  emitTo(PRESENT_WINDOW, EV_SHOW, m).catch(() => {});
}

let started = false;
/** Main window only: keep the presentation window in sync and react to its keys. */
export function initPresentBus() {
  if (started) return;
  started = true;
  useBrowse.subscribe((s, prev) => {
    if (s.present !== prev.present || s.displays !== prev.displays || s.thumbs !== prev.thumbs || s.rotate !== prev.rotate) push();
  });
  useStore.subscribe((s, prev) => {
    if (s.settings !== prev.settings) push();
  });
  listen<{ key: string }>(EV_KEY, (e) => presentKey(e.payload.key));
  listen(EV_READY, () => push(true));
  listen(EV_CLOSED, () => {
    // Closed from the presentation window itself (Alt+F4, …).
    if (useBrowse.getState().present) useBrowse.getState().endPresent();
  });
}
