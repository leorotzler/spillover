import { fileSrc } from "../api";
import { defaultCrop, fitBox } from "../crop";
import type { Border, ImageItem, Rect } from "../types";

interface Props {
  item?: ImageItem;
  /** Crop on the original (ignored when `fit` is set). */
  rect?: Rect;
  /** Pixel ratio (w/h) of the frame this fills. */
  ratio: number;
  fit?: Border;
  /** Use the 1600 px preview instead of the thumbnail. */
  hi?: boolean;
}

/** Renders a slide exactly as it will be exported, filling its parent box (which sets the aspect ratio). */
export function SlideRender({ item, rect, ratio, fit, hi }: Props) {
  const src = fileSrc(hi ? (item?.preview ?? item?.thumb) : (item?.thumb ?? item?.preview));
  if (!item || !src) return <div className={`slide-render blank ${item?.error ? "err" : ""}`} title={item?.error} />;
  if (fit) {
    const b = fitBox(item.width, item.height, ratio, fit.padding);
    return (
      <div className="slide-render" style={{ background: fit.color }}>
        <img src={src} alt="" draggable={false} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />
      </div>
    );
  }
  const r = rect ?? defaultCrop(item.width, item.height, ratio);
  return (
    <div className="slide-render">
      <img
        src={src}
        alt=""
        draggable={false}
        style={{ width: `${100 / r.w}%`, height: `${100 / r.h}%`, left: `${(-r.x / r.w) * 100}%`, top: `${(-r.y / r.h) * 100}%` }}
      />
    </div>
  );
}
