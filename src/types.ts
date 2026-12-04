import { DEFAULT_BORDER } from "./border";

export type Format = "jpg" | "png" | "webp";
export type Theme = "system" | "dark" | "light";
export type SetKind = "carousel" | "singles" | "panorama";
export type View = "edit" | "phone" | "grid";
/** Top-level side of the app: Instagram prep, or browsing + presenting a folder. */
export type AppMode = "instagram" | "browse";

/** Instagram allows up to 20 slides per carousel (it used to be 10). */
export const CAROUSEL_LIMIT = 20;
/** Instagram's profile grid shows a centered 3:4 crop of every post. */
export const GRID_RATIO = 3 / 4;

export interface Preset {
  id: string;
  name: string;
  width: number;
  height: number;
  builtin?: boolean;
}

/** Instagram feed sizes: sRGB JPEG, exactly 1080 px wide. */
export const BUILTIN_PRESETS: Preset[] = [
  { id: "ig-4x5", name: "Portrait 4:5", width: 1080, height: 1350, builtin: true },
  { id: "ig-3x4", name: "Tall 3:4", width: 1080, height: 1440, builtin: true },
  { id: "ig-1x1", name: "Square 1:1", width: 1080, height: 1080, builtin: true },
  { id: "ig-191", name: "Landscape 1.91:1", width: 1080, height: 566, builtin: true },
  { id: "ig-9x16", name: "Reel / Story 9:16", width: 1080, height: 1920, builtin: true },
];

/** Normalized (0..1) rectangle on the orientation-corrected original. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageItem {
  path: string;
  name: string;
  width: number;
  height: number;
  bytes: number;
  thumb?: string;
  preview?: string;
  error?: string;
  /** Camera data read at import (digital photos). */
  exif?: ExifInfo;
  /** Set by `viewItem` when a slide rotates/flips/straightens it: width/height are then the transformed size. */
  xf?: Xf;
}

/** Scan tools applied to a slide's image, plus the original (oriented) size. */
export interface Xf {
  rotate: Rotation;
  flipH: boolean;
  straighten: number;
  ow: number;
  oh: number;
}

export type Rotation = 0 | 90 | 180 | 270;

/** Mirrors Rust `meta::ExifInfo` (already formatted for display). */
export interface ExifInfo {
  camera?: string | null;
  lens?: string | null;
  focal?: string | null;
  fNumber?: string | null;
  shutter?: string | null;
  iso?: number | null;
  date?: string | null;
}

/** What the photo was shot on; typed in for film, prefilled from EXIF for digital. */
export interface Film {
  stock: string;
  camera: string;
  lens: string;
  notes: string;
}

/** One line of text in the border. `template` uses the tokens in `TEXT_TOKENS` (meta.ts). */
export interface BorderText {
  template: string;
  /** Font size (em) as a fraction of the frame's shorter side. */
  size: number;
  color: string;
  /** 0 = photo's left edge, 0.5 = centered, 1 = right edge. */
  align: number;
  /** Top border instead of bottom. */
  top: boolean;
}

export interface Slide {
  id: string;
  path: string;
  crop?: Rect;
  /** Fit the whole image inside the frame with a border instead of cropping. */
  fit?: boolean;
  /** Per-slide border override (merged over the set's border). */
  border?: Partial<Border>;
  /** Singles only: each post may use its own size. */
  presetId?: string;
  /** Scan tools: clockwise quarter turns, mirror, fine rotation in degrees (−10…10). Crops live on the transformed image. */
  rotate?: Rotation;
  flipH?: boolean;
  straighten?: number;
  /** Per-slide film/camera info (merged over the set's). */
  film?: Partial<Film>;
  /** Alt text for accessibility (paste into Instagram's advanced settings). */
  alt?: string;
}

export type BorderLayout = "uniform" | "gallery" | "polaroid" | "custom";

export interface Border {
  /** Hex color, e.g. "#ffffff". */
  color: string;
  /** Border width as a fraction of the frame's shorter side (uniform/gallery/polaroid). */
  padding: number;
  /** uniform: even · gallery: thicker bottom · polaroid: much thicker bottom · custom: `sides`. */
  layout: BorderLayout;
  /** Custom layout: each side as a fraction of the frame's shorter side. */
  sides: { t: number; r: number; b: number; l: number };
  /** Photo position in the free area (0 = left/top, 1 = right/bottom). */
  align: { x: number; y: number };
  /** Thin line around the photo; width as a fraction of the frame's shorter side. */
  keyline: { width: number; color: string } | null;
  /** Corner radius as a fraction of the frame's shorter side. */
  radius: number;
  /** Set level: show every photo in the set at the same size. */
  equalSize: boolean;
  /** Text in the border (film stock, camera, …). */
  text: BorderText | null;
  /** 35mm film strip around the photo (rebate, sprocket holes, edge print). */
  film: FilmFrame | null;
}

/** 35mm negative look. Templates use the tokens in `TEXT_TOKENS` (meta.ts). */
export interface FilmFrame {
  /** Edge-print name, drawn uppercase. Default "{film}". */
  label: string;
  /** Frame number. Default "{n}". */
  frame: string;
  /** Edge-print color. */
  ink: string;
  /** Film base color. */
  rebate: string;
  /** Barcode bars and the "01A ▸" mark. */
  marks: boolean;
  /** 0 = clean drawing, 1 = full scan look (soft glowing print, grain, soft gate, hole rims). */
  realism: number;
  /** Holes show scanner light instead of the border color. */
  backlit: boolean;
}

export interface BorderStyle {
  id: string;
  name: string;
  border: Border;
}

export interface PostSet {
  id: string;
  kind: SetKind;
  name: string;
  /** Carousel: one ratio for every slide. Singles: default for new posts. Panorama: tile size. */
  presetId: string;
  slides: Slide[];
  border: Border;
  /** Panorama: number of tiles. */
  panoCount: number;
  film?: Partial<Film>;
  /** Instagram caption incl. hashtags. */
  caption?: string;
}

export interface Settings {
  customPresets: Preset[];
  defaultPresetId: string;
  format: Format;
  quality: number;
  srgb: boolean;
  outDir: string;
  inDir: string;
  /** Tokens: {n} {name} {set} {w} {h} */
  pattern: string;
  subfolders: boolean;
  overwrite: boolean;
  recursive: boolean;
  theme: Theme;
  /** Default border for new sets. */
  border: Border;
  /** New slides start in "fit + border" mode. */
  fitByDefault: boolean;
  borderStyles: BorderStyle[];
  handle: string;
  /** Write the caption and alt texts to a .txt file next to the exported images. */
  writeCaption: boolean;
  mode: AppMode;
  /** Browse: last opened folder and recent folders (newest first). */
  browseFolder: string;
  browseRecent: string[];
  /** Browse grid cell size in CSS px. */
  browseThumbSize: number;
  /** Presentation background color and monitor (by name; null = first non-primary). */
  presentBg: string;
  presentMonitor: string | null;
  /** Short crossfade between presentation slides. */
  presentFade: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  customPresets: [],
  defaultPresetId: "ig-4x5",
  format: "jpg",
  quality: 90,
  srgb: true,
  outDir: "",
  inDir: "",
  pattern: "{n}_{name}",
  subfolders: true,
  overwrite: false,
  recursive: false,
  theme: "system",
  border: DEFAULT_BORDER,
  fitByDefault: true,
  borderStyles: [],
  handle: "your.handle",
  writeCaption: true,
  mode: "instagram",
  browseFolder: "",
  browseRecent: [],
  browseThumbSize: 180,
  presentBg: "#ffffff",
  presentMonitor: null,
  presentFade: true,
};

export const KIND_LABELS: Record<SetKind, string> = {
  carousel: "Carousel",
  singles: "Posts",
  panorama: "Panorama",
};

export interface ProjectFile {
  app: "spillover";
  version: 1;
  library: string[];
  sets: PostSet[];
  currentSetId?: string;
}
