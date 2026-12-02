import { presetById, viewItem } from "./crop";
import { edgeTextWidth } from "./edgeFont";
import { expandTemplate, tokensFor } from "./meta";
import type { Border, BorderLayout, FilmFrame, ImageItem, PostSet, Preset, Slide } from "./types";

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
  film: null,
};

export const DEFAULT_FILM_FRAME: FilmFrame = { label: "{film}", frame: "{n}", ink: "#f2a03d", rebate: "#16120f", marks: true, realism: 0.6, backlit: true };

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
  if (out.film) out.film = { ...DEFAULT_FILM_FRAME, ...out.film };
  return out;
}

export interface FitSpec {
  border: Border;
  /** Equal-size cap on the image's long edge, as a fraction of the frame's shorter side. */
  longEdge?: number;
  /** Border text with tokens filled in (empty = none). */
  text?: string;
  /** Film strip edge print with tokens filled in (label uppercased). */
  film?: { label: string; frame: string };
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

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Image box inside a frame of pixel ratio `ratio`, as fractions of the frame (x/w of width, y/h of height),
 * plus the content box (photo + film strip; equal to the photo without film).
 * Mirrors Rust `border::fit_boxes` (without its pixel rounding).
 */
export function fitLayout(iw: number, ih: number, ratio: number, b: Border, longEdge?: number): Box & { content: Box; vertical: boolean } {
  const short = Math.min(ratio, 1);
  const [t, r, bo, l] = sidesOf(b).map((f) => Math.min(Math.max(f, 0), 0.45) * short);
  const aw = Math.max(ratio - l - r, 1e-6);
  const ah = Math.max(1 - t - bo, 1e-6);
  const vertical = ih > iw;
  const [gx, gy] = b.film ? filmMargins(1, vertical) : [0, 0];
  const ps = Math.min(iw, ih);
  let s = Math.min(aw / (iw + 2 * gx * ps), ah / (ih + 2 * gy * ps));
  if (longEdge && longEdge > 0) s = Math.min(s, (longEdge * short) / Math.max(iw, ih));
  const fw = iw * s;
  const fh = ih * s;
  const [mx, my] = [gx * Math.min(fw, fh), gy * Math.min(fw, fh)];
  const [cw, ch] = [fw + 2 * mx, fh + 2 * my];
  const x = l + Math.max(aw - cw, 0) * Math.min(Math.max(b.align.x, 0), 1);
  const y = t + Math.max(ah - ch, 0) * Math.min(Math.max(b.align.y, 0), 1);
  return { x: (x + mx) / ratio, y: y + my, w: fw / ratio, h: fh, content: { x: x / ratio, y, w: cw / ratio, h: ch }, vertical };
}

// ---- Film strip: mirrors Rust `film.rs` (units of the photo's short side; 1 = 24 mm). ----
const F = {
  margin: 5.5 / 24,
  gap: 1 / 24,
  holeW: 2.8 / 24,
  holeH: 1.98 / 24,
  holeR: 0.5 / 24,
  holePitch: 4.75 / 24,
  holeV: 1.51 / 24,
  band: [3.6 / 24, 5.4 / 24] as const,
  em: 1.45 / 24,
  gateR: 0.3 / 24,
  gateSoft: 0.04 / 24,
  holeSoft: 0.02 / 24,
  rim: 0.08 / 24,
  rimSoft: 0.08 / 24,
  inkSoft: 0.012 / 24,
  glow: 0.15 / 24,
  glowAlpha: 0.35,
  barUnit: 0.4 / 24,
  bars: "1101001110100110111001011",
  space: 1.2 / 24,
  tri: 1 / 24,
};
export const FILM = F;
/** Line box of the edge font in em; must match Rust `film::EDGE_LINE`. */
export const EDGE_LINE = 1.2;
const BACKLIT = "#f4f6fa";
const LIFT = "#4e3e30";

export function mixHex(a: string, b: string, t: number) {
  const [x, y] = [hexToRgb(a), hexToRgb(b)];
  const k = Math.min(Math.max(t, 0), 1);
  return rgbToHex([0, 1, 2].map((i) => Math.round(x[i] + (y[i] - x[i]) * k)) as [number, number, number]);
}

/** Film-base color at `t` across the rebate (0 = film edge, 1 = photo edge). Mirrors `film::base_color`. */
export const filmBase = (f: FilmFrame, t: number) => mixHex(f.rebate, LIFT, 0.4 * Math.min(Math.max(f.realism, 0), 1) * t);

/** Hole fill and rim colors: the border color, lifted toward scanner light when backlit. Mirrors `film::hole_colors`. */
export function filmHoleColors(f: FilmFrame, border: string): [string, string] {
  const hole = f.backlit ? mixHex(border, BACKLIT, 0.35) : border;
  return [hole, mixHex(hole, f.rebate, 0.5 * Math.min(Math.max(f.realism, 0), 1))];
}

/** Rebate on (left/right, top/bottom) of a photo with short side `s`. Mirrors `film::margins`. */
export const filmMargins = (s: number, vertical: boolean): [number, number] => (vertical ? [F.margin * s, F.gap * s] : [F.gap * s, F.margin * s]);

export type FilmMarkKind = "hole" | "bar" | "tri" | "text";
/** A mark in strip space: `u..u+len` along the strip, `v0..v1` across it (outward from the photo). */
export interface FilmMark {
  kind: FilmMarkKind;
  text?: string;
  sideB: boolean;
  u: number;
  len: number;
  v0: number;
  v1: number;
}

const textLen = (t: string) => edgeTextWidth(t) * F.em;
const textMark = (t: string, sideB: boolean, u: number): FilmMark => ({ kind: "text", text: t, sideB, u, len: textLen(t), v0: F.band[0], v1: F.band[1] });

function barMarks(u: number): [FilmMark[], number] {
  const out: FilmMark[] = [];
  for (const m of F.bars.matchAll(/1+/g)) {
    out.push({ kind: "bar", sideB: true, u: u + m.index * F.barUnit, len: m[0].length * F.barUnit, v0: F.band[0], v1: F.band[1] });
  }
  return [out, F.bars.length * F.barUnit];
}

/** All marks for a strip of length `l`. Mirrors Rust `film::marks`. */
export function filmMarks(l: number, label: string, frame: string, withMarks: boolean): FilmMark[] {
  const out: FilmMark[] = [];
  if (l >= F.holeW) {
    const n = Math.floor((l - F.holeW) / F.holePitch) + 1;
    const u0 = (l - (n - 1) * F.holePitch - F.holeW) / 2;
    for (let i = 0; i < n; i++) {
      for (const sideB of [false, true]) out.push({ kind: "hole", sideB, u: u0 + i * F.holePitch, len: F.holeW, v0: F.holeV, v1: F.holeV + F.holeH });
    }
  }
  frame = frame.trim();
  label = label.trim();
  const start = 0.08 * l;
  const afterFrame = frame ? start + textLen(frame) + F.space : start;
  if (frame) out.push(textMark(frame, false, start));
  if (label) out.push(textMark(label, false, Math.max(0.25 * l, afterFrame)));
  if (frame) out.push(textMark(frame, true, start));
  if (withMarks) {
    const end = l - F.gap;
    let u = afterFrame;
    const [b1, n1] = barMarks(u);
    if (u + n1 <= end) {
      out.push(...b1);
      u += n1 + F.space;
    }
    if (frame) {
      const fa = `${frame}A`;
      const tw = textLen(fa);
      if (u + tw + F.space / 2 + F.tri <= end) {
        out.push(textMark(fa, true, u));
        const c = (F.band[0] + F.band[1]) / 2;
        out.push({ kind: "tri", sideB: true, u: u + tw + F.space / 2, len: F.tri, v0: c - F.tri * 0.4, v1: c + F.tri * 0.4 });
        u += tw + F.space / 2 + F.tri + F.space;
      }
    }
    const [b2, n2] = barMarks(u);
    if (u + n2 <= end) out.push(...b2);
  }
  return out;
}

/**
 * A mark's box relative to the content box (fractions of its width/height). `photo` and `content` come from
 * `fitLayout`. Mirrors Rust `film::place`.
 */
export function placeFilmMark(m: FilmMark, photo: Box, content: Box, ratio: number, vertical: boolean): Box {
  // Work in height units (frame height = 1, width = ratio).
  const [px, py, pw, ph] = [photo.x * ratio, photo.y, photo.w * ratio, photo.h];
  const [cx, cy, cw, ch] = [content.x * ratio, content.y, content.w * ratio, content.h];
  const s = Math.min(pw, ph);
  const [a, b] = [m.u * s, (m.u + m.len) * s];
  const [v0, v1] = [m.v0 * s, m.v1 * s];
  const [x0, y0, x1, y1] = !vertical
    ? m.sideB
      ? [cx + a, py + ph + v0, cx + b, py + ph + v1]
      : [cx + a, py - v1, cx + b, py - v0]
    : m.sideB
      ? [px - v1, cy + a, px - v0, cy + b]
      : [px + pw + v0, cy + a, px + pw + v1, cy + b];
  return { x: (x0 - cx) / cw, y: (y0 - cy) / ch, w: (x1 - x0) / cw, h: (y1 - y0) / ch };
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
  const tokens = tokensFor(set, slide, lib.get(slide.path), handle);
  const text = border.text?.template ? expandTemplate(border.text.template, tokens) : "";
  const film = border.film ? { label: expandTemplate(border.film.label, tokens).toUpperCase(), frame: expandTemplate(border.film.frame, tokens) } : undefined;
  return { border, longEdge: equalLongEdge(set, lib, presets), text, film };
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
    film:
      b.film && f.film
        ? { label: f.film.label, frame: f.film.frame, ink: hexToRgb(b.film.ink), rebate: hexToRgb(b.film.rebate), marks: b.film.marks, realism: b.film.realism, backlit: b.film.backlit }
        : null,
  };
}
