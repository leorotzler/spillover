import { useRef } from "react";
import { type FitSpec, fitSpecFor } from "../border";
import { panoTile, viewItem } from "../crop";
import { allPresets, cropOrDefault, frameRatio, presetOfSlide, useCurrent, useLibraryMap, useStore } from "../store";
import { GRID_RATIO, type ImageItem, type PostSet, type Preset, type Slide } from "../types";
import { SlideRender } from "./SlideRender";

interface Frame {
  item?: ImageItem;
  rect?: PostSet["slides"][number]["crop"];
  ratio: number;
  fit?: FitSpec;
}

/** The images Instagram would show for a set, in order (panoramas are expanded into tiles). */
function framesOf(set: PostSet, lib: Map<string, ImageItem>, presets: Preset[], handle: string, only?: Slide): Frame[] {
  if (set.kind === "panorama") {
    const slide = set.slides[0];
    const item = slide && lib.get(slide.path);
    if (!slide || !item) return [];
    const p = presetOfSlide(set, slide, presets);
    const r = cropOrDefault(slide, item, frameRatio(set, slide, presets));
    return Array.from({ length: set.panoCount }, (_, k) => ({ item: viewItem(item, slide), rect: panoTile(r, k, set.panoCount), ratio: p.width / p.height }));
  }
  const slides = only ? [only] : set.slides;
  return slides.map((sl) => {
    const p = presetOfSlide(set, sl, presets);
    const it = lib.get(sl.path);
    return { item: it && viewItem(it, sl), rect: sl.crop, ratio: p.width / p.height, fit: fitSpecFor(set, sl, lib, presets, handle) };
  });
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

const Chevron = ({ dir }: { dir: "left" | "right" }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
  </svg>
);

export function PhonePreview() {
  const { set, slide, index } = useCurrent();
  const settings = useStore((s) => s.settings);
  const lib = useLibraryMap();
  const { selectSlide, update } = useStore.getState();
  const swipe = useRef<number | null>(null);
  if (!set) return null;
  const presets = allPresets(settings);

  // Singles are separate posts: show the selected one. Carousels and panoramas swipe.
  const frames = framesOf(set, lib, presets, settings.handle, set.kind === "singles" ? slide : undefined);
  const count = frames.length;
  const pos = set.kind === "singles" ? 0 : Math.max(0, Math.min(index, count - 1));
  // Instagram sizes the whole carousel by the first slide.
  const ratio = frames[0]?.ratio ?? 0.8;
  const go = (d: number) => selectSlide(pos + d);

  return (
    <div className="phone-stage">
      <div className="phone">
        <div className="phone-notch" />
        <div className="ig-top">
          <span className="ig-logo">Instagram</span>
        </div>
        <div className="ig-head">
          <span className="ig-avatar" aria-hidden>😎</span>
          <input className="ig-handle" value={settings.handle} onChange={(e) => update({ handle: e.target.value })} spellCheck={false} />
          <span className="ig-dots">···</span>
        </div>
        <div
          className="ig-media"
          style={{ aspectRatio: String(ratio) }}
          onPointerDown={(e) => (swipe.current = e.clientX)}
          onPointerUp={(e) => {
            if (swipe.current === null) return;
            const dx = e.clientX - swipe.current;
            swipe.current = null;
            if (Math.abs(dx) > 30) go(dx < 0 ? 1 : -1);
          }}
        >
          {count === 0 ? (
            <div className="ig-empty">No slides yet</div>
          ) : (
            <div className="ig-track" style={{ transform: `translateX(${-pos * 100}%)` }}>
              {frames.map((f, i) => (
                <div key={i} className="ig-slide">
                  <SlideRender item={f.item} rect={f.rect} ratio={ratio} fit={f.fit} hi={Math.abs(i - pos) <= 1} />
                </div>
              ))}
            </div>
          )}
          {count > 1 && (
            <span className="ig-counter">
              {pos + 1}/{count}
            </span>
          )}
          {pos > 0 && (
            <button className="ig-nav left" onClick={() => go(-1)} aria-label="Previous slide">
              <Chevron dir="left" />
            </button>
          )}
          {pos < count - 1 && (
            <button className="ig-nav right" onClick={() => go(1)} aria-label="Next slide">
              <Chevron dir="right" />
            </button>
          )}
        </div>
        <div className="ig-actions">
          <Icon d="M12 21s-7.5-4.6-9.5-9.3C1.2 8.4 3.3 5 6.6 5c2 0 3.4 1.1 4.4 2.5C12 6.1 13.4 5 15.4 5c3.3 0 5.4 3.4 4.1 6.7C17.5 16.4 12 21 12 21z" />
          <Icon d="M20 12a8 8 0 1 1-3.2-6.4M20 12v.01M20 12l1 5-4.5-1.5" />
          <Icon d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z" />
          {count > 1 && (
            <div className="ig-pager">
              {frames.slice(0, 20).map((_, i) => (
                <span key={i} className={i === pos ? "on" : ""} />
              ))}
            </div>
          )}
          <span className="spacer" />
          <Icon d="M6 3h12v18l-6-4-6 4z" />
        </div>
        <div className="ig-caption">
          <b>{settings.handle}</b> {set.name}
          <span className="ig-line" />
          <span className="ig-line short" />
        </div>
      </div>
      <p className="muted center-note">
        ← → or swipe to move between slides
        {ratio > 1 ? " · landscape posts show smaller in the feed" : ""}
      </p>
    </div>
  );
}

/** Instagram profile grid: every post as a centered 3:4 crop, newest (last set) first. */
export function GridPreview() {
  const sets = useStore((s) => s.sets);
  const settings = useStore((s) => s.settings);
  const lib = useLibraryMap();
  const presets = allPresets(settings);

  const posts: { key: string; setId: string; slideIndex: number; frame: Frame; multi: boolean }[] = [];
  for (const set of sets) {
    if (set.kind === "singles") {
      set.slides.forEach((sl, i) => {
        const [frame] = framesOf(set, lib, presets, settings.handle, sl);
        if (frame) posts.push({ key: sl.id, setId: set.id, slideIndex: i, frame, multi: false });
      });
    } else {
      const frames = framesOf(set, lib, presets, settings.handle);
      if (frames[0]) posts.push({ key: set.id, setId: set.id, slideIndex: 0, frame: frames[0], multi: frames.length > 1 });
    }
  }
  posts.reverse();

  return (
    <div className="grid-stage">
      <div className="phone">
        <div className="phone-notch" />
        <div className="ig-profile">
          <span className="ig-avatar big" aria-hidden>😎</span>
          <div>
            <b>{settings.handle}</b>
            <div className="muted small">{posts.length} posts</div>
          </div>
        </div>
        <div className="ig-grid">
          {posts.map((p) => {
            // Fill a 3:4 tile with the post, centered (like `object-fit: cover`).
            const r = p.frame.ratio;
            const style = r > GRID_RATIO ? { height: "100%", width: `${(r / GRID_RATIO) * 100}%` } : { width: "100%", height: `${(GRID_RATIO / r) * 100}%` };
            return (
              <button
                key={p.key}
                className="ig-cell"
                title="Open in editor"
                onClick={() => useStore.setState({ currentSetId: p.setId, currentSlide: p.slideIndex, view: "edit" })}
              >
                <div className="ig-cell-inner" style={style}>
                  <SlideRender item={p.frame.item} rect={p.frame.rect} ratio={r} fit={p.frame.fit} />
                </div>
                {p.multi && <span className="ig-multi">❐</span>}
              </button>
            );
          })}
          {posts.length === 0 && <div className="ig-empty wide">Add images to a set to see your grid</div>}
        </div>
      </div>
      <p className="muted center-note">Profile grid shows a centered 3:4 crop of each post · newest set first</p>
    </div>
  );
}
