import { fileSrc } from "../api";
import { type FitSpec, fitLayout } from "../border";
import { defaultCrop } from "../crop";
import type { ImageItem, Rect } from "../types";

interface Props {
  item?: ImageItem;
  /** Crop on the original (ignored when `fit` is set). */
  rect?: Rect;
  /** Pixel ratio (w/h) of the frame this fills. */
  ratio: number;
  fit?: FitSpec;
  /** Use the 1600 px preview instead of the thumbnail. */
  hi?: boolean;
}

/** Renders a slide exactly as it will be exported, filling its parent box (which sets the aspect ratio). */
export function SlideRender({ item, rect, ratio, fit, hi }: Props) {
  const src = fileSrc(hi ? (item?.preview ?? item?.thumb) : (item?.thumb ?? item?.preview));
  if (!item || !src) return <div className={`slide-render blank ${item?.error ? "err" : ""}`} title={item?.error} />;
  if (fit) {
    const b = fit.border;
    const box = fitLayout(item.width, item.height, ratio, b, fit.longEdge);
    const k = b.keyline && b.keyline.width > 0 ? b.keyline : null;
    // Sizes in the model are fractions of the frame's shorter side; --short is that side in CSS (container units).
    return (
      <div className="slide-render fit" style={{ background: b.color }}>
        <div
          className="fit-photo"
          style={{
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
            borderRadius: b.radius > 0 ? `calc(${b.radius} * var(--short))` : undefined,
            boxShadow: k ? `0 0 0 max(1px, calc(${k.width} * var(--short))) ${k.color}` : undefined,
          }}
        >
          <img src={src} alt="" draggable={false} />
        </div>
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
