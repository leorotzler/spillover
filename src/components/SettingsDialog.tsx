import { useState } from "react";
import { LAYOUT_LABELS } from "../border";
import { ratioLabel } from "../crop";
import { allPresets, useStore } from "../store";
import type { Theme } from "../types";

const THEMES: Theme[] = ["system", "dark", "light"];

export function SettingsDialog() {
  const open = useStore((s) => s.settingsOpen);
  const settings = useStore((s) => s.settings);
  const { update, setSettingsOpen } = useStore.getState();
  const [draft, setDraft] = useState({ name: "", width: 1080, height: 1920 });
  if (!open) return null;

  const presets = allPresets(settings);
  const addPreset = () => {
    const w = Math.round(draft.width);
    const h = Math.round(draft.height);
    if (!(w > 0 && h > 0 && w <= 10000 && h <= 10000)) return;
    const name = draft.name.trim() || `${ratioLabel({ width: w, height: h })} ${w}×${h}`;
    update({ customPresets: [...settings.customPresets, { id: `c-${Date.now().toString(36)}`, name, width: w, height: h }] });
    setDraft({ name: "", width: 1080, height: 1920 });
  };
  const removePreset = (id: string) =>
    update({
      customPresets: settings.customPresets.filter((p) => p.id !== id),
      defaultPresetId: settings.defaultPresetId === id ? "ig-4x5" : settings.defaultPresetId,
    });

  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && setSettingsOpen(false)}>
      <div className="modal" role="dialog" aria-label="Settings">
        <div className="panel-title">
          <h2>
            Settings <span className="muted small app-version">Spillover v{__APP_VERSION__}</span>
          </h2>
          <button className="icon" onClick={() => setSettingsOpen(false)} title="Close (Esc)">
            ✕
          </button>
        </div>

        <div className="modal-grid">
          <div className="field">
            <span className="label">Appearance</span>
            <div className="seg">
              {THEMES.map((t) => (
                <button key={t} className={settings.theme === t ? "on" : ""} onClick={() => update({ theme: t })}>
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="label">Color</span>
            <label className="check">
              <input type="checkbox" checked={settings.srgb} onChange={(e) => update({ srgb: e.target.checked })} />
              <span>Convert to sRGB</span>
            </label>
            <span className="hint">iPhone photos are Display P3. Instagram expects sRGB, so P3 and Adobe RGB colors are converted to look the same after upload.</span>
          </div>

          <div className="field">
            <span className="label">Import</span>
            <label className="check">
              <input type="checkbox" checked={settings.recursive} onChange={(e) => update({ recursive: e.target.checked })} />
              <span>Include subfolders when opening a folder</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={settings.fitByDefault} onChange={(e) => update({ fitByDefault: e.target.checked })} />
              <span>New slides use Fit + border</span>
            </label>
          </div>

          <div className="field">
            <span className="label">Presentation</span>
            <label className="check">
              <input type="color" value={settings.presentBg} onChange={(e) => update({ presentBg: e.target.value })} aria-label="Background color" />
              <span>Background color</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={settings.presentFade} onChange={(e) => update({ presentFade: e.target.checked })} />
              <span>Crossfade between slides</span>
            </label>
          </div>

          <div className="field">
            <span className="label">Default size for new sets</span>
            <select value={settings.defaultPresetId} onChange={(e) => update({ defaultPresetId: e.target.value })}>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.width}×{p.height}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <span className="label">Sizes</span>
          <div className="preset-table">
            {presets.map((p) => (
              <div key={p.id} className="preset-row">
                <span className="ratio-shape sm" style={{ aspectRatio: String(p.width / p.height) }} />
                <span className="grow">{p.name}</span>
                <span className="muted">{ratioLabel(p)}</span>
                <span className="muted">
                  {p.width}×{p.height}
                </span>
                {p.builtin ? (
                  <span className="tag">built-in</span>
                ) : (
                  <button className="sm icon" onClick={() => removePreset(p.id)} title="Delete">
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="row add-preset">
            <input className="grow" placeholder="Name (e.g. Story 9:16)" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input type="number" min={1} value={draft.width} onChange={(e) => setDraft({ ...draft, width: +e.target.value })} aria-label="Width" />
            <span className="muted">×</span>
            <input type="number" min={1} value={draft.height} onChange={(e) => setDraft({ ...draft, height: +e.target.value })} aria-label="Height" />
            <button className="accent" onClick={addPreset}>
              Add
            </button>
          </div>
        </div>

        <div className="field">
          <span className="label">Border styles</span>
          {settings.borderStyles.length === 0 ? (
            <span className="hint">None yet. Use “+ Save style” under Border in a set to save one.</span>
          ) : (
            <div className="preset-table">
              {settings.borderStyles.map((b) => (
                <div key={b.id} className="preset-row">
                  <span className="chip-dot" style={{ background: b.border.color }} />
                  <input
                    className="grow plain"
                    value={b.name}
                    onChange={(e) => update({ borderStyles: settings.borderStyles.map((x) => (x.id === b.id ? { ...x, name: e.target.value } : x)) })}
                    aria-label="Style name"
                  />
                  <span className="muted">{LAYOUT_LABELS[b.border.layout]}</span>
                  <button className="sm icon" onClick={() => update({ borderStyles: settings.borderStyles.filter((x) => x.id !== b.id) })} title="Delete style">
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
