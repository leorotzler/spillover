import { useState } from "react";
import { CAPTION_LIMIT, HASHTAG_LIMIT, captionStats } from "../meta";
import { useStore } from "../store";
import type { Film, ImageItem, PostSet, Slide } from "../types";

const FIELDS: { key: keyof Film; label: string; exif?: "camera" | "lens" }[] = [
  { key: "stock", label: "Film" },
  { key: "camera", label: "Camera", exif: "camera" },
  { key: "lens", label: "Lens", exif: "lens" },
  { key: "notes", label: "Notes" },
];

/**
 * Film stock, camera, lens, notes. Used by border text tokens. Set level, or a slide override
 * (`slide` given), with the set's values / EXIF as placeholders.
 */
export function FilmFields({ set, slide, item }: { set: PostSet; slide?: Slide; item?: ImageItem }) {
  const { patchSet, patchSlide } = useStore.getState();
  const own = slide ? slide.film : set.film;
  const change = (k: keyof Film, v: string) => {
    if (slide) patchSlide(set.id, slide.id, { film: { ...slide.film, [k]: v } });
    else patchSet(set.id, { film: { ...set.film, [k]: v } });
  };
  return (
    <div className="film-grid">
      {FIELDS.map((f) => {
        const fromExif = f.exif ? (item?.exif?.[f.exif] ?? "") : "";
        const placeholder = (slide ? set.film?.[f.key] : "") || fromExif || (f.key === "stock" ? "e.g. Portra 400" : f.key === "notes" ? "" : "—");
        return (
          <label key={f.key} className="film-row">
            <span>{f.label}</span>
            <input value={own?.[f.key] ?? ""} placeholder={placeholder} onChange={(e) => change(f.key, e.target.value)} spellCheck={false} />
          </label>
        );
      })}
    </div>
  );
}

export function ExifLine({ item }: { item?: ImageItem }) {
  const e = item?.exif;
  if (!e) return null;
  const parts = [e.focal, e.fNumber, e.shutter, e.iso ? `ISO ${e.iso}` : "", e.date].filter(Boolean);
  if (!parts.length) return null;
  return <span className="hint exif">{parts.join(" · ")}</span>;
}

/** Instagram caption with character / hashtag counters and a copy button. */
export function CaptionField({ set }: { set: PostSet }) {
  const { patchSet, notify } = useStore.getState();
  const [copied, setCopied] = useState(false);
  const text = set.caption ?? "";
  const { chars, tags } = captionStats(text);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch (e) {
      notify(`Could not copy: ${e}`);
    }
  };
  return (
    <div className="field">
      <textarea className="caption" rows={5} value={text} placeholder="Write a caption… #hashtags" onChange={(e) => patchSet(set.id, { caption: e.target.value })} />
      <div className="row between">
        <span className="hint">
          <span className={chars > CAPTION_LIMIT ? "warn" : ""}>
            {chars}/{CAPTION_LIMIT}
          </span>
          {" · "}
          <span className={tags > HASHTAG_LIMIT ? "warn" : ""}>
            {tags}/{HASHTAG_LIMIT} #
          </span>
        </span>
        <button className="sm" onClick={copy} disabled={!text}>
          {copied ? "Copied ✓" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/** Alt text for one slide. */
export function AltField({ set, slide }: { set: PostSet; slide: Slide }) {
  const { patchSlide } = useStore.getState();
  return (
    <div className="field">
      <span className="label">Alt text</span>
      <textarea className="caption alt" rows={2} value={slide.alt ?? ""} placeholder="Describe the photo for screen readers" onChange={(e) => patchSlide(set.id, slide.id, { alt: e.target.value })} />
    </div>
  );
}
