import { fileSrc } from "../api";
import { FILM, type FitSpec, filmBase, filmHoleColors, filmMarks, fitLayout, fitText, hexToRgb, placeFilmMark } from "../border";
import { defaultCrop } from "../crop";
import type { CSSProperties } from "react";
import type { ImageItem, Rect } from "../types";

/**
 * The image as the slide sees it (after rotate / flip / straighten), filling a box that stands for the
 * whole transformed image. `item` must come from `viewItem`.
 */
export function XfImg({ item, src, style, alt = "" }: { item: ImageItem; src: string; style?: CSSProperties; alt?: string }) {
  const xf = item.xf;
  if (!xf) {
    return (
      <div className="xf" style={style}>
        <img src={src} alt={alt} draggable={false} />
      </div>
    );
  }
  return (
    <div className="xf" style={style}>
      <img
        src={src}
        alt={alt}
        draggable={false}
        className="turned"
        style={{
          width: `${(xf.ow / item.width) * 100}%`,
          height: `${(xf.oh / item.height) * 100}%`,
          transform: `translate(-50%, -50%) rotate(${xf.straighten}deg) scaleX(${xf.flipH ? -1 : 1}) rotate(${xf.rotate}deg)`,
        }}
      />
    </div>
  );
}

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

/** Border text, laid out like Rust `border::text_layout` (same font, line height and band). */
function BorderTextLine({ text, t, box, ratio }: { text: string; t: NonNullable<FitSpec["border"]["text"]>; box: { x: number; y: number; w: number; h: number }; ratio: number }) {
  const l = fitText(box, ratio, t);
  return (
    <div
      className="fit-text"
      style={{
        left: `${box.x * 100}%`,
        width: `${box.w * 100}%`,
        top: `${l.top * 100}%`,
        height: `${l.height * 100}%`,
        justifyContent: t.align <= 0.25 ? "flex-start" : t.align >= 0.75 ? "flex-end" : "center",
        fontSize: `calc(${l.em} * var(--short))`,
        color: t.color,
      }}
    >
      <span>{text}</span>
    </div>
  );
}

/** 35mm film strip behind the photo, laid out like Rust `film::draw`. */
function FilmStrip({ box, ratio, fit }: { box: ReturnType<typeof fitLayout>; ratio: number; fit: FitSpec }) {
  const f = fit.border.film!;
  const c = box.content;
  const s = Math.min(box.w * ratio, box.h);
  if (s <= 0) return null;
  const short = Math.min(ratio, 1);
  const r = Math.min(Math.max(f.realism, 0), 1);
  const l = (box.vertical ? c.h : c.w * ratio) / s;
  const unit = (v: number) => `calc(${(v * s) / short} * var(--short))`;
  const pct = (q: { x: number; y: number; w: number; h: number }) => ({ left: `${q.x * 100}%`, top: `${q.y * 100}%`, width: `${q.w * 100}%`, height: `${q.h * 100}%` });
  // Base: lighter toward the photo (linear over the rebate, like Rust), constant beside it.
  const m = box.vertical ? (box.x - c.x) / c.w : (box.y - c.y) / c.h;
  const [edge, lit] = [filmBase(f, 0), filmBase(f, 1)];
  const background = `linear-gradient(${box.vertical ? "to right" : "to bottom"}, ${edge} 0%, ${lit} ${m * 100}%, ${lit} ${(1 - m) * 100}%, ${edge} 100%)`;
  const [hole, rim] = filmHoleColors(f, fit.border.color);
  const marks = filmMarks(l, fit.film?.label ?? "", fit.film?.frame ?? "", f.marks);
  const [ir, ig, ib] = hexToRgb(f.ink);
  const inkFilter = r > 0 ? `blur(${unit(r * FILM.inkSoft)}) drop-shadow(0 0 ${unit(2 * FILM.glow)} rgba(${ir}, ${ig}, ${ib}, ${FILM.glowAlpha * r}))` : undefined;
  return (
    <div className="film-strip" style={{ ...pct(c), background }}>
      {r > 0 && <div className="film-grain" style={{ opacity: 0.6 * r }} />}
      {marks
        .filter((mk) => mk.kind === "hole")
        .map((mk, i) => (
          <div
            key={`h${i}`}
            style={{
              ...pct(placeFilmMark(mk, box, c, ratio, box.vertical)),
              background: hole,
              borderRadius: unit(FILM.holeR),
              boxShadow: r > 0 ? `inset 0 0 ${unit(r * FILM.rimSoft)} ${unit(r * FILM.rim)} ${rim}` : undefined,
              filter: r > 0 ? `blur(${unit((r * FILM.holeSoft) / 2)})` : undefined,
            }}
          />
        ))}
      <div className="film-ink" style={{ filter: inkFilter }}>
        {marks.map((mk, i) => {
          if (mk.kind === "hole") return null;
          const st = pct(placeFilmMark(mk, box, c, ratio, box.vertical));
          if (mk.kind === "bar") return <div key={i} style={{ ...st, background: f.ink }} />;
          if (mk.kind === "tri") return <div key={i} style={{ ...st, background: f.ink, clipPath: box.vertical ? "polygon(0 0, 100% 0, 50% 100%)" : "polygon(0 0, 0 100%, 100% 50%)" }} />;
          return (
            <div key={i} className={`film-text ${box.vertical ? "v" : ""}`} style={{ ...st, fontSize: unit(FILM.em), color: f.ink }}>
              <span>{mk.text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Camera gate on the photo: (radius, feather) in short-side units, or null without film. Mirrors `film::gate`. */
function gateOf(fit: FitSpec, box: ReturnType<typeof fitLayout>, ratio: number) {
  const f = fit.border.film;
  if (!f) return null;
  const r = Math.min(Math.max(f.realism, 0), 1);
  const short = Math.min(ratio, 1);
  const s = Math.min(box.w * ratio, box.h) / short;
  return { radius: r * FILM.gateR * s, feather: r * FILM.gateSoft * s, color: filmBase(f, 1) };
}

/** Renders a slide exactly as it will be exported, filling its parent box (which sets the aspect ratio). `item` comes from `viewItem`. */
export function SlideRender({ item, rect, ratio, fit, hi }: Props) {
  const src = fileSrc(hi ? (item?.preview ?? item?.thumb) : (item?.thumb ?? item?.preview));
  if (!item || !src) return <div className={`slide-render blank ${item?.error ? "err" : ""}`} title={item?.error} />;
  if (fit) {
    const b = fit.border;
    const box = fitLayout(item.width, item.height, ratio, b, fit.longEdge);
    const k = b.keyline && b.keyline.width > 0 ? b.keyline : null;
    const gate = gateOf(fit, box, ratio);
    const radius = Math.max(b.radius, gate?.radius ?? 0);
    // Sizes in the model are fractions of the frame's shorter side; --short is that side in CSS (container units).
    return (
      <div className="slide-render fit" style={{ background: b.color }}>
        {b.film && <FilmStrip box={box} ratio={ratio} fit={fit} />}
        <div
          className={`fit-photo ${gate && gate.feather > 0 ? "gate" : ""}`}
          style={{
            ...(gate ? ({ "--feather": `calc(${gate.feather} * var(--short))`, "--gate": gate.color } as CSSProperties) : {}),
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
            borderRadius: radius > 0 ? `calc(${radius} * var(--short))` : undefined,
            boxShadow: k ? `0 0 0 max(1px, calc(${k.width} * var(--short))) ${k.color}` : undefined,
          }}
        >
          <XfImg item={item} src={src} />
        </div>
        {b.text && fit.text && <BorderTextLine text={fit.text} t={b.text} box={box.content} ratio={ratio} />}
      </div>
    );
  }
  const r = rect ?? defaultCrop(item.width, item.height, ratio);
  return (
    <div className="slide-render">
      <XfImg item={item} src={src} style={{ width: `${100 / r.w}%`, height: `${100 / r.h}%`, left: `${(-r.x / r.w) * 100}%`, top: `${(-r.y / r.h) * 100}%` }} />
    </div>
  );
}
