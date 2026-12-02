import { useDrag } from "../drag";
import { outputCount } from "../export";
import { ratioLabel, presetById } from "../crop";
import { allPresets, useStore } from "../store";
import { CAROUSEL_LIMIT, type SetKind } from "../types";

const KIND_ICON: Record<SetKind, string> = { carousel: "▤", singles: "▦", panorama: "▬" };

export function SetList() {
  const sets = useStore((s) => s.sets);
  const currentSetId = useStore((s) => s.currentSetId);
  const settings = useStore((s) => s.settings);
  const target = useDrag((s) => (s.drag ? s.target?.setId : undefined));
  const { selectSet, newSet } = useStore.getState();
  const presets = allPresets(settings);

  return (
    <section className="sets">
      <div className="section-head">
        <h3>Sets</h3>
      </div>
      <div className="set-list">
        {sets.map((s) => {
          const p = presetById(presets, s.presetId);
          const n = outputCount(s);
          const over = s.kind === "carousel" && s.slides.length > CAROUSEL_LIMIT;
          return (
            <button
              key={s.id}
              data-drop-set={s.id}
              className={`set-row ${s.id === currentSetId ? "active" : ""} ${target === s.id ? "drop" : ""}`}
              onClick={() => selectSet(s.id)}
            >
              <span className="set-icon">{KIND_ICON[s.kind]}</span>
              <span className="set-name">{s.name}</span>
              <span className="set-meta">
                {s.kind === "singles" ? "mixed" : ratioLabel(p)} · <b className={over ? "warn" : ""}>{n}</b>
              </span>
            </button>
          );
        })}
      </div>
      <div className="new-set">
        <button className="sm" onClick={() => newSet("carousel")}>
          + Carousel
        </button>
        <button className="sm" onClick={() => newSet("singles")}>
          + Posts
        </button>
        <button className="sm" onClick={() => newSet("panorama")}>
          + Panorama
        </button>
      </div>
    </section>
  );
}
