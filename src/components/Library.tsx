import { fileSrc } from "../api";
import { orientationOf } from "../crop";
import { beginDrag } from "../drag";
import { isMac } from "../platform";
import { useCurrent, useStore } from "../store";

const ORIENT_GLYPH = { portrait: "▯", landscape: "▭", square: "□" } as const;

export function Library({ onImport }: { onImport: () => void }) {
  const library = useStore((s) => s.library);
  const picked = useStore((s) => s.picked);
  const sets = useStore((s) => s.sets);
  const loading = useStore((s) => s.loading);
  const { pick, clearPicked, addSlides, newSet, removeFromLibrary } = useStore.getState();
  const { set } = useCurrent();

  const used = new Map<string, number>();
  for (const s of sets) for (const sl of s.slides) used.set(sl.path, (used.get(sl.path) ?? 0) + 1);

  const pickedList = library.filter((i) => picked.has(i.path)).map((i) => i.path);

  return (
    <section className="library">
      <div className="section-head">
        <h3>
          Library <span className="count">{library.length}</span>
        </h3>
        {loading && <span className="spin" />}
        <button className="ghost sm" onClick={onImport} title="Add images">
          + Add
        </button>
      </div>

      {pickedList.length > 0 && (
        <div className="pick-bar">
          <span>{pickedList.length} selected</span>
          <div className="spacer" />
          <button className="sm accent" onClick={() => set && addSlides(set.id, pickedList)} title={`Add to ${set?.name}`}>
            → {set?.name}
          </button>
          <button className="sm" onClick={() => newSet("carousel", pickedList)}>
            New carousel
          </button>
          <button className="sm icon" title="Remove from library" onClick={() => removeFromLibrary(pickedList)}>
            ✕
          </button>
          <button className="sm icon" title="Clear selection" onClick={clearPicked}>
            ⌫
          </button>
        </div>
      )}

      {library.length === 0 ? (
        <button className="drop-hint" onClick={onImport}>
          <span>Drop images or folders</span>
          <small>JPG · PNG · WebP · TIFF</small>
        </button>
      ) : (
        <div className="lib-grid">
          {library.map((img) => {
            const n = used.get(img.path) ?? 0;
            return (
              <div
                key={img.path}
                className={`lib-item ${picked.has(img.path) ? "picked" : ""}`}
                title={`${img.name}\n${img.width}×${img.height} — double-click to add to ${set?.name ?? "set"}, or drag onto a set`}
                onPointerDown={(e) => {
                  const mode = e.shiftKey ? "range" : (isMac ? e.metaKey : e.ctrlKey) ? "toggle" : "single";
                  beginDrag(
                    e,
                    () => ({ kind: "library", paths: picked.has(img.path) && picked.size > 1 ? pickedList : [img.path] }),
                    img.thumb,
                    () => pick(img.path, mode),
                  );
                }}
                onDoubleClick={() => set && addSlides(set.id, [img.path])}
              >
                {img.thumb ? <img src={fileSrc(img.thumb)} alt="" loading="lazy" draggable={false} /> : <div className={img.error ? "lib-err" : "lib-wait"}>{img.error ? "!" : ""}</div>}
                <span className="lib-orient">{ORIENT_GLYPH[orientationOf(img)]}</span>
                {n > 0 && <span className="lib-used">{n}</span>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
