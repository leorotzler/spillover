/**
 * Browse + present: a folder of images (incl. RAW) with fast cached renditions, and a fullscreen
 * presentation on another monitor. Separate from the Instagram store and its undo history.
 */
import { create } from "zustand";
import * as api from "./api";
import { baseName, dirOf } from "./platform";
import { useStore } from "./store";
import type { Rotation } from "./types";

/** Long edge of grid / filmstrip thumbnails (px). */
export const THUMB_EDGE = 400;
const RECENT = 10;

export type BrowseSort = "name" | "date" | "custom";
export type BrowseView = "grid" | "detail";
export interface Rendered {
  src: string;
  w: number;
  h: number;
}
export interface Present {
  list: string[];
  index: number;
  startedAt: number;
  /** Screen shows only the background color. */
  blank: boolean;
  monitor: api.MonitorInfo | null;
}

/** Saved per folder in the app data dir (never next to the photos). */
interface FolderState {
  version: 1;
  sort: BrowseSort;
  /** File names in custom order. */
  order: string[];
  rotate: Record<string, Rotation>;
}

interface BrowseState {
  folder: string | null;
  entries: api.BrowseEntry[];
  folders: api.BrowseListing["folders"];
  byPath: Record<string, api.BrowseEntry>;
  sort: BrowseSort;
  /** File names in custom order (may miss new files; those go last by name). */
  custom: string[];
  /** Paths in display order. */
  list: string[];
  thumbs: Record<string, Rendered>;
  displays: Record<string, Rendered>;
  errors: Record<string, string>;
  rotate: Record<string, Rotation>;
  selected: Set<string>;
  anchor: string | null;
  current: string | null;
  view: BrowseView;
  loading: boolean;
  monitors: api.MonitorInfo[];
  /** Long edge of "display" renditions: the largest monitor (physical px), 1600..3840. */
  displayEdge: number;
  present: Present | null;

  open: (dir: string, focus?: string) => Promise<void>;
  setSort: (sort: BrowseSort) => void;
  setView: (view: BrowseView) => void;
  select: (path: string, mode: "single" | "toggle" | "range") => void;
  selectAll: () => void;
  setCurrent: (path: string | null) => void;
  step: (d: number) => void;
  rotateBy: (paths: string[], dir: 1 | -1) => void;
  move: (paths: string[], index: number) => void;
  loadMonitors: () => Promise<api.MonitorInfo[]>;
  play: () => Promise<void>;
  presentGo: (index: number) => void;
  toggleBlank: () => void;
  endPresent: () => void;
}

const nameSort = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function computeList(entries: api.BrowseEntry[], sort: BrowseSort, custom: string[]): string[] {
  const byName = [...entries].sort((a, b) => nameSort.compare(a.name, b.name));
  if (sort === "date") return byName.sort((a, b) => a.mtime - b.mtime).map((e) => e.path);
  if (sort === "custom") {
    const rank = new Map(custom.map((n, i) => [n, i]));
    const inOrder = byName.filter((e) => rank.has(e.name)).sort((a, b) => rank.get(a.name)! - rank.get(b.name)!);
    return [...inOrder, ...byName.filter((e) => !rank.has(e.name))].map((e) => e.path);
  }
  return byName.map((e) => e.path);
}

const turn = (r: Rotation | undefined, dir: 1 | -1) => (((((r ?? 0) + dir * 90) % 360) + 360) % 360) as Rotation;

const notify = (msg: string) => useStore.getState().notify(msg);
const settings = () => useStore.getState().settings;

export const useBrowse = create<BrowseState>((set, get) => {
  let saveTimer: number | undefined;
  const saveFolderState = () => {
    const { folder } = get();
    if (!folder) return;
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const s = get();
      if (s.folder !== folder) return;
      const rotate: Record<string, Rotation> = {};
      for (const [p, r] of Object.entries(s.rotate)) if (r) rotate[baseName(p)] = r;
      const data: FolderState = { version: 1, sort: s.sort, order: s.custom, rotate };
      api.browseStateSave(folder, data).catch(console.error);
    }, 400);
  };

  return {
    folder: null,
    entries: [],
    folders: [],
    byPath: {},
    sort: "name",
    custom: [],
    list: [],
    thumbs: {},
    displays: {},
    errors: {},
    rotate: {},
    selected: new Set(),
    anchor: null,
    current: null,
    view: "grid",
    loading: false,
    monitors: [],
    displayEdge: 2560,
    present: null,

    open: async (dir, focus) => {
      if (get().present) get().endPresent();
      set({ loading: true });
      try {
        const [listing, saved] = await Promise.all([api.browseScan(dir), api.browseStateLoad(dir).catch(() => null)]);
        const st = (saved ?? null) as Partial<FolderState> | null;
        const sort: BrowseSort = st?.sort === "date" || st?.sort === "custom" ? st.sort : "name";
        const custom = Array.isArray(st?.order) ? st.order.filter((x) => typeof x === "string") : [];
        const byPath: Record<string, api.BrowseEntry> = {};
        const byName = new Map<string, string>();
        for (const e of listing.entries) {
          byPath[e.path] = e;
          byName.set(e.name, e.path);
        }
        const rotate: Record<string, Rotation> = {};
        for (const [n, r] of Object.entries(st?.rotate ?? {})) {
          const p = byName.get(n);
          if (p && [90, 180, 270].includes(r)) rotate[p] = r;
        }
        const list = computeList(listing.entries, sort, custom);
        const current = focus && byPath[focus] ? focus : (list[0] ?? null);
        set({
          folder: dir,
          entries: listing.entries,
          folders: [...listing.folders].sort((a, b) => nameSort.compare(a.name, b.name)),
          byPath,
          sort,
          custom,
          list,
          rotate,
          thumbs: {},
          displays: {},
          errors: {},
          selected: current ? new Set([current]) : new Set(),
          anchor: current,
          current,
          view: focus ? "detail" : get().view,
        });
        const recent = [dir, ...settings().browseRecent.filter((d) => d !== dir)].slice(0, RECENT);
        useStore.getState().update({ browseFolder: dir, browseRecent: recent });
        wantThumbs([]);
        if (!listing.entries.length) notify("No images in this folder.");
      } catch (e) {
        notify(String(e));
      } finally {
        set({ loading: false });
      }
    },

    setSort: (sort) => {
      set((s) => ({ sort, list: computeList(s.entries, sort, sort === "custom" && !s.custom.length ? s.list.map(baseName) : s.custom) }));
      if (sort === "custom" && !get().custom.length) set((s) => ({ custom: s.list.map(baseName) }));
      saveFolderState();
    },

    setView: (view) => set({ view }),

    select: (path, mode) =>
      set((s) => {
        if (mode === "single") return { selected: new Set([path]), anchor: path, current: path };
        const selected = new Set(s.selected);
        if (mode === "toggle") {
          if (selected.has(path)) selected.delete(path);
          else selected.add(path);
          return { selected, anchor: path, current: path };
        }
        const a = s.anchor ? s.list.indexOf(s.anchor) : 0;
        const b = s.list.indexOf(path);
        for (const p of s.list.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(p);
        return { selected, current: path };
      }),

    selectAll: () => set((s) => ({ selected: new Set(s.list) })),
    setCurrent: (path) => set({ current: path, selected: path ? new Set([path]) : new Set(), anchor: path }),

    step: (d) => {
      const s = get();
      if (!s.list.length) return;
      const i = s.current ? s.list.indexOf(s.current) : -1;
      const next = s.list[Math.max(0, Math.min(s.list.length - 1, i + d))];
      if (next) s.setCurrent(next);
    },

    rotateBy: (paths, dir) => {
      if (!paths.length) return;
      set((s) => {
        const rotate = { ...s.rotate };
        for (const p of paths) rotate[p] = turn(rotate[p], dir);
        return { rotate };
      });
      saveFolderState();
    },

    move: (paths, index) => {
      const s = get();
      const moving = new Set(paths);
      const rest = s.list.filter((p) => !moving.has(p));
      const before = s.list.slice(0, index).filter((p) => !moving.has(p)).length;
      const moved = s.list.filter((p) => moving.has(p));
      const list = [...rest.slice(0, before), ...moved, ...rest.slice(before)];
      set({ list, sort: "custom", custom: list.map(baseName) });
      saveFolderState();
    },

    loadMonitors: async () => {
      try {
        const monitors = await api.monitors();
        const longest = Math.max(0, ...monitors.map((m) => Math.max(m.width, m.height)));
        set({ monitors, displayEdge: Math.min(3840, Math.max(1600, longest || 2560)) });
        return monitors;
      } catch {
        return get().monitors;
      }
    },

    play: async () => {
      const s = get();
      if (!s.list.length) return;
      let list = s.list;
      let index = 0;
      if (s.selected.size > 1) list = s.list.filter((p) => s.selected.has(p));
      else index = Math.max(0, s.list.indexOf(s.current ?? s.list[0]));
      const mons = await get().loadMonitors();
      const want = settings().presentMonitor;
      const monitor = mons.find((m) => m.name === want) ?? mons.find((m) => !m.primary) ?? mons[0] ?? null;
      set({ present: { list, index, startedAt: Date.now(), blank: false, monitor } });
      wantDisplays();
      try {
        await api.presentOpen(monitor?.name ?? null);
      } catch (e) {
        set({ present: null });
        notify(`Could not start the presentation: ${e}`);
        return;
      }
      if (mons.length < 2) notify("Only one display: the presentation covers this window. Esc ends it.");
    },

    presentGo: (index) =>
      set((s) => (s.present ? { present: { ...s.present, index: Math.max(0, Math.min(s.present.list.length - 1, index)), blank: false } } : {})),

    toggleBlank: () => set((s) => (s.present ? { present: { ...s.present, blank: !s.present.blank } } : {})),

    endPresent: () => {
      const p = get().present;
      if (!p) return;
      api.presentClose().catch(() => {});
      const at = p.list[p.index];
      set({ present: null });
      if (at) get().setCurrent(at);
    },
  };
});

/** Number of grid columns, set by the grid (for ↑/↓). */
export const gridLayout = { cols: 1 };

// ---------- renditions ----------

let started = false;
let lastThumbKey = "";

/** Ask for thumbnails: `visible` first, then every other one in the folder that has none yet. */
export function wantThumbs(visible: string[]) {
  const s = useBrowse.getState();
  const missing = (p: string) => !s.thumbs[p] && !s.errors[p];
  const first = visible.filter(missing);
  const seen = new Set(first);
  const rest = s.list.filter((p) => missing(p) && !seen.has(p));
  const paths = [...first, ...rest];
  const key = `${s.folder}|${first.join("|")}|${rest.length}`;
  if (key === lastThumbKey) return;
  lastThumbKey = key;
  api.browseRequest("thumb", paths, THUMB_EDGE, settings().srgb).catch(() => {});
}

let lastDisplayKey = "";
/** Screen-size images for what is (about to be) on screen: detail view or presentation. */
export function wantDisplays() {
  const s = useBrowse.getState();
  let paths: string[] = [];
  if (s.present) {
    const { list, index } = s.present;
    paths = [index, index + 1, index + 2, index - 1].map((i) => list[i]);
  } else if (s.view === "detail" && s.current) {
    const i = s.list.indexOf(s.current);
    paths = [i, i + 1, i - 1, i + 2].map((k) => s.list[k]);
  }
  paths = paths.filter((p): p is string => !!p && !s.displays[p] && !s.errors[p]);
  const key = `${s.displayEdge}|${paths.join("|")}`;
  if (key === lastDisplayKey) return;
  lastDisplayKey = key;
  api.browseRequest("display", paths, s.displayEdge, settings().srgb).catch(() => {});
}

/** Call once at startup: subscribes to rendition events and keeps display requests in sync. */
export function initBrowse() {
  if (started) return;
  started = true;
  const pending: api.RenderEvent[] = [];
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const batch = pending.splice(0);
    useBrowse.setState((s) => {
      const thumbs = { ...s.thumbs };
      const displays = { ...s.displays };
      const errors = { ...s.errors };
      for (const e of batch) {
        if (!s.byPath[e.path]) continue; // from a previous folder
        if (e.src) (e.lane === "thumb" ? thumbs : displays)[e.path] = { src: e.src, w: e.width, h: e.height };
        else if (e.error) errors[e.path] = e.error;
      }
      return { thumbs, displays, errors };
    });
  };
  api
    .browseSubscribe((e) => {
      pending.push(e);
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(flush);
      }
    })
    .catch(console.error);
  useBrowse.getState().loadMonitors();
  useBrowse.subscribe((s, prev) => {
    if (s.present !== prev.present || s.view !== prev.view || s.current !== prev.current || s.list !== prev.list || s.displays !== prev.displays) wantDisplays();
    if (s.folder !== prev.folder) lastThumbKey = "";
  });
}

/** Open the folder of a dropped file (and show it) or a dropped folder. */
export async function openDropped(path: string) {
  try {
    await api.browseScan(path);
    await useBrowse.getState().open(path);
  } catch {
    await useBrowse.getState().open(dirOf(path), path);
  }
}

/** Rendition to show for a path: the screen-size one if ready, else the thumbnail. */
export function bestSrc(s: Pick<BrowseState, "displays" | "thumbs">, path: string | undefined): Rendered | undefined {
  if (!path) return undefined;
  return s.displays[path] ?? s.thumbs[path];
}
