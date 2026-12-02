import type { ExportJob, Op } from "./api";
import { presetById } from "./crop";
import { stemOf } from "./platform";
import type { ImageItem, PostSet, Preset, Settings } from "./types";

const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export function fileName(pattern: string, t: { n: number; name: string; set: string; w: number; h: number }) {
  const out = (pattern.trim() || "{n}_{name}")
    .replace(/\{n\}/g, String(t.n).padStart(2, "0"))
    .replace(/\{name\}/g, t.name)
    .replace(/\{set\}/g, t.set)
    .replace(/\{w\}/g, String(t.w))
    .replace(/\{h\}/g, String(t.h));
  return out || `${String(t.n).padStart(2, "0")}_${t.name}`;
}

/** Turn post sets into export jobs. Output names are planned here; Rust makes them unique. */
export function buildJobs(sets: PostSet[], library: Map<string, ImageItem>, presets: Preset[], settings: Settings): ExportJob[] {
  const jobs: ExportJob[] = [];
  for (const set of sets) {
    const subdir = settings.subfolders ? set.name : null;
    set.slides.forEach((slide, i) => {
      if (!library.has(slide.path)) return;
      const p = presetById(presets, set.kind === "singles" ? (slide.presetId ?? set.presetId) : set.presetId);
      const tokens = { name: stemOf(slide.path), set: set.name, w: p.width, h: p.height };
      let op: Op;
      let names: string[];
      if (set.kind === "panorama") {
        op = { kind: "panorama", crop: slide.crop ?? null, count: set.panoCount, width: p.width, height: p.height };
        names = Array.from({ length: set.panoCount }, (_, k) => fileName(settings.pattern, { ...tokens, n: k + 1 }));
      } else {
        op = slide.fit
          ? { kind: "fit", width: p.width, height: p.height, padding: set.border.padding, color: hexToRgb(set.border.color) }
          : { kind: "crop", crop: slide.crop ?? null, width: p.width, height: p.height };
        names = [fileName(settings.pattern, { ...tokens, n: i + 1 })];
      }
      jobs.push({ path: slide.path, op, names, subdir });
    });
  }
  return jobs;
}

/** Number of files a set will produce. */
export const outputCount = (set: PostSet) => (set.kind === "panorama" ? (set.slides.length ? set.panoCount : 0) : set.slides.length);

