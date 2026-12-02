import { create } from "zustand";
import * as api from "./api";
import { normalizeBorder } from "./border";
import { defaultCrop, presetById, presetRatio, transferCrop, viewItem } from "./crop";
import {
  type Border,
  BUILTIN_PRESETS,
  CAROUSEL_LIMIT,
  DEFAULT_SETTINGS,
  KIND_LABELS,
  type ImageItem,
  type PostSet,
  type Preset,
  type ProjectFile,
  type Rect,
  type SetKind,
  type Settings,
  type Slide,
  type View,
} from "./types";

export interface ExportState {
  running: boolean;
  done: number;
  total: number;
  errors: { path: string; error: string }[];
  summary?: api.ExportSummary;
  /** Captions of the exported sets (for "Send to phone"). */
  caption?: string;
}

interface State {
  settings: Settings;
  settingsLoaded: boolean;
  library: ImageItem[];
  /** Library paths selected for "add to set". */
  picked: Set<string>;
  sets: PostSet[];
  currentSetId: string;
  currentSlide: number;
  view: View;
  projectPath: string | null;
  dirty: boolean;
  loading: boolean;
  settingsOpen: boolean;
  toast: string | null;
  exp: ExportState;
  /** Undo / redo history of the sets (not the library or settings). */
  past: Snapshot[];
  future: Snapshot[];

  init: () => Promise<void>;
  update: (patch: Partial<Settings>) => void;
  notify: (msg: string) => void;
  setView: (v: View) => void;
  setSettingsOpen: (open: boolean) => void;

  importPaths: (paths: string[]) => Promise<string[]>;
  removeFromLibrary: (paths: string[]) => void;
  pick: (path: string, mode: "single" | "toggle" | "range") => void;
  clearPicked: () => void;

  newSet: (kind: SetKind, paths?: string[]) => void;
  selectSet: (id: string) => void;
  renameSet: (id: string, name: string) => void;
  deleteSet: (id: string) => void;
  duplicateSet: (id: string) => void;
  moveSet: (from: number, to: number) => void;
  setSetPreset: (id: string, presetId: string) => void;
  setBorder: (id: string, patch: Partial<PostSet["border"]>) => void;
  /** Film info, caption, … (one undo step per field while typing). */
  patchSet: (id: string, patch: Partial<Pick<PostSet, "film" | "caption">>) => void;
  setPanoCount: (id: string, n: number) => void;

  addSlides: (setId: string, paths: string[], index?: number) => void;
  removeSlide: (setId: string, index: number) => void;
  moveSlide: (setId: string, from: number, to: number) => void;
  selectSlide: (i: number) => void;
  stepSlide: (d: number) => void;
  patchSlide: (setId: string, slideId: string, patch: Partial<Slide>) => void;
  setCrop: (setId: string, slideId: string, r: Rect | null) => void;

  newProject: () => void;
  openProject: (path: string) => Promise<void>;
  saveProject: (path: string) => Promise<void>;

  setExp: (patch: Partial<ExportState>) => void;
  undo: () => void;
  redo: () => void;
  saveBorderStyle: (name: string, border: Border) => void;
}

interface Snapshot {
  sets: PostSet[];
  currentSetId: string;
  currentSlide: number;
}

const HISTORY = 100;
/** Repeated edits with the same key within this window (crop drags, sliders, typing) become one undo step. */
const COALESCE_MS = 800;

const uid = () => Math.random().toString(36).slice(2, 10);
const nameSort = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const allPresets = (s: Settings): Preset[] => [...BUILTIN_PRESETS, ...s.customPresets];

function makeSet(kind: SetKind, existing: PostSet[], settings: Settings): PostSet {
  const n = existing.filter((s) => s.kind === kind).length + 1;
  return {
    id: uid(),
    kind,
    name: `${KIND_LABELS[kind]} ${n}`,
    presetId: settings.defaultPresetId,
    slides: [],
    border: normalizeBorder(settings.border),
    panoCount: 3,
  };
}

/** Ratio a slide is framed at (panoramas frame the whole strip). */
export function frameRatio(set: PostSet, slide: Slide | undefined, presets: Preset[]) {
  const p = presetById(presets, set.kind === "singles" ? (slide?.presetId ?? set.presetId) : set.presetId);
  return set.kind === "panorama" ? presetRatio(p) * set.panoCount : presetRatio(p);
}

export const presetOfSlide = (set: PostSet, slide: Slide | undefined, presets: Preset[]) =>
  presetById(presets, set.kind === "singles" ? (slide?.presetId ?? set.presetId) : set.presetId);

const limitFor = (set: PostSet) => (set.kind === "carousel" ? CAROUSEL_LIMIT : set.kind === "panorama" ? 1 : Infinity);

function validSettings(saved: Partial<Settings> | null): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
  s.customPresets = (s.customPresets ?? []).filter((p) => p && p.width > 0 && p.height > 0);
  s.border = normalizeBorder(s.border);
  s.borderStyles = (s.borderStyles ?? []).filter((x) => x?.id && x.name).map((x) => ({ ...x, border: normalizeBorder(x.border) }));
  if (!allPresets(s).some((p) => p.id === s.defaultPresetId)) s.defaultPresetId = DEFAULT_SETTINGS.defaultPresetId;
  s.quality = Math.min(100, Math.max(40, Number(s.quality) || 90));
  delete (s as Partial<Settings> & { dpi?: number }).dpi; // removed setting
  return s;
}

const first = makeSet("carousel", [], DEFAULT_SETTINGS);

export const useStore = create<State>((set, get) => {
  let lastKey = "";
  let lastAt = 0;
  const snap = (st: State): Snapshot => ({ sets: st.sets, currentSetId: st.currentSetId, currentSlide: st.currentSlide });
  /** Save an undo step before changing the sets. Edits sharing `key` in quick succession are merged. */
  const record = (key = "") => {
    const now = Date.now();
    const merge = key !== "" && key === lastKey && now - lastAt < COALESCE_MS;
    lastKey = key;
    lastAt = now;
    if (merge) return;
    const st = get();
    set({ past: [...st.past.slice(-(HISTORY - 1)), snap(st)], future: [] });
  };
  const restore = (s: Snapshot) => ({
    sets: s.sets,
    currentSetId: s.sets.some((x) => x.id === s.currentSetId) ? s.currentSetId : s.sets[0].id,
    currentSlide: s.currentSlide,
    dirty: true,
  });

  /** Replace one set; records undo and marks the project dirty. */
  const editSet = (id: string, fn: (s: PostSet) => PostSet, key?: string) => {
    record(key);
    set((st) => ({ sets: st.sets.map((s) => (s.id === id ? fn(s) : s)), dirty: true }));
  };

  const itemOf = (path: string) => get().library.find((i) => i.path === path);

  /** Stream previews in; batch state updates per animation frame. */
  const loadPreviews = (paths: string[]) => {
    if (!paths.length) return Promise.resolve();
    const pending = new Map<string, api.PreviewEvent>();
    let scheduled = false;
    const flush = () => {
      scheduled = false;
      const batch = new Map(pending);
      pending.clear();
      set((s) => ({
        library: s.library.map((img) => {
          const ev = batch.get(img.path);
          return ev ? { ...img, thumb: ev.thumb ?? undefined, preview: ev.preview ?? undefined, error: ev.error ?? undefined } : img;
        }),
      }));
    };
    return api.generatePreviews(paths, get().settings.srgb, (ev) => {
      pending.set(ev.path, ev);
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(flush);
      }
    });
  };

  return {
    settings: DEFAULT_SETTINGS,
    settingsLoaded: false,
    library: [],
    picked: new Set(),
    sets: [first],
    currentSetId: first.id,
    currentSlide: 0,
    view: "edit",
    projectPath: null,
    dirty: false,
    loading: false,
    settingsOpen: false,
    toast: null,
    exp: { running: false, done: 0, total: 0, errors: [] },
    past: [],
    future: [],

    init: async () => {
      try {
        const settings = validSettings(await api.loadSettings());
        set((s) => ({ settings, settingsLoaded: true, sets: s.sets.map((x) => (x.slides.length ? x : { ...x, presetId: settings.defaultPresetId, border: { ...settings.border } })) }));
      } catch (e) {
        console.error("settings load failed", e);
        set({ settingsLoaded: true });
      }
    },

    update: (patch) => {
      const before = get().settings.srgb;
      set((s) => ({ settings: { ...s.settings, ...patch } }));
      // Previews are color-converted too, so rebuild them when the sRGB option flips.
      if (patch.srgb !== undefined && patch.srgb !== before) loadPreviews(get().library.map((i) => i.path));
    },

    notify: (msg) => {
      set({ toast: msg });
      window.setTimeout(() => get().toast === msg && set({ toast: null }), 3200);
    },

    setView: (view) => set({ view }),
    setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

    importPaths: async (paths) => {
      if (!paths.length) return [];
      set({ loading: true });
      try {
        const found = await api.scanPaths(paths, get().settings.recursive);
        const known = new Set(get().library.map((i) => i.path));
        const fresh = found.filter((f) => !known.has(f.path));
        if (fresh.length) set((s) => ({ library: [...s.library, ...fresh].sort((a, b) => nameSort.compare(a.name, b.name)) }));
        if (!found.length) get().notify("No supported images found (JPG, PNG, WebP, TIFF).");
        loadPreviews(fresh.map((f) => f.path));
        return found.map((f) => f.path);
      } catch (e) {
        get().notify(String(e));
        return [];
      } finally {
        set({ loading: false });
      }
    },

    removeFromLibrary: (paths) => {
      const gone = new Set(paths);
      record();
      set((s) => ({
        library: s.library.filter((i) => !gone.has(i.path)),
        picked: new Set([...s.picked].filter((p) => !gone.has(p))),
        sets: s.sets.map((x) => (x.slides.some((sl) => gone.has(sl.path)) ? { ...x, slides: x.slides.filter((sl) => !gone.has(sl.path)) } : x)),
        dirty: true,
      }));
      get().selectSlide(get().currentSlide);
    },

    pick: (path, mode) =>
      set((s) => {
        if (mode === "single") return { picked: new Set([path]) };
        const picked = new Set(s.picked);
        if (mode === "toggle") {
          if (picked.has(path)) picked.delete(path);
          else picked.add(path);
          return { picked };
        }
        // Range from the last picked item.
        const order = s.library.map((i) => i.path);
        const last = [...s.picked].pop();
        const a = last ? order.indexOf(last) : 0;
        const b = order.indexOf(path);
        for (const p of order.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(p);
        return { picked };
      }),
    clearPicked: () => set({ picked: new Set() }),

    newSet: (kind, paths = []) => {
      const s = makeSet(kind, get().sets, get().settings);
      record();
      set((st) => ({ sets: [...st.sets, s], currentSetId: s.id, currentSlide: 0, dirty: true, view: "edit" }));
      if (paths.length) get().addSlides(s.id, paths);
    },

    selectSet: (id) => set({ currentSetId: id, currentSlide: 0 }),
    renameSet: (id, name) => editSet(id, (s) => ({ ...s, name }), `rename:${id}`),

    deleteSet: (id) => {
      record();
      set((st) => {
        let sets = st.sets.filter((s) => s.id !== id);
        if (!sets.length) sets = [makeSet("carousel", [], st.settings)];
        const idx = st.sets.findIndex((s) => s.id === id);
        const currentSetId = st.currentSetId === id ? sets[Math.max(0, Math.min(idx, sets.length) - 1)]?.id ?? sets[0].id : st.currentSetId;
        return { sets, currentSetId, currentSlide: 0, dirty: true };
      });
    },

    duplicateSet: (id) => {
      record();
      set((st) => {
        const i = st.sets.findIndex((s) => s.id === id);
        if (i < 0) return {};
        const src = st.sets[i];
        const copy: PostSet = { ...src, id: uid(), name: `${src.name} copy`, slides: src.slides.map((sl) => ({ ...sl, id: uid() })) };
        const sets = [...st.sets.slice(0, i + 1), copy, ...st.sets.slice(i + 1)];
        return { sets, currentSetId: copy.id, currentSlide: 0, dirty: true };
      });
    },

    moveSet: (from, to) => {
      record();
      set((st) => {
        const sets = [...st.sets];
        const [m] = sets.splice(from, 1);
        if (!m) return {};
        sets.splice(Math.max(0, Math.min(to, sets.length)), 0, m);
        return { sets, dirty: true };
      });
    },

    setSetPreset: (id, presetId) => {
      const presets = allPresets(get().settings);
      editSet(id, (s) => {
        const before = { ...s, presetId };
        // Singles: changing the set's size applies it to every post.
        const slides = s.slides.map((sl) => {
          const item = itemOf(sl.path);
          const next = s.kind === "singles" ? { ...sl, presetId: undefined } : sl;
          if (!sl.crop || !item) return next;
          return { ...next, crop: transferCrop(sl.crop, viewItem(item, sl), frameRatio(s, sl, presets), frameRatio(before, next, presets)) };
        });
        return { ...s, presetId, slides };
      });
    },

    patchSet: (id, patch) => editSet(id, (s) => ({ ...s, ...patch }), `set:${id}:${Object.keys(patch).join(",")}`),
    setBorder: (id, patch) => editSet(id, (s) => ({ ...s, border: { ...s.border, ...patch } }), `border:${id}`),

    setPanoCount: (id, n) => {
      const presets = allPresets(get().settings);
      editSet(id, (s) => {
        const next = { ...s, panoCount: Math.min(CAROUSEL_LIMIT, Math.max(2, Math.round(n))) };
        const slides = s.slides.map((sl) => {
          const item = itemOf(sl.path);
          return sl.crop && item ? { ...sl, crop: transferCrop(sl.crop, viewItem(item, sl), frameRatio(s, sl, presets), frameRatio(next, sl, presets)) } : sl;
        });
        return { ...next, slides };
      });
    },

    addSlides: (setId, paths, index) => {
      const s = get().sets.find((x) => x.id === setId);
      if (!s || !paths.length) return;
      const limit = limitFor(s);
      // A panorama holds exactly one image: adding replaces it.
      if (s.kind === "panorama") {
        editSet(setId, (x) => ({ ...x, slides: [{ id: uid(), path: paths[0] }] }));
        set({ currentSetId: setId, currentSlide: 0 });
        if (paths.length > 1) get().notify("A panorama uses one wide image — used the first one.");
        return;
      }
      const room = Math.max(0, limit - s.slides.length);
      const take = paths.slice(0, room);
      if (take.length < paths.length) get().notify(`Carousels hold up to ${CAROUSEL_LIMIT} slides — ${paths.length - take.length} not added.`);
      if (!take.length) return;
      const at = index === undefined ? s.slides.length : Math.max(0, Math.min(index, s.slides.length));
      const fit = get().settings.fitByDefault || undefined;
      const fresh: Slide[] = take.map((path) => ({ id: uid(), path, fit }));
      editSet(setId, (x) => ({ ...x, slides: [...x.slides.slice(0, at), ...fresh, ...x.slides.slice(at)] }));
      set({ currentSetId: setId, currentSlide: at });
    },

    removeSlide: (setId, index) => {
      editSet(setId, (s) => ({ ...s, slides: s.slides.filter((_, i) => i !== index) }));
      get().selectSlide(get().currentSlide);
    },

    moveSlide: (setId, from, to) =>
      editSet(setId, (s) => {
        const slides = [...s.slides];
        const [m] = slides.splice(from, 1);
        if (!m) return s;
        slides.splice(Math.max(0, Math.min(to, slides.length)), 0, m);
        set({ currentSlide: slides.indexOf(m) });
        return { ...s, slides };
      }),

    selectSlide: (i) =>
      set((st) => {
        const s = st.sets.find((x) => x.id === st.currentSetId);
        // A panorama has one source image but steps through its tiles in the phone preview.
        const n = s?.kind === "panorama" ? s.panoCount : (s?.slides.length ?? 1);
        return { currentSlide: Math.max(0, Math.min(i, n - 1)) };
      }),
    stepSlide: (d) => get().selectSlide(get().currentSlide + d),

    patchSlide: (setId, slideId, patch) =>
      editSet(setId, (s) => ({ ...s, slides: s.slides.map((sl) => (sl.id === slideId ? { ...sl, ...patch } : sl)) }), `slide:${slideId}:${Object.keys(patch).join(",")}`),
    setCrop: (setId, slideId, r) => get().patchSlide(setId, slideId, { crop: r ?? undefined }),

    newProject: () => {
      const s = makeSet("carousel", [], get().settings);
      set({ library: [], picked: new Set(), sets: [s], currentSetId: s.id, currentSlide: 0, projectPath: null, dirty: false, view: "edit", past: [], future: [] });
    },

    openProject: async (path) => {
      const raw = (await api.loadProject(path)) as Partial<ProjectFile> | null;
      if (!raw || raw.app !== "spillover" || !Array.isArray(raw.sets)) throw new Error("Not a Spillover project file.");
      const fallback = get().settings;
      const sets: PostSet[] = raw.sets.map((s) => ({
        ...makeSet(s.kind ?? "carousel", [], fallback),
        ...s,
        border: normalizeBorder(s.border, fallback.border),
        slides: (s.slides ?? []).map((sl) => ({ ...sl, id: sl.id || uid() })),
      }));
      if (!sets.length) sets.push(makeSet("carousel", [], fallback));
      const paths = [...new Set([...(raw.library ?? []), ...sets.flatMap((s) => s.slides.map((sl) => sl.path))])];
      set({ library: [], picked: new Set(), sets, currentSetId: sets.find((s) => s.id === raw.currentSetId)?.id ?? sets[0].id, currentSlide: 0, projectPath: path, view: "edit", past: [], future: [] });
      const found = new Set(await get().importPaths(paths));
      const missing = paths.filter((p) => !found.has(p));
      if (missing.length) {
        set((st) => ({ sets: st.sets.map((s) => ({ ...s, slides: s.slides.filter((sl) => found.has(sl.path)) })) }));
        get().notify(`${missing.length} image${missing.length > 1 ? "s" : ""} could not be found and were left out.`);
      }
      set({ dirty: missing.length > 0 });
    },

    saveProject: async (path) => {
      const { library, sets, currentSetId } = get();
      const data: ProjectFile = { app: "spillover", version: 1, library: library.map((i) => i.path), sets, currentSetId };
      await api.saveProject(path, data);
      set({ projectPath: path, dirty: false });
    },

    setExp: (patch) => set((s) => ({ exp: { ...s.exp, ...patch } })),

    undo: () => {
      const st = get();
      const prev = st.past[st.past.length - 1];
      if (!prev) return;
      lastKey = "";
      set({ past: st.past.slice(0, -1), future: [snap(st), ...st.future].slice(0, HISTORY), ...restore(prev) });
    },

    redo: () => {
      const st = get();
      const next = st.future[0];
      if (!next) return;
      lastKey = "";
      set({ future: st.future.slice(1), past: [...st.past, snap(st)].slice(-HISTORY), ...restore(next) });
    },

    saveBorderStyle: (name, border) => {
      const st = get().settings;
      get().update({ borderStyles: [...st.borderStyles, { id: uid(), name: name.trim() || `Style ${st.borderStyles.length + 1}`, border: { ...border } }] });
    },
  };
});

// Persist settings (debounced) once they've been loaded.
let saveTimer: number | undefined;
useStore.subscribe((s, prev) => {
  if (!s.settingsLoaded || s.settings === prev.settings) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => api.saveSettings(useStore.getState().settings).catch(console.error), 300);
});

/** Current set and slide. */
export function useCurrent() {
  const sets = useStore((s) => s.sets);
  const id = useStore((s) => s.currentSetId);
  const idx = useStore((s) => s.currentSlide);
  const set = sets.find((s) => s.id === id) ?? sets[0];
  return { set, slide: set?.kind === "panorama" ? set.slides[0] : set?.slides[idx], index: idx };
}

export function useLibraryMap() {
  const library = useStore((s) => s.library);
  return new Map(library.map((i) => [i.path, i]));
}

/** `item` is the library entry; the slide's rotate/flip/straighten is applied here. */
export const cropOrDefault = (slide: Slide, item: ImageItem, ratio: number) => {
  const v = viewItem(item, slide);
  return slide.crop ?? defaultCrop(v.width, v.height, ratio);
};

/** Scan tools: quarter turn (dir ±1, clockwise positive) resets the crop; a flip mirrors it. */
export function turnSlide(setId: string, slide: Slide, dir: 1 | -1) {
  const rotate = ((((slide.rotate ?? 0) + dir * 90) % 360) + 360) % 360;
  useStore.getState().patchSlide(setId, slide.id, { rotate: rotate as Slide["rotate"], crop: undefined });
}
export function flipSlide(setId: string, slide: Slide) {
  const c = slide.crop;
  useStore.getState().patchSlide(setId, slide.id, { flipH: !slide.flipH, crop: c ? { ...c, x: 1 - c.x - c.w } : undefined });
}
