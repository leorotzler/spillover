import { memo, useEffect, useRef, useState } from "react";
import { fileSrc } from "../../api";
import { bestSrc, useBrowse, wantThumbs } from "../../browseStore";
import { useDrag } from "../../drag";
import { FitImg, useSize } from "./FitImg";
import { clickMode, pressItem, useInsertAt } from "./BrowseGrid";

const ITEM = 104;
const OVERSCAN = 4;

/** Large image with a vertical filmstrip of the folder on the side. */
export function BrowseDetail() {
  const current = useBrowse((s) => s.current);
  const entry = useBrowse((s) => (s.current ? s.byPath[s.current] : undefined));
  const shown = useBrowse((s) => bestSrc(s, s.current ?? undefined));
  const error = useBrowse((s) => (s.current ? s.errors[s.current] : undefined));
  const rotate = useBrowse((s) => (s.current ? (s.rotate[s.current] ?? 0) : 0));
  const index = useBrowse((s) => (s.current ? s.list.indexOf(s.current) : -1));
  const count = useBrowse((s) => s.list.length);
  const hiRes = useBrowse((s) => !!(s.current && s.displays[s.current]));
  const st = useBrowse.getState();

  return (
    <div className="bdetail">
      <Filmstrip />
      <div className="bstage-wrap">
        <div className="bstage" onDoubleClick={() => st.setView("grid")}>
          {shown ? <FitImg src={shown.src} w={shown.w} h={shown.h} rotate={rotate} /> : error ? <div className="empty muted">Can’t read this file: {error}</div> : <span className="spin" />}
        </div>
        <div className="editor-bar">
          <button className="sm" onClick={() => st.step(-1)} disabled={index <= 0}>
            ←
          </button>
          <span className="muted">
            {String(index + 1).padStart(2, "0")}/{String(count).padStart(2, "0")}
          </span>
          <button className="sm" onClick={() => st.step(1)} disabled={index >= count - 1}>
            →
          </button>
          <span className="info">
            <b>{entry?.name}</b>
            {shown && (
              <span className="muted">
                {" "}
                · {entry?.raw ? "RAW preview " : ""}
                {rotate % 180 ? `${shown.h}×${shown.w}` : `${shown.w}×${shown.h}`}
                {!hiRes && " · loading…"}
              </span>
            )}
          </span>
          <div className="spacer" />
          <button className="sm" onClick={() => current && st.rotateBy([current], -1)} title="Rotate left ([)">
            ⟲
          </button>
          <button className="sm" onClick={() => current && st.rotateBy([current], 1)} title="Rotate right (])">
            ⟳
          </button>
          <span className="keys muted">← → browse · Esc grid · [ ] rotate</span>
        </div>
      </div>
    </div>
  );
}

function Filmstrip() {
  const list = useBrowse((s) => s.list);
  const current = useBrowse((s) => s.current);
  const ref = useRef<HTMLDivElement>(null);
  const box = useSize(ref);
  const [top, setTop] = useState(0);
  const from = Math.max(0, Math.floor(top / ITEM) - OVERSCAN);
  const to = Math.min(list.length, Math.ceil((top + box.h) / ITEM) + OVERSCAN);

  useEffect(() => {
    if (box.h) wantThumbs(list.slice(from, to));
  }, [from, to, list, box.h]);

  // Center the current image in the strip.
  useEffect(() => {
    const el = ref.current;
    const i = current ? list.indexOf(current) : -1;
    if (!el || i < 0 || !box.h) return;
    const y = i * ITEM;
    if (y < el.scrollTop || y + ITEM > el.scrollTop + el.clientHeight) el.scrollTop = y - el.clientHeight / 2 + ITEM / 2;
  }, [current, list, box.h]);

  const items = [];
  for (let i = from; i < to; i++) items.push(<StripItem key={list[i]} path={list[i]} index={i} last={i === list.length - 1} />);
  return (
    <div ref={ref} className="bstrip" onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-browse-list="y">
      <div style={{ height: list.length * ITEM, position: "relative" }}>{items}</div>
    </div>
  );
}

const StripItem = memo(function StripItem({ path, index, last }: { path: string; index: number; last: boolean }) {
  const thumb = useBrowse((s) => s.thumbs[path]);
  const rotate = useBrowse((s) => s.rotate[path] ?? 0);
  const selected = useBrowse((s) => s.selected.has(path));
  const isCurrent = useBrowse((s) => s.current === path);
  const raw = useBrowse((s) => s.byPath[path]?.raw);
  const insertAt = useInsertAt();
  const dragging = useDrag((s) => s.drag?.kind === "browse" && s.drag.paths.includes(path));
  const cls = ["bstrip-item", selected && "selected", isCurrent && "current", dragging && "ghosted", insertAt === index && "insert-before", last && insertAt === index + 1 && "insert-after"]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={cls}
      style={{ top: index * ITEM, height: ITEM }}
      data-bindex={index}
      onPointerDown={(e) => {
        const mode = clickMode(e);
        pressItem(e, path, thumb?.src, () => useBrowse.getState().select(path, mode));
      }}
    >
      <div className="bthumb">
        {thumb ? <img src={fileSrc(thumb.src)} alt="" draggable={false} style={{ transform: rotate ? `rotate(${rotate}deg)` : undefined }} /> : <span className="spin" />}
        {raw && <span className="raw-tag">RAW</span>}
      </div>
    </div>
  );
});
