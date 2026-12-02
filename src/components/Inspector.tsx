import { cropPixels, ratioLabel } from "../crop";
import { baseName } from "../platform";
import { allPresets, cropOrDefault, frameRatio, presetOfSlide, useCurrent, useLibraryMap, useStore } from "../store";
import { CAROUSEL_LIMIT, KIND_LABELS } from "../types";
import { confirmDeleteSet } from "./SetList";

const SWATCHES = ["#ffffff", "#000000", "#f2efe9", "#57cc99"];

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
  const px = item && crop ? cropPixels(item, crop) : undefined;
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
        <div className="field">
          <span className="label">Border for “fit” slides</span>
          <div className="row">
            {SWATCHES.map((c) => (
              <button key={c} className={`swatch ${set.border.color.toLowerCase() === c ? "on" : ""}`} style={{ background: c }} onClick={() => setBorder(set.id, { color: c })} title={c} />
            ))}
            <label className="swatch custom" title="Custom color">
              <input type="color" value={set.border.color} onChange={(e) => setBorder(set.id, { color: e.target.value })} />
            </label>
          </div>
          <span className="label">
            Padding <b>{Math.round(set.border.padding * 100)}%</b>
          </span>
          <input type="range" min={0} max={20} value={Math.round(set.border.padding * 100)} onChange={(e) => setBorder(set.id, { padding: +e.target.value / 100 })} />
          {!anyFit && <span className="hint">Switch a slide to “Fit” to use the border.</span>}
        </div>
      )}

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
          {upscaled && <span className="hint warn">Crop is narrower than {needW} px, so it will be enlarged. Zoom out for a sharper result.</span>}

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
