import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import * as api from "../api";
import { DEFAULT_FILM_FRAME, LAYOUT_LABELS, lightness, rgbToHex, sidesOf } from "../border";
import { DEFAULT_TEXT, TEXT_TOKENS, TOKEN_HINTS } from "../meta";
import type { Border, BorderLayout, BorderText, FilmFrame } from "../types";

const LAYOUTS: BorderLayout[] = ["uniform", "gallery", "polaroid", "custom"];
const SWATCHES = ["#ffffff", "#f2efe9", "#1a1a1a", "#000000"];
const ALIGN = [0, 0.5, 1];
/** Keyline widths are shown in pixels at a 1080 px short side. */
const PX = 1080;

/** Eyedropper mode: the next click on the fit preview picks a color for this target. */
export const usePicker = create<{ target: { setId: string; slideId?: string } | null }>(() => ({ target: null }));

const paletteCache = new Map<string, Promise<api.Palette>>();
function usePalette(path: string | undefined, enabled: boolean) {
  const [pal, setPal] = useState<api.Palette | null>(null);
  useEffect(() => {
    setPal(null);
    if (!path || !enabled) return;
    let p = paletteCache.get(path);
    if (!p) {
      p = api.imageColors(path);
      paletteCache.set(path, p);
      p.catch(() => paletteCache.delete(path));
    }
    let live = true;
    p.then((v) => live && setPal(v)).catch(() => {});
    return () => {
      live = false;
    };
  }, [path, enabled]);
  return pal;
}

/** Template input with token buttons that insert at the cursor. */
function TemplateInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const insert = (token: string) => {
    const el = ref.current;
    const tok = `{${token}}`;
    const [s0, s1] = el && document.activeElement === el ? [el.selectionStart ?? value.length, el.selectionEnd ?? value.length] : [value.length, value.length];
    const before = value.slice(0, s0);
    const glue = s0 === value.length && before.trim() && !/[\s·]$/.test(before) ? " · " : "";
    onChange(before + glue + tok + value.slice(s1));
    requestAnimationFrame(() => {
      el?.focus();
      const p = s0 + glue.length + tok.length;
      el?.setSelectionRange(p, p);
    });
  };
  return (
    <>
      <input ref={ref} className="mono-input" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={placeholder} />
      <div className="row wrap tokens">
        {TEXT_TOKENS.map((k) => (
          <button key={k} className="token" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(k)} title={TOKEN_HINTS[k]}>
            {`{${k}}`}
          </button>
        ))}
      </div>
    </>
  );
}

/** 35mm film strip around the photo: edge-print name, frame number, colors, marks. */
function FilmControls({ b, onChange }: { b: Border; onChange: (patch: Partial<Border>) => void }) {
  const f = b.film;
  const set = (p: Partial<FilmFrame>) => onChange({ film: { ...(f ?? DEFAULT_FILM_FRAME), ...p } });
  const swatches = (key: "ink" | "rebate", colors: string[]) => (
    <div className="row">
      {colors.map((c) => (
        <button key={c} className={`swatch sm ${f![key].toLowerCase() === c ? "on" : ""}`} style={{ background: c }} onClick={() => set({ [key]: c })} title={c} />
      ))}
      <label className="swatch sm custom">
        <input type="color" value={f![key]} onChange={(e) => set({ [key]: e.target.value })} />
      </label>
    </div>
  );
  return (
    <details className="more" open={!!f}>
      <summary>Film frame (35mm)</summary>
      <label className="check">
        <input type="checkbox" checked={!!f} onChange={(e) => onChange({ film: e.target.checked ? { ...DEFAULT_FILM_FRAME } : null })} />
        <span>Film strip around the photo</span>
      </label>
      {f && (
        <>
          <span className="label">Edge print</span>
          <TemplateInput value={f.label} onChange={(label) => set({ label })} placeholder="{film}" />
          <span className="label">Frame number</span>
          <input className="mono-input" value={f.frame} onChange={(e) => set({ frame: e.target.value })} spellCheck={false} placeholder="{n}" />
          <span className="label">Print color</span>
          {swatches("ink", ["#f2a03d", "#e8c547", "#ffffff"])}
          <span className="label">Film base</span>
          {swatches("rebate", ["#16120f", "#000000", "#2a1a10"])}
          <span className="label">
            Realism <b>{Math.round(f.realism * 100)}%</b>
          </span>
          <input type="range" min={0} max={100} value={Math.round(f.realism * 100)} onChange={(e) => set({ realism: +e.target.value / 100 })} title="Clean drawing → scanned film: soft glowing print, grain, soft frame edge" />
          <label className="check">
            <input type="checkbox" checked={f.backlit} onChange={(e) => set({ backlit: e.target.checked })} />
            <span>Backlit holes (scanner light)</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={f.marks} onChange={(e) => set({ marks: e.target.checked })} />
            <span>Edge marks (barcode)</span>
          </label>
          <div className="hint">The name comes from Shot on → Film. {"{n}"} numbers each slide. Holes show the border color; backlit brightens it like scanner light.</div>
        </>
      )}
    </details>
  );
}

/** Text line in the border: template with tokens, position, size, color. */
function TextControls({ b, onChange }: { b: Border; onChange: (patch: Partial<Border>) => void }) {
  const t = b.text;
  const set = (p: Partial<BorderText>) => onChange({ text: { ...(t ?? DEFAULT_TEXT), ...p } });
  return (
    <details className="more" open={!!t}>
      <summary>Text in the border</summary>
      <label className="check">
        <input type="checkbox" checked={!!t} onChange={(e) => onChange({ text: e.target.checked ? { ...DEFAULT_TEXT, color: lightness(b.color) > 0.5 ? "#000000" : "#ffffff" } : null })} />
        <span>Show text (film, camera, …)</span>
      </label>
      {t && (
        <>
          <TemplateInput value={t.template} onChange={(template) => set({ template })} placeholder="{film} · {camera}" />
          <div className="row">
            <div className="seg grow">
              <button className={!t.top ? "on" : ""} onClick={() => set({ top: false })}>
                Below
              </button>
              <button className={t.top ? "on" : ""} onClick={() => set({ top: true })}>
                Above
              </button>
            </div>
            <div className="seg grow">
              {[0, 0.5, 1].map((a) => (
                <button key={a} className={t.align === a ? "on" : ""} onClick={() => set({ align: a })} title={["Left", "Center", "Right"][a * 2]}>
                  {["⇤", "↔", "⇥"][a * 2]}
                </button>
              ))}
            </div>
          </div>
          <span className="label">
            Size <b>{Math.round(t.size * PX)} px</b>
          </span>
          <div className="row">
            <input className="grow" type="range" min={10} max={60} value={Math.round(t.size * PX)} onChange={(e) => set({ size: +e.target.value / PX })} />
            {["#000000", "#ffffff"].map((c) => (
              <button key={c} className={`swatch sm ${t.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => set({ color: c })} />
            ))}
            <label className="swatch sm custom">
              <input type="color" value={t.color} onChange={(e) => set({ color: e.target.value })} />
            </label>
          </div>
          <span className="hint">Shrinks to fit thin borders. Empty fields are skipped with their separator.</span>
        </>
      )}
    </details>
  );
}

/** Small diagram of a border layout. */
function LayoutIcon({ border }: { border: Border }) {
  const [t, r, b, l] = sidesOf({ ...border, padding: 0.14, sides: border.layout === "custom" ? border.sides : { t: 0.14, r: 0.14, b: 0.14, l: 0.14 } });
  return (
    <span className="layout-icon">
      <span style={{ top: `${t * 100}%`, right: `${r * 100}%`, bottom: `${Math.min(b, 0.6) * 100}%`, left: `${l * 100}%` }} />
    </span>
  );
}

interface Props {
  border: Border;
  onChange: (patch: Partial<Border>) => void;
  /** Preview image of the current slide, for colors from the photo. */
  previewPath?: string;
  /** Where the eyedropper applies its color. Undefined = eyedropper unavailable. */
  pickTarget?: { setId: string; slideId?: string };
  /** Set-level controls (equal size) are shown. */
  setLevel?: boolean;
}

export function BorderControls({ border: b, onChange, previewPath, pickTarget, setLevel }: Props) {
  const [showPalette, setShowPalette] = useState(false);
  const pal = usePalette(previewPath, showPalette);
  const picking = usePicker((s) => s.target);
  const isPicking = !!picking && !!pickTarget && picking.setId === pickTarget.setId && picking.slideId === pickTarget.slideId;

  const colorBtn = (c: string, title?: string) => (
    <button key={c + (title ?? "")} className={`swatch ${b.color.toLowerCase() === c.toLowerCase() ? "on" : ""}`} style={{ background: c }} onClick={() => onChange({ color: c })} title={title ?? c} />
  );
  const palColors = pal ? [["average", pal.average], ["darkest", pal.dark], ["lightest", pal.light], ...pal.dominant.map((d, i) => [`dominant ${i + 1}`, d] as const)] : [];

  return (
    <div className="border-controls">
      <div className="layout-row">
        {LAYOUTS.map((l) => (
          <button key={l} className={`layout-btn ${b.layout === l ? "on" : ""}`} onClick={() => onChange(l === "custom" && b.layout !== "custom" ? { layout: l, sides: { t: sidesOf(b)[0], r: sidesOf(b)[1], b: sidesOf(b)[2], l: sidesOf(b)[3] } } : { layout: l })} title={LAYOUT_LABELS[l]}>
            <LayoutIcon border={{ ...b, layout: l }} />
            <small>{LAYOUT_LABELS[l]}</small>
          </button>
        ))}
      </div>

      {b.layout === "custom" ? (
        <div className="sides">
          {(["t", "r", "b", "l"] as const).map((k) => (
            <label key={k} className="side">
              <span>{{ t: "Top", r: "Right", b: "Bottom", l: "Left" }[k]}</span>
              <input type="range" min={0} max={30} step={0.5} value={b.sides[k] * 100} onChange={(e) => onChange({ sides: { ...b.sides, [k]: +e.target.value / 100 } })} />
              <b>{(b.sides[k] * 100).toFixed(1).replace(/\.0$/, "")}%</b>
            </label>
          ))}
        </div>
      ) : (
        <div className="field">
          <span className="label">
            Width <b>{(b.padding * 100).toFixed(1).replace(/\.0$/, "")}%</b>
          </span>
          <input type="range" min={0} max={20} step={0.5} value={b.padding * 100} onChange={(e) => onChange({ padding: +e.target.value / 100 })} />
        </div>
      )}

      <div className="field">
        <span className="label">Color</span>
        <div className="row wrap">
          {SWATCHES.map((c) => colorBtn(c))}
          <label className="swatch custom" title="Custom color">
            <input type="color" value={b.color} onChange={(e) => onChange({ color: e.target.value })} />
          </label>
          <button
            className={`swatch tool ${isPicking ? "on" : ""}`}
            disabled={!pickTarget}
            title={pickTarget ? "Pick a color from the photo (click the preview)" : "Switch the slide to Fit to pick from the photo"}
            onClick={() => usePicker.setState({ target: isPicking ? null : pickTarget! })}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m2 22 1-1h3l9-9M3 21v-3l9-9M15 6l3.4-3.4a2.1 2.1 0 0 1 3 3L18 9l.4.4a2.1 2.1 0 0 1-3 3l-6.8-6.8a2.1 2.1 0 0 1 3-3z" />
            </svg>
          </button>
          <button className={`swatch tool ${showPalette ? "on" : ""}`} disabled={!previewPath} onClick={() => setShowPalette((v) => !v)} title="Colors from this photo">
            ◐
          </button>
        </div>
        {isPicking && <span className="hint accent-ink">Click the photo to pick a color · Esc to cancel</span>}
        {showPalette && (
          <div className="row wrap palette">{pal ? palColors.map(([name, c]) => colorBtn(rgbToHex(c as api.Rgb), `${name} ${rgbToHex(c as api.Rgb)}`)) : <span className="hint">Reading colors…</span>}</div>
        )}
      </div>

      <div className="field">
        <span className="label">Photo position</span>
        <div className="row">
          <div className="align-pad">
            {ALIGN.map((y) =>
              ALIGN.map((x) => (
                <button key={`${x}-${y}`} className={b.align.x === x && b.align.y === y ? "on" : ""} onClick={() => onChange({ align: { x, y } })} title={`${["left", "center", "right"][x * 2]} · ${["top", "middle", "bottom"][y * 2]}`} />
              )),
            )}
          </div>
          <span className="hint">Moves the photo inside the free space. With Gallery/Polaroid it mostly matters when the photo doesn't fill the width.</span>
        </div>
      </div>

      <details className="more" open={!!b.keyline || b.radius > 0}>
        <summary>Keyline &amp; corners</summary>
        <label className="check">
          <input
            type="checkbox"
            checked={!!b.keyline}
            onChange={(e) => onChange({ keyline: e.target.checked ? { width: 2 / PX, color: lightness(b.color) > 0.5 ? "#000000" : "#ffffff" } : null })}
          />
          <span>Keyline around the photo</span>
        </label>
        {b.keyline && (
          <>
            <span className="label">
              Line <b>{Math.round(b.keyline.width * PX)} px</b>
            </span>
            <div className="row">
              <input type="range" min={1} max={12} value={Math.round(b.keyline.width * PX)} onChange={(e) => onChange({ keyline: { ...b.keyline!, width: +e.target.value / PX } })} />
              {["#000000", "#ffffff"].map((c) => (
                <button key={c} className={`swatch sm ${b.keyline!.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => onChange({ keyline: { ...b.keyline!, color: c } })} />
              ))}
              <label className="swatch sm custom">
                <input type="color" value={b.keyline.color} onChange={(e) => onChange({ keyline: { ...b.keyline!, color: e.target.value } })} />
              </label>
            </div>
          </>
        )}
        <span className="label">
          Rounded corners <b>{Math.round(b.radius * PX)} px</b>
        </span>
        <input type="range" min={0} max={60} value={Math.round(b.radius * PX)} onChange={(e) => onChange({ radius: +e.target.value / PX })} />
      </details>

      <FilmControls b={b} onChange={onChange} />

      <TextControls b={b} onChange={onChange} />

      {setLevel && (
        <label className="check" title="Every photo is shown with the same long edge, like prints of the same size">
          <input type="checkbox" checked={b.equalSize} onChange={(e) => onChange({ equalSize: e.target.checked })} />
          <span>Same photo size on every slide</span>
        </label>
      )}
    </div>
  );
}
