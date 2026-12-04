import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { fileSrc } from "../../api";
import type { Rotation } from "../../types";

/** Size of an element, kept up to date with a ResizeObserver. */
export function useSize<T extends HTMLElement>(ref: RefObject<T | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Size of a w×h image turned by `rotate` and fitted (contain) into W×H. */
export function fitRotated(w: number, h: number, rotate: number, W: number, H: number) {
  const turned = rotate % 180 !== 0;
  const s = Math.min(W / (turned ? h : w), H / (turned ? w : h));
  return { w: w * s, h: h * s };
}

/** An image fitted (contain, upscaled if needed) into its parent, with an app-side quarter turn. */
export function FitImg({ src, w, h, rotate = 0, className = "" }: { src?: string | null; w: number; h: number; rotate?: Rotation; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const box = useSize(ref);
  const f = fitRotated(w || 1, h || 1, rotate, box.w, box.h);
  return (
    <div ref={ref} className={`fit-img ${className}`}>
      {src && box.w > 0 && (
        <img src={fileSrc(src)} alt="" draggable={false} style={{ width: f.w, height: f.h, transform: `translate(-50%, -50%) rotate(${rotate}deg)` }} />
      )}
    </div>
  );
}
