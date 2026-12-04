import { memo, useEffect, useRef, useState } from "react";
import { fileSrc } from "../../api";
import { gridLayout, useBrowse, wantThumbs } from "../../browseStore";
import { BROWSE_LIST, beginDrag, useDrag } from "../../drag";
import { modKey } from "../../platform";
import { useStore } from "../../store";
import { useSize } from "./FitImg";

const GAP = 10;
const PAD = 14;
const LABEL = 22;
/** Extra rows rendered above and below the viewport. */
const OVERSCAN = 3;

/** Index the browse drag would insert at, or -1 (each cell reads only its own answer). */
export const useInsertAt = () => useDrag((s) => (s.drag?.kind === "browse" && s.target?.setId === BROWSE_LIST ? s.target.index : -1));

/** Start a reorder drag of the selection (or just this item); a plain click selects. */
export function pressItem(e: React.PointerEvent, path: string, thumb: string | undefined, onClick: () => void) {
  const s = useBrowse.getState();
  const paths = s.selected.has(path) && s.selected.size > 1 ? s.list.filter((p) => s.selected.has(p)) : [path];
  beginDrag(e, () => ({ kind: "browse", paths }), thumb, onClick);
}

export const clickMode = (e: React.PointerEvent | React.MouseEvent) => (e.shiftKey ? "range" : modKey(e) ? "toggle" : "single");

/** Virtualized grid: only the rows in view (plus a margin) are in the DOM. */
export function BrowseGrid() {
  const list = useBrowse((s) => s.list);
  const current = useBrowse((s) => s.current);
  const size = useStore((s) => s.settings.browseThumbSize);
  const ref = useRef<HTMLDivElement>(null);
  const box = useSize(ref);
  const [top, setTop] = useState(0);

  const cols = Math.max(1, Math.floor((box.w - PAD * 2 + GAP) / (size + GAP)));
  const rowH = size + LABEL + GAP;
  const rows = Math.ceil(list.length / cols);
  const first = Math.max(0, Math.floor(top / rowH) - OVERSCAN);
  const last = Math.min(rows - 1, Math.ceil((top + box.h) / rowH) + OVERSCAN);
  const from = first * cols;
  const to = Math.min(list.length, (last + 1) * cols);
  gridLayout.cols = cols;

  // Thumbnails for what is on screen first, then the rest of the folder.
  useEffect(() => {
    if (!box.h) return;
    const visFrom = Math.floor(top / rowH) * cols;
    const visTo = Math.min(list.length, Math.ceil((top + box.h) / rowH) * cols);
    wantThumbs([...list.slice(visFrom, visTo), ...list.slice(from, to)]);
  }, [from, to, list, box.h, top, rowH, cols]);

  // Keep the current item in view (keyboard navigation).
  useEffect(() => {
    const el = ref.current;
    const i = current ? list.indexOf(current) : -1;
    if (!el || i < 0 || !box.h) return;
    const y = PAD + Math.floor(i / cols) * rowH;
    if (y < el.scrollTop) el.scrollTop = y - PAD;
    else if (y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH - el.clientHeight + PAD;
  }, [current, cols, rowH, list, box.h]);

  const cells = [];
  for (let i = from; i < to; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    cells.push(<GridCell key={list[i]} path={list[i]} index={i} last={i === list.length - 1} x={PAD + c * (size + GAP)} y={PAD + r * rowH} size={size} />);
  }
  return (
    <div ref={ref} className="bgrid" onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-browse-list="x">
      <div className="bgrid-inner" style={{ height: PAD * 2 + rows * rowH }}>
        {cells}
      </div>
    </div>
  );
}

const GridCell = memo(function GridCell({ path, index, last, x, y, size }: { path: string; index: number; last: boolean; x: number; y: number; size: number }) {
  const entry = useBrowse((s) => s.byPath[path]);
  const thumb = useBrowse((s) => s.thumbs[path]);
  const error = useBrowse((s) => s.errors[path]);
  const rotate = useBrowse((s) => s.rotate[path] ?? 0);
  const selected = useBrowse((s) => s.selected.has(path));
  const isCurrent = useBrowse((s) => s.current === path);
  const insertAt = useInsertAt();
  const dragging = useDrag((s) => s.drag?.kind === "browse" && s.drag.paths.includes(path));
  if (!entry) return null;
  const cls = ["bcell", selected && "selected", isCurrent && "current", dragging && "ghosted", insertAt === index && "insert-before", last && insertAt === index + 1 && "insert-after"]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={cls}
      style={{ left: x, top: y, width: size }}
      data-bindex={index}
      title={entry.name}
      onPointerDown={(e) => {
        const mode = clickMode(e);
        pressItem(e, path, thumb?.src, () => useBrowse.getState().select(path, mode));
      }}
      onDoubleClick={() => {
        useBrowse.getState().setCurrent(path);
        useBrowse.getState().setView("detail");
      }}
    >
      <div className="bthumb" style={{ height: size }}>
        {thumb ? (
          <img src={fileSrc(thumb.src)} alt="" draggable={false} style={{ transform: rotate ? `rotate(${rotate}deg)` : undefined }} />
        ) : error ? (
          <span className="bthumb-err" title={error}>
            can’t read
          </span>
        ) : (
          <span className="spin" />
        )}
        {entry.raw && <span className="raw-tag">RAW</span>}
      </div>
      <div className="bname">{entry.name}</div>
    </div>
  );
});
