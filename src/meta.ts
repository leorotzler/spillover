import type { BorderText, Film, ImageItem, PostSet, Slide } from "./types";

/** Tokens for border text, in the order the token picker shows them. */
export const TEXT_TOKENS = ["film", "camera", "lens", "focal", "f", "shutter", "iso", "date", "notes", "handle", "n", "set", "name"] as const;
export type TextToken = (typeof TEXT_TOKENS)[number];

export const TOKEN_HINTS: Record<TextToken, string> = {
  film: "Film stock",
  camera: "Camera (info or EXIF)",
  lens: "Lens (info or EXIF)",
  focal: "Focal length (EXIF)",
  f: "Aperture (EXIF)",
  shutter: "Shutter speed (EXIF)",
  iso: "ISO (EXIF)",
  date: "Date taken (EXIF)",
  notes: "Notes",
  handle: "@handle",
  n: "Slide number",
  set: "Set name",
  name: "File name",
};

export const DEFAULT_TEXT: BorderText = { template: "{film} · {camera}", size: 22 / 1080, color: "#000000", align: 0, top: false };

const EMPTY_FILM: Film = { stock: "", camera: "", lens: "", notes: "" };

/** Film info for a slide: slide override over the set's. */
export const filmOf = (set: PostSet, slide?: Slide): Film => ({ ...EMPTY_FILM, ...set.film, ...stripEmpty(slide?.film) });

function stripEmpty(f?: Partial<Film>) {
  if (!f) return {};
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== "")) as Partial<Film>;
}

export function tokensFor(set: PostSet, slide: Slide, item: ImageItem | undefined, handle: string): Record<TextToken, string> {
  const film = filmOf(set, slide);
  const e = item?.exif ?? {};
  const h = handle.trim().replace(/^@/, "");
  return {
    film: film.stock,
    camera: film.camera || e.camera || "",
    lens: film.lens || e.lens || "",
    focal: e.focal ?? "",
    f: e.fNumber ?? "",
    shutter: e.shutter ?? "",
    iso: e.iso ? `ISO ${e.iso}` : "",
    date: e.date ?? "",
    notes: film.notes,
    handle: h ? `@${h}` : "",
    n: String(Math.max(0, set.slides.indexOf(slide)) + 1).padStart(2, "0"),
    set: set.name,
    name: (item?.name ?? slide.path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, ""),
  };
}

const SEP = String.raw`\s*[·•|/,–—-]\s*`;

/**
 * Fill in `{token}`s. Empty tokens take their separator with them, so "{film} · {camera}" with no film
 * becomes "Leica M6", not " · Leica M6".
 */
export function expandTemplate(tpl: string, tokens: Record<string, string>) {
  const out = tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in tokens ? tokens[k] : m));
  return out
    .replace(new RegExp(`(?:${SEP}){2,}`, "g"), (m) => m.match(new RegExp(SEP))![0])
    .replace(new RegExp(`^(?:${SEP})+|(?:${SEP})+$`, "g"), "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export const CAPTION_LIMIT = 2200;
export const HASHTAG_LIMIT = 30;

export function captionStats(text: string) {
  return { chars: [...text].length, tags: (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length };
}

/** caption.txt contents for a set: the caption, then alt text per slide. Empty when there is nothing. */
export function captionFile(set: PostSet) {
  const parts: string[] = [];
  if (set.caption?.trim()) parts.push(set.caption.trim());
  const alts = set.slides
    .map((s, i) => (s.alt?.trim() ? `${String(i + 1).padStart(2, "0")}  ${s.alt.trim()}` : ""))
    .filter(Boolean);
  if (alts.length) parts.push(`Alt text\n${alts.join("\n")}`);
  return parts.join("\n\n");
}
