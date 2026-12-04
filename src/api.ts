import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { borderSpec } from "./border";
import type { Format, ImageItem, Rect, Settings } from "./types";

export interface PreviewEvent {
  path: string;
  thumb?: string | null;
  preview?: string | null;
  error?: string | null;
}

export interface ExportProgress {
  done: number;
  total: number;
  path: string;
  outputs: string[];
  error?: string | null;
}

export interface ExportSummary {
  total: number;
  succeeded: number;
  failed: number;
  files: number;
  cancelled: boolean;
  millis: number;
  firstOutput?: string | null;
  /** Every file written, in order. */
  outputs: string[];
}

export interface ShareInfo {
  url: string;
  qrSvg: string;
  seconds: number;
}

export type Op =
  | { kind: "crop"; crop: Rect | null; width: number; height: number }
  | { kind: "fit"; width: number; height: number; border: ReturnType<typeof borderSpec> }
  | { kind: "panorama"; crop: Rect | null; count: number; width: number; height: number };

export interface ExportJob {
  path: string;
  op: Op;
  transform: { rotate: number; flipH: boolean; straighten: number };
  names: string[];
  subdir: string | null;
}

export interface ExportRequest {
  jobs: ExportJob[];
  encode: { format: Format; quality: number; srgb: boolean };
  outDir: string;
  overwrite: boolean;
}

export const fileSrc = (p?: string) => (p ? convertFileSrc(p) : undefined);

export const scanPaths = (paths: string[], recursive: boolean) =>
  invoke<Omit<ImageItem, "thumb" | "preview">[]>("scan_paths", { paths, recursive });

export function generatePreviews(paths: string[], srgb: boolean, onEvent: (e: PreviewEvent) => void) {
  const ch = new Channel<PreviewEvent>();
  ch.onmessage = onEvent;
  return invoke<void>("generate_previews", { paths, srgb, onEvent: ch });
}

export function runExport(req: ExportRequest, onProgress: (p: ExportProgress) => void) {
  const ch = new Channel<ExportProgress>();
  ch.onmessage = onProgress;
  return invoke<ExportSummary>("export", { req, onProgress: ch });
}

export const cancelExport = () => invoke<void>("cancel_export");
export const loadSettings = () => invoke<Partial<Settings> | null>("load_settings");
export const saveSettings = (settings: Settings) => invoke<void>("save_settings", { settings });
export const saveProject = (path: string, project: unknown) => invoke<void>("save_project", { path, project });
export const loadProject = (path: string) => invoke<unknown>("load_project", { path });
export const writeTextFile = (outDir: string, subdir: string | null, name: string, text: string) =>
  invoke<string>("write_text_file", { outDir, subdir, name, text });
export const shareStart = (files: string[], caption: string | null) => invoke<ShareInfo>("share_start", { files, caption });
export const shareStop = () => invoke<void>("share_stop");
export const revealPath = (path: string) => invoke<void>("reveal_path", { path });

export type Rgb = [number, number, number];
export interface Palette {
  average: Rgb;
  dark: Rgb;
  light: Rgb;
  dominant: Rgb[];
}
export const imageColors = (path: string) => invoke<Palette>("image_colors", { path });
export const pickColor = (path: string, x: number, y: number) => invoke<Rgb>("pick_color", { path, x, y });

// ---------- browse & presentation ----------

export interface BrowseEntry {
  path: string;
  name: string;
  bytes: number;
  /** Modified time, ms since the epoch. */
  mtime: number;
  raw: boolean;
}
export interface BrowseListing {
  entries: BrowseEntry[];
  folders: { name: string; path: string }[];
}
export type Lane = "thumb" | "display";
export interface RenderEvent {
  path: string;
  lane: Lane;
  src?: string | null;
  width: number;
  height: number;
  error?: string | null;
}
export interface MonitorInfo {
  name: string;
  x: number;
  y: number;
  /** Physical pixels. */
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}

export const browseScan = (dir: string) => invoke<BrowseListing>("browse_scan", { dir });
export function browseSubscribe(onEvent: (e: RenderEvent) => void) {
  const ch = new Channel<RenderEvent>();
  ch.onmessage = onEvent;
  return invoke<void>("browse_subscribe", { onEvent: ch });
}
/** Replaces the waiting list of `lane` (most wanted first). */
export const browseRequest = (lane: Lane, paths: string[], maxEdge: number, srgb: boolean) =>
  invoke<void>("browse_request", { lane, paths, maxEdge, srgb });
export const browseStateLoad = (dir: string) => invoke<unknown>("browse_state_load", { dir });
export const browseStateSave = (dir: string, state: unknown) => invoke<void>("browse_state_save", { dir, state });
export const monitors = () => invoke<MonitorInfo[]>("monitors");
export const presentOpen = (monitor: string | null) => invoke<void>("present_open", { monitor });
export const presentClose = () => invoke<void>("present_close");
