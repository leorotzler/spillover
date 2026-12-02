import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fileSrc } from "../api";
import { clampPosition, defaultCrop, heightFor, scaleRect } from "../crop";
import { XfImg } from "./SlideRender";
import type { ImageItem, Rect } from "../types";

interface Props {
  item: ImageItem;
  /** Pixel aspect ratio (w/h) the crop is locked to. */
  ratio: number;
  rect: Rect | undefined;
  onChange: (r: Rect | null) => void;
  /** Panorama: draw this many equal slide columns inside the crop. */
  divisions?: number;
}

type Corner = "nw" | "ne" | "sw" | "se";
type Drag = { kind: "move"; startX: number; startY: number; start: Rect } | { kind: "resize"; corner: Corner; anchorX: number; anchorY: number };

const PAD = 28;

export function CropEditor({ item, ratio, rect, onChange, divisions = 1 }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drag = useRef<Drag | null>(null);
  const r = rect ?? defaultCrop(item.width, item.height, ratio);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit the image inside the available area.
  const s = Math.min(Math.max(1, size.w - PAD * 2) / item.width, Math.max(1, size.h - PAD * 2) / item.height);
  const box = { w: item.width * s, h: item.height * s, left: (size.w - item.width * s) / 2, top: (size.h - item.height * s) / 2 };

  const toNorm = (e: { clientX: number; clientY: number }) => {
    const b = wrapRef.current!.getBoundingClientRect();
    return { x: (e.clientX - b.left - box.left) / box.w, y: (e.clientY - b.top - box.top) / box.h };
  };

  const onPointerDown = (e: React.PointerEvent, corner?: Corner) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toNorm(e);
    if (corner) {
      drag.current = { kind: "resize", corner, anchorX: corner.includes("w") ? r.x + r.w : r.x, anchorY: corner.includes("n") ? r.y + r.h : r.y };
    } else {
      drag.current = { kind: "move", startX: p.x, startY: p.y, start: r };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toNorm(e);
    if (d.kind === "move") {
      onChange(clampPosition({ ...d.start, x: d.start.x + p.x - d.startX, y: d.start.y + p.y - d.startY }));
      return;
    }
    const dirX = d.corner.includes("w") ? -1 : 1;
    const dirY = d.corner.includes("n") ? -1 : 1;
    // Work in source pixels so the aspect ratio is exact.
    const dxPx = Math.max(0, (p.x - d.anchorX) * dirX) * item.width;
    const dyPx = Math.max(0, (p.y - d.anchorY) * dirY) * item.height;
    const maxWPx = (dirX > 0 ? 1 - d.anchorX : d.anchorX) * item.width;
    const maxHPx = (dirY > 0 ? 1 - d.anchorY : d.anchorY) * item.height;
    const minWPx = defaultCrop(item.width, item.height, ratio).w * item.width * 0.05;
    let wPx = Math.max(dxPx, dyPx * ratio);
    wPx = Math.min(wPx, maxWPx, maxHPx * ratio);
    wPx = Math.max(wPx, Math.min(minWPx, maxWPx, maxHPx * ratio));
    const w = wPx / item.width;
    const h = heightFor(w, item.width, item.height, ratio);
    onChange({ x: dirX > 0 ? d.anchorX : d.anchorX - w, y: dirY > 0 ? d.anchorY : d.anchorY - h, w, h });
  };

  const onPointerUp = () => {
    drag.current = null;
  };

  // Wheel / trackpad zoom needs a non-passive listener to preventDefault.
  const latest = useRef({ r, item, ratio, onChange });
  latest.current = { r, item, ratio, onChange };
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const L = latest.current;
      // Pinch on a Mac trackpad arrives as ctrl+wheel with small deltas.
      const k = e.ctrlKey ? 0.01 : 0.0015;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      L.onChange(scaleRect(L.r, Math.exp(dy * k), L.item.width, L.item.height, L.ratio));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const src = fileSrc(item.preview);
  const lines = divisions > 1 ? Array.from({ length: divisions - 1 }, (_, i) => (i + 1) / divisions) : [];

  return (
    <div ref={wrapRef} className="editor" onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={() => onChange(null)}>
      {size.w > 0 && (
        <div className="editor-image" style={{ left: box.left, top: box.top, width: box.w, height: box.h }}>
          {src ? (
            <XfImg item={item} src={src} alt={item.name} />
          ) : (
            <div className="editor-placeholder">{item.error ? `Cannot read image: ${item.error}` : "Loading preview…"}</div>
          )}
          <div className="crop" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} onPointerDown={(e) => onPointerDown(e)}>
            {lines.length ? (
              lines.map((f, i) => (
                <div key={i} className="seam" style={{ left: `${f * 100}%` }}>
                  <span>{i + 2}</span>
                </div>
              ))
            ) : (
              <>
                <div className="thirds v1" />
                <div className="thirds v2" />
                <div className="thirds h1" />
                <div className="thirds h2" />
              </>
            )}
            {divisions > 1 && <span className="seam-first">1</span>}
            {(["nw", "ne", "sw", "se"] as Corner[]).map((c) => (
              <div key={c} className={`handle ${c}`} onPointerDown={(e) => onPointerDown(e, c)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
