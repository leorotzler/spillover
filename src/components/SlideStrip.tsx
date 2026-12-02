import { fitSpecFor } from "../border";
import { panoTile, ratioLabel, viewItem } from "../crop";
import { beginDrag, useDrag } from "../drag";
import { allPresets, cropOrDefault, frameRatio, presetOfSlide, useCurrent, useLibraryMap, useStore } from "../store";
import { CAROUSEL_LIMIT } from "../types";
import { SlideRender } from "./SlideRender";

export function SlideStrip({ onAdd }: { onAdd: () => void }) {
  const { set, index } = useCurrent();
  const settings = useStore((s) => s.settings);
  const lib = useLibraryMap();
  const drag = useDrag((s) => s.drag);
  const target = useDrag((s) => s.target);
  const { selectSlide, removeSlide } = useStore.getState();
  const presets = allPresets(settings);
  if (!set) return null;

  const preset = presetOfSlide(set, undefined, presets);
  const dropAt = drag && target?.setId === set.id ? target.index : -1;

  // Panorama: show the tiles it will be cut into.
  if (set.kind === "panorama") {
    const slide = set.slides[0];
    const raw = slide && lib.get(slide.path);
    const item = raw && viewItem(raw, slide);
    const r = raw ? cropOrDefault(slide, raw, frameRatio(set, slide, presets)) : undefined;
    return (
      <div className="strip" data-strip-set={set.id}>
        <div className="strip-info">
          <span className="chip">
            {set.panoCount} × {ratioLabel(preset)}
          </span>
          <span className="muted">seamless</span>
        </div>
        <div className={`strip-track ${dropAt >= 0 ? "drop" : ""}`}>
          {item && r ? (
            Array.from({ length: set.panoCount }, (_, k) => (
              <div key={k} className="tile pano" style={{ aspectRatio: String(preset.width / preset.height) }}>
                <SlideRender item={item} rect={panoTile(r, k, set.panoCount)} ratio={preset.width / preset.height} />
                <span className="tile-n">{String(k + 1).padStart(2, "0")}</span>
              </div>
            ))
          ) : (
            <button className="tile add" onClick={onAdd}>
              Drop one wide image
            </button>
          )}
        </div>
      </div>
    );
  }

  const full = set.kind === "carousel" && set.slides.length >= CAROUSEL_LIMIT;
  return (
    <div className="strip" data-strip-set={set.id}>
      <div className="strip-info">
        {set.kind === "carousel" ? (
          <>
            <span className="chip" title="Instagram crops every slide to the first slide's ratio">
              all {ratioLabel(preset)}
            </span>
            <span className={`muted ${set.slides.length > CAROUSEL_LIMIT ? "warn" : ""}`}>
              {set.slides.length}/{CAROUSEL_LIMIT}
            </span>
          </>
        ) : (
          <span className="muted">{set.slides.length} posts</span>
        )}
      </div>
      <div className={`strip-track ${dropAt >= 0 ? "drop" : ""}`}>
        {set.slides.map((slide, i) => {
          const raw = lib.get(slide.path);
          const item = raw && viewItem(raw, slide);
          const p = presetOfSlide(set, slide, presets);
          const ratio = p.width / p.height;
          const dragging = drag?.kind === "slide" && drag.setId === set.id && drag.from === i;
          return (
            <div
              key={slide.id}
              data-index={i}
              className={`tile ${i === index ? "active" : ""} ${dragging ? "ghosted" : ""} ${dropAt === i ? "insert" : ""}`}
              style={{ aspectRatio: String(ratio) }}
              onPointerDown={(e) => beginDrag(e, () => ({ kind: "slide", setId: set.id, from: i }), item?.thumb, () => selectSlide(i))}
            >
              <SlideRender item={item} rect={slide.crop} ratio={ratio} fit={fitSpecFor(set, slide, lib, presets, settings.handle)} />
              <span className="tile-n">{String(i + 1).padStart(2, "0")}</span>
              {slide.fit && <span className="tile-tag">fit</span>}
              <button
                className="tile-x"
                title="Remove slide"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  removeSlide(set.id, i);
                }}
              >
                ✕
              </button>
            </div>
          );
        })}
        {dropAt === set.slides.length && <div className="insert-end" />}
        {!full && (
          <button className="tile add" onClick={onAdd} style={{ aspectRatio: String(preset.width / preset.height) }} title="Add images">
            +
          </button>
        )}
      </div>
    </div>
  );
}
