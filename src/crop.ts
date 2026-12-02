import type { ImageItem, Preset, Rect, Slide } from "./types";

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

/** Sub-rect of tile `k` of `n` in a panorama crop. */
export const panoTile = (r: Rect, k: number, n: number): Rect => ({ x: r.x + (r.w / n) * k, y: r.y, w: r.w / n, h: r.h });

/** Source pixels covered by a crop; less than the output width means the image gets enlarged. */
export const cropPixels = (item: ImageItem, r: Rect) => [Math.round(r.w * item.width), Math.round(r.h * item.height)] as const;

/** Scale of the inner rect left after straightening by `deg` (mirrors Rust `transform::straighten_scale`). */
export function straightenScale(w: number, h: number, deg: number) {
  const t = (Math.abs(deg) * Math.PI) / 180;
  if (t === 0) return 1;
  const [s, c] = [Math.sin(t), Math.cos(t)];
  return Math.min(w / (w * c + h * s), h / (w * s + h * c));
}

const views = new WeakMap<ImageItem, Map<string, ImageItem>>();
/**
 * The image as a slide sees it: after rotate / flip / straighten, with the transformed size
 * (unrounded, mirrors Rust `transform::transformed_size`). Same object back for the same input.
 */
export function viewItem(item: ImageItem, slide: Pick<Slide, "rotate" | "flipH" | "straighten"> | undefined): ImageItem {
  const rotate = slide?.rotate ?? 0;
  const flipH = !!slide?.flipH;
  const straighten = slide?.straighten ?? 0;
  if (!rotate && !flipH && !straighten) return item;
  const key = `${rotate}|${flipH}|${straighten}`;
  let m = views.get(item);
  if (!m) views.set(item, (m = new Map()));
  let v = m.get(key);
  if (!v) {
    const [rw, rh] = rotate % 180 === 90 ? [item.height, item.width] : [item.width, item.height];
    const k = straightenScale(rw, rh, straighten);
    v = { ...item, width: rw * k, height: rh * k, xf: { rotate, flipH, straighten, ow: item.width, oh: item.height } };
    m.set(key, v);
  }
  return v;
}

/** Normalized point on a transformed (view) image → the same point on the original (oriented) image. */
export function unviewPoint(item: ImageItem, u: number, v: number): [number, number] {
  const xf = item.xf;
  if (!xf) return [u, v];
  const inv = (deg: number, [x, y]: number[]) => {
    const t = (deg * Math.PI) / 180;
    const [s, c] = [Math.sin(t), Math.cos(t)];
    return [c * x + s * y, -s * x + c * y];
  };
  let d = inv(xf.straighten, [(u - 0.5) * item.width, (v - 0.5) * item.height]);
  if (xf.flipH) d = [-d[0], d[1]];
  d = inv(xf.rotate, d);
  return [d[0] / xf.ow + 0.5, d[1] / xf.oh + 0.5];
}

export const presetById = (presets: Preset[], id: string | undefined) => presets.find((p) => p.id === id) ?? presets[0];
