export type Format = "jpg" | "png" | "webp";
export type Theme = "system" | "dark" | "light";
export type SetKind = "carousel" | "singles" | "panorama";
export type View = "edit" | "phone" | "grid";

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
}

export interface Slide {
  id: string;
  path: string;
  crop?: Rect;
  /** Fit the whole image inside the frame with a border instead of cropping. */
  fit?: boolean;
  /** Singles only: each post may use its own size. */
  presetId?: string;
}

export interface Border {
  /** Hex color, e.g. "#ffffff". */
  color: string;
  /** Fraction of the shorter side, 0..0.3. */
  padding: number;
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
  border: Border;
  handle: string;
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
  border: { color: "#ffffff", padding: 0.04 },
  handle: "your.handle",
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
