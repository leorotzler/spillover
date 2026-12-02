import { useState } from "react";
import { effectiveBorder } from "../border";
import { cropPixels, ratioLabel, viewItem } from "../crop";
import { baseName } from "../platform";
import { create } from "zustand";
import { allPresets, cropOrDefault, flipSlide, frameRatio, presetOfSlide, turnSlide, useCurrent, useLibraryMap, useStore } from "../store";
import { CAROUSEL_LIMIT, KIND_LABELS, type Slide } from "../types";
import { BorderControls } from "./BorderControls";
import { AltField, CaptionField, ExifLine, FilmFields } from "./CaptionPanel";
import { confirmDeleteSet } from "./SetList";

/** True while the straighten slider is held: the editor shows a fine grid. */
export const useStraightening = create<boolean>(() => false);

/** Rotate, flip and straighten (for scans and tilted horizons). */
function ScanTools({ setId, slide }: { setId: string; slide: Slide }) {
  const { patchSlide } = useStore.getState();
  const deg = slide.straighten ?? 0;
  const end = () => useStraightening.setState(false, true);
  return (
    <div className="field">
      <span className="label">
        Rotate &amp; straighten {deg !== 0 && <b>{deg > 0 ? "+" : ""}{deg.toFixed(1)}°</b>}
      </span>
      <div className="row">
        <button className="sm icon-btn" onClick={() => turnSlide(setId, slide, -1)} title="Rotate left ( [ )">
          ⟲
        </button>
        <button className="sm icon-btn" onClick={() => turnSlide(setId, slide, 1)} title="Rotate right ( ] )">
          ⟳
        </button>
        <button className={`sm icon-btn ${slide.flipH ? "on" : ""}`} onClick={() => flipSlide(setId, slide)} title="Mirror left/right">
          ⇋
        </button>
        <input
          className="grow"
          type="range"
          min={-10}
          max={10}
          step={0.1}
          value={deg}
          title="Straighten (double-click to reset)"
          onPointerDown={() => useStraightening.setState(true, true)}
          onPointerUp={end}
          onPointerCancel={end}
          onBlur={end}
          onDoubleClick={() => patchSlide(setId, slide.id, { straighten: undefined })}
          onChange={(e) => patchSlide(setId, slide.id, { straighten: +e.target.value || undefined })}
        />
      </div>
      {(slide.rotate || slide.flipH || deg !== 0) && (
        <span className="hint">
          {[slide.rotate ? `turned ${slide.rotate}°` : "", slide.flipH ? "mirrored" : "", deg ? "straightened (edges trimmed)" : ""].filter(Boolean).join(" · ")}
          {" · "}
          <a href="#" onClick={(e) => (e.preventDefault(), patchSlide(setId, slide.id, { rotate: undefined, flipH: undefined, straighten: undefined, crop: undefined }))}>
            reset
          </a>
        </span>
      )}
    </div>
  );
}

/** Saved border styles: apply with one click, save the current border under a name. */
function BorderStyles({ setId }: { setId: string }) {
  const styles = useStore((s) => s.settings.borderStyles);
  const border = useStore((s) => s.sets.find((x) => x.id === setId)?.border);
  const [name, setName] = useState<string | null>(null);
  const { setBorder, saveBorderStyle } = useStore.getState();
  if (!border) return null;
  const save = () => {
    saveBorderStyle(name ?? "", border);
    setName(null);
  };
  return (
    <div className="field">
      <span className="label">Styles</span>
      <div className="row wrap">
        {styles.map((st) => (
          <button key={st.id} className="chip-btn" onClick={() => setBorder(setId, { ...st.border, equalSize: border.equalSize })} title="Apply this border style">
            <span className="chip-dot" style={{ background: st.border.color }} />
            {st.name}
          </button>
        ))}
        {name === null ? (
          <button className="chip-btn ghost" onClick={() => setName("")} title="Save the current border as a style">
            + Save style
          </button>
        ) : (
          <input
            className="chip-input"
            autoFocus
            placeholder="Style name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setName(null);
            }}
            onBlur={() => (name.trim() ? save() : setName(null))}
          />
        )}
      </div>
    </div>
  );
}

export function Inspector() {
  const { set, slide } = useCurrent();
  const settings = useStore((s) => s.settings);
  const lib = useLibraryMap();
  const { renameSet, setSetPreset, setBorder, setPanoCount, patchSlide, setCrop } = useStore.getState();
  const presets = allPresets(settings);
  if (!set) return null;

  const preset = presetOfSlide(set, undefined, presets);
  const item = slide && lib.get(slide.path);
  const slidePreset = presetOfSlide(set, slide, presets);
  const crop = item && slide && !slide.fit ? cropOrDefault(slide, item, frameRatio(set, slide, presets)) : undefined;
  const px = item && crop ? cropPixels(viewItem(item, slide), crop) : undefined;
  const needW = set.kind === "panorama" ? slidePreset.width * set.panoCount : slidePreset.width;
  const upscaled = px && px[0] < needW;
  const anyFit = set.slides.some((s) => s.fit);

  return (
    <section className="panel">
      <div className="panel-title">
        <h3>{KIND_LABELS[set.kind]}</h3>
        <button className="sm danger" title="Delete this set (also: right-click it in the set list)" onClick={() => confirmDeleteSet(set)}>
          Delete
        </button>
      </div>
      <input className="name-input" value={set.name} onChange={(e) => renameSet(set.id, e.target.value)} spellCheck={false} />

      <div className="field">
        <span className="label">{set.kind === "singles" ? "Size for all posts" : set.kind === "panorama" ? "Slide size" : "Ratio for every slide"}</span>
        <div className="ratio-grid">
          {presets.map((p) => (
            <button key={p.id} className={`ratio ${p.id === preset.id && !(set.kind === "singles" && set.slides.some((s) => s.presetId && s.presetId !== preset.id)) ? "on" : ""}`} onClick={() => setSetPreset(set.id, p.id)} title={p.name}>
              <span className="ratio-shape" style={{ aspectRatio: String(p.width / p.height) }} />
              <b>{ratioLabel(p)}</b>
              <small>
                {p.width}×{p.height}
              </small>
            </button>
          ))}
        </div>
        {set.kind === "carousel" && <span className="hint">Instagram crops every slide to the first slide's ratio, so one ratio applies to all.</span>}
      </div>

      {set.kind === "panorama" && (
        <div className="field">
          <span className="label">
            Slides <b>{set.panoCount}</b>
          </span>
          <div className="stepper">
            <button onClick={() => setPanoCount(set.id, set.panoCount - 1)} disabled={set.panoCount <= 2}>
              −
            </button>
            <input type="range" min={2} max={10} value={Math.min(set.panoCount, 10)} onChange={(e) => setPanoCount(set.id, +e.target.value)} />
            <button onClick={() => setPanoCount(set.id, set.panoCount + 1)} disabled={set.panoCount >= CAROUSEL_LIMIT}>
              +
            </button>
          </div>
          <span className="hint">
            Crop is {set.panoCount * slidePreset.width}×{slidePreset.height} px, cut into {set.panoCount} slides that line up edge to edge.
          </span>
        </div>
      )}

      {set.kind !== "panorama" && (
        <>
          <div className="divider" />
          <div className="panel-title">
            <h3>Border</h3>
          </div>
          {!anyFit && <span className="hint">Used by slides set to “Fit + border”. New slides use Fit {settings.fitByDefault ? "by default" : "when you switch them"}.</span>}
          <BorderControls
            border={set.border}
            onChange={(p) => setBorder(set.id, p)}
            previewPath={item?.preview}
            pickTarget={slide?.fit ? { setId: set.id } : undefined}
            setLevel
          />
          <BorderStyles setId={set.id} />
        </>
      )}

      <div className="divider" />
      <div className="panel-title">
        <h3>Shot on</h3>
      </div>
      <FilmFields set={set} item={item} />
      <span className="hint">For border text ({"{film}"}, {"{camera}"}, …). Camera and lens fall back to the photo's EXIF.</span>

      <div className="divider" />
      <div className="panel-title">
        <h3>Caption</h3>
      </div>
      <CaptionField set={set} />

      {slide && item && (
        <>
          <div className="divider" />
          <div className="panel-title">
            <h3>{set.kind === "panorama" ? "Source" : `Slide ${String(set.slides.indexOf(slide) + 1).padStart(2, "0")}`}</h3>
          </div>
          <div className="kv">
            <span>File</span>
            <b title={slide.path}>{baseName(slide.path)}</b>
            <span>Source</span>
            <b>
              {item.width}×{item.height}
            </b>
            {px && (
              <>
                <span>Crop</span>
                <b className={upscaled ? "warn" : ""}>
                  {px[0]}×{px[1]}
                </b>
              </>
            )}
            <span>Output</span>
            <b>
              {set.kind === "panorama" ? `${set.panoCount} × ` : ""}
              {slidePreset.width}×{slidePreset.height}
            </b>
          </div>
          <ExifLine item={item} />
          {upscaled && <span className="hint warn">Crop is narrower than {needW} px, so it will be enlarged. Zoom out for a sharper result.</span>}

          <ScanTools setId={set.id} slide={slide} />

          {set.kind !== "panorama" && (
            <div className="seg">
              <button className={!slide.fit ? "on" : ""} onClick={() => patchSlide(set.id, slide.id, { fit: false })}>
                Crop
              </button>
              <button className={slide.fit ? "on" : ""} onClick={() => patchSlide(set.id, slide.id, { fit: true })}>
                Fit + border
              </button>
            </div>
          )}

          {set.kind === "singles" && (
            <div className="field">
              <span className="label">Size for this post</span>
              <select value={slidePreset.id} onChange={(e) => patchSlide(set.id, slide.id, { presetId: e.target.value, crop: undefined })}>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.width}×{p.height}
                  </option>
                ))}
              </select>
            </div>
          )}

          {slide.fit && set.kind !== "panorama" && (
            <>
              <label className="check" title="Give this slide its own border instead of the set's">
                <input type="checkbox" checked={!!slide.border} onChange={(e) => patchSlide(set.id, slide.id, { border: e.target.checked ? { ...set.border } : undefined })} />
                <span>Own border for this slide</span>
              </label>
              {slide.border && (
                <BorderControls
                  border={effectiveBorder(set, slide)}
                  onChange={(p) => patchSlide(set.id, slide.id, { border: { ...slide.border, ...p } })}
                  previewPath={item.preview}
                  pickTarget={{ setId: set.id, slideId: slide.id }}
                />
              )}
            </>
          )}

          <label className="check" title="Film, camera or lens differ for this slide">
            <input type="checkbox" checked={!!slide.film} onChange={(e) => patchSlide(set.id, slide.id, { film: e.target.checked ? {} : undefined })} />
            <span>Own film / camera for this slide</span>
          </label>
          {slide.film && <FilmFields set={set} slide={slide} item={item} />}

          <AltField set={set} slide={slide} />

          {!slide.fit && (
            <button onClick={() => setCrop(set.id, slide.id, null)} disabled={!slide.crop}>
              Reset framing
            </button>
          )}
        </>
      )}
    </section>
  );
}
