import { presetById, viewItem } from "./crop";
import { expandTemplate, tokensFor } from "./meta";
import type { Border, BorderLayout, ImageItem, PostSet, Preset, Slide } from "./types";

export const DEFAULT_BORDER: Border = {
  color: "#ffffff",
  padding: 0.04,
  layout: "uniform",
  sides: { t: 0.04, r: 0.04, b: 0.04, l: 0.04 },
  align: { x: 0.5, y: 0.5 },
  keyline: null,
  radius: 0,
  equalSize: false,
  text: null,
};

/** Bottom border multiplier per layout (top/left/right use `padding`). */
const BOTTOM: Record<Exclude<BorderLayout, "custom">, number> = { uniform: 1, gallery: 2.5, polaroid: 4 };

export const LAYOUT_LABELS: Record<BorderLayout, string> = { uniform: "Even", gallery: "Gallery", polaroid: "Polaroid", custom: "Custom" };

/** Top, right, bottom, left as fractions of the frame's shorter side. */
export function sidesOf(b: Border): [number, number, number, number] {
  if (b.layout === "custom") return [b.sides.t, b.sides.r, b.sides.b, b.sides.l];
  const p = b.padding;
  return [p, p, p * BOTTOM[b.layout], p];
}

/** Fill in missing fields (projects and settings saved by older versions only had color + padding). */
export function normalizeBorder(b: Partial<Border> | undefined, fallback: Border = DEFAULT_BORDER): Border {
  const out: Border = { ...fallback, ...(b ?? {}) };
  out.sides = { ...fallback.sides, ...(b?.sides ?? {}) };
  out.align = { ...fallback.align, ...(b?.align ?? {}) };
  if (!b?.sides && b?.padding !== undefined) out.sides = { t: b.padding, r: b.padding, b: b.padding, l: b.padding };
  return out;
}

export interface FitSpec {
  border: Border;
  /** Equal-size cap on the image's long edge, as a fraction of the frame's shorter side. */
  longEdge?: number;
  /** Border text with tokens filled in (empty = none). */
  text?: string;
}

/** Line height of border text in em; must match Rust `border::TEXT_LINE`. */
export const TEXT_LINE = 1.32;

/**
 * Where border text goes, mirroring Rust `border::text_layout`: the band between the photo and the frame
 * edge (fractions of the frame height) and the font size in short-side units, shrunk to fit the band.
 */
export function fitText(box: { y: number; h: number }, ratio: number, t: NonNullable<Border["text"]>) {
  const short = Math.min(ratio, 1);
  const [b0, b1] = t.top ? [0, box.y] : [box.y + box.h, 1];
  const em = Math.min(Math.min(Math.max(t.size, 0), 0.2), (b1 - b0) / TEXT_LINE / short);
  return { top: b0, height: b1 - b0, em };
}

/**
 * Image box inside a frame of pixel ratio `ratio`, as fractions of the frame (x/w of width, y/h of height).
 * Mirrors Rust `border::fit_layout` (without its pixel rounding).
 */
export function fitLayout(iw: number, ih: number, ratio: number, b: Border, longEdge?: number) {
  const short = Math.min(ratio, 1);
  const [t, r, bo, l] = sidesOf(b).map((f) => Math.min(Math.max(f, 0), 0.45) * short);
  const aw = Math.max(ratio - l - r, 1e-6);
  const ah = Math.max(1 - t - bo, 1e-6);
  let s = Math.min(aw / iw, ah / ih);
  if (longEdge && longEdge > 0) s = Math.min(s, (longEdge * short) / Math.max(iw, ih));
  const fw = iw * s;
  const fh = ih * s;
  const x = l + (aw - fw) * Math.min(Math.max(b.align.x, 0), 1);
  const y = t + (ah - fh) * Math.min(Math.max(b.align.y, 0), 1);
  return { x: x / ratio, y, w: fw / ratio, h: fh };
}

/** Long edge of a fitted image, as a fraction of the frame's shorter side. */
function naturalLongEdge(item: ImageItem, ratio: number, b: Border) {
  const box = fitLayout(item.width, item.height, ratio, b);
  return Math.max(box.w * ratio, box.h) / Math.min(ratio, 1);
}

export const effectiveBorder = (set: PostSet, slide: Slide | undefined): Border => (slide?.border ? { ...set.border, ...slide.border } : set.border);

const ratioOf = (set: PostSet, slide: Slide, presets: Preset[]) => {
  const p = presetById(presets, set.kind === "singles" ? (slide.presetId ?? set.presetId) : set.presetId);
  return p.width / p.height;
};

/** Equal-size mode: the smallest natural long edge among the set's fit slides, so every photo matches it. */
export function equalLongEdge(set: PostSet, lib: Map<string, ImageItem>, presets: Preset[]): number | undefined {
  if (!set.border.equalSize) return undefined;
  let min = Infinity;
  for (const sl of set.slides) {
    const item = lib.get(sl.path);
    if (!sl.fit || !item) continue;
    min = Math.min(min, naturalLongEdge(viewItem(item, sl), ratioOf(set, sl, presets), effectiveBorder(set, sl)));
  }
  return Number.isFinite(min) ? min : undefined;
}

export function fitSpecFor(set: PostSet, slide: Slide | undefined, lib: Map<string, ImageItem>, presets: Preset[], handle = ""): FitSpec | undefined {
  if (!slide?.fit || set.kind === "panorama") return undefined;
  const border = effectiveBorder(set, slide);
  const text = border.text?.template ? expandTemplate(border.text.template, tokensFor(set, slide, lib.get(slide.path), handle)) : "";
  return { border, longEdge: equalLongEdge(set, lib, presets), text };
}

export const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export const rgbToHex = ([r, g, b]: [number, number, number]) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

/** Relative luminance-ish (0..1), used to pick a contrasting keyline. */
export const lightness = (hex: string) => {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

/** JSON for Rust `border::BorderSpec`. */
export function borderSpec(f: FitSpec) {
  const b = f.border;
  return {
    color: hexToRgb(b.color),
    sides: sidesOf(b),
    align: [b.align.x, b.align.y] as [number, number],
    keyline: b.keyline && b.keyline.width > 0 ? { width: b.keyline.width, color: hexToRgb(b.keyline.color) } : null,
    radius: b.radius,
    longEdge: f.longEdge ?? null,
    text:
      b.text && f.text
        ? { text: f.text, size: b.text.size, color: hexToRgb(b.text.color), align: b.text.align, top: b.text.top }
        : null,
  };
}
