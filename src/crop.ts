import type { Border, ImageItem, Preset, Rect } from "./types";

export type Orientation = "portrait" | "landscape" | "square";

/** Images within 2% of 1:1 count as square. */
export function orientationOf(item: { width: number; height: number }): Orientation {
  const r = item.width / item.height;
  if (Math.abs(r - 1) <= 0.02) return "square";
  return r > 1 ? "landscape" : "portrait";
}

export const presetRatio = (p: { width: number; height: number }) => Math.max(1, p.width) / Math.max(1, p.height);

/** "4:5", "1.91:1", … */
export function ratioLabel(p: { width: number; height: number }) {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(p.width, p.height);
  const [a, b] = [p.width / d, p.height / d];
  if (a <= 32 && b <= 32) return `${a}:${b}`;
  const r = p.width / p.height;
  return r >= 1 ? `${r.toFixed(2).replace(/0$/, "")}:1` : `1:${(1 / r).toFixed(2).replace(/0$/, "")}`;
}

/** Largest centered rect with pixel aspect `ratio` (mirrors Rust `default_crop`). */
export function defaultCrop(iw: number, ih: number, ratio: number): Rect {
  const imgRatio = iw / ih;
  if (imgRatio > ratio) {
    const w = ratio / imgRatio;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = imgRatio / ratio;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

/** Normalized height for a normalized width at a given pixel ratio. */
export const heightFor = (w: number, iw: number, ih: number, ratio: number) => (w * iw) / (ih * ratio);

export function clampPosition(r: Rect): Rect {
  return { ...r, x: Math.min(Math.max(r.x, 0), 1 - r.w), y: Math.min(Math.max(r.y, 0), 1 - r.h) };
}

/** Scale a rect around its center, keeping the ratio and staying inside the image. */
export function scaleRect(r: Rect, factor: number, iw: number, ih: number, ratio: number): Rect {
  const max = defaultCrop(iw, ih, ratio).w;
  const w = Math.min(Math.max(r.w * factor, max * 0.05), max);
  const h = heightFor(w, iw, ih, ratio);
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return clampPosition({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/** Keep the relative framing (center + zoom) of a crop when the target ratio changes. */
export function transferCrop(src: Rect, item: { width: number; height: number }, srcRatio: number, dstRatio: number): Rect {
  const zoom = src.w / defaultCrop(item.width, item.height, srcRatio).w;
  const base = defaultCrop(item.width, item.height, dstRatio);
  const w = Math.min(base.w, base.w * zoom);
  const h = heightFor(w, item.width, item.height, dstRatio);
  return clampPosition({ x: src.x + src.w / 2 - w / 2, y: src.y + src.h / 2 - h / 2, w, h });
}

/** Image area inside a W×H frame when fitting with a border (mirrors Rust `fit_size`), as fractions of the frame. */
export function fitBox(iw: number, ih: number, ratio: number, padding: number) {
  // Work on a frame of height 1 and width `ratio`.
  const pad = Math.min(Math.max(padding, 0), 0.45) * Math.min(ratio, 1);
  const aw = Math.max(ratio - 2 * pad, 1e-6);
  const ah = Math.max(1 - 2 * pad, 1e-6);
  const s = Math.min(aw / iw, ah / ih);
  const w = (iw * s) / ratio;
  const h = ih * s;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Sub-rect of tile `k` of `n` in a panorama crop. */
export const panoTile = (r: Rect, k: number, n: number): Rect => ({ x: r.x + (r.w / n) * k, y: r.y, w: r.w / n, h: r.h });

/** Source pixels covered by a crop; less than the output width means the image gets enlarged. */
export const cropPixels = (item: ImageItem, r: Rect) => [Math.round(r.w * item.width), Math.round(r.h * item.height)] as const;

export const borderOf = (fit: boolean | undefined, border: Border) => (fit ? border : undefined);

export const presetById = (presets: Preset[], id: string | undefined) => presets.find((p) => p.id === id) ?? presets[0];
