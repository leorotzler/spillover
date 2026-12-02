import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { presetById, ratioLabel } from "../crop";
import { SET_LIST, beginDrag, useDrag } from "../drag";
import { outputCount } from "../export";
import { allPresets, useStore } from "../store";
import { CAROUSEL_LIMIT, type PostSet, type SetKind } from "../types";

const KIND_ICON: Record<SetKind, string> = { carousel: "▤", singles: "▦", panorama: "▬" };

/** Delete a set, asking first if it has slides. */
export async function confirmDeleteSet(set: PostSet) {
  if (set.slides.length) {
    const ok = await ask(`Delete “${set.name}” and its ${set.slides.length} slide${set.slides.length > 1 ? "s" : ""}? Your image files are not touched.`, {
      title: "Delete set",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
  }
  useStore.getState().deleteSet(set.id);
}

export function SetList() {
  const sets = useStore((s) => s.sets);
  const currentSetId = useStore((s) => s.currentSetId);
  const settings = useStore((s) => s.settings);
  const drag = useDrag((s) => s.drag);
  const target = useDrag((s) => s.target);
  const { selectSet, newSet, renameSet, duplicateSet } = useStore.getState();
  const presets = allPresets(settings);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  // Close the context menu on outside click, Esc, scroll or resize.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", close);
    };
  }, [menu]);

  const dropSet = drag && drag.kind !== "set" ? target?.setId : undefined;
  const insertAt = drag?.kind === "set" && target?.setId === SET_LIST ? target.index : -1;
  const menuSet = menu && sets.find((s) => s.id === menu.id);

  return (
    <section className="sets">
      <div className="section-head">
        <h3>Sets</h3>
      </div>
      <div className="set-list" data-set-list>
        {sets.map((s, i) => {
          const p = presetById(presets, s.presetId);
          const n = outputCount(s);
          const over = s.kind === "carousel" && s.slides.length > CAROUSEL_LIMIT;
          const moving = drag?.kind === "set" && drag.from === i;
          if (editing === s.id) {
            return (
              <div key={s.id} className="set-row active" data-set-index={i}>
                <span className="set-icon">{KIND_ICON[s.kind]}</span>
                <input
                  className="set-rename"
                  autoFocus
                  defaultValue={s.name}
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => {
                    if (e.target.value.trim()) renameSet(s.id, e.target.value.trim());
                    setEditing(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setEditing(null);
                  }}
                />
              </div>
            );
          }
          return (
            <button
              key={s.id}
              data-drop-set={s.id}
              data-set-index={i}
              className={`set-row ${s.id === currentSetId ? "active" : ""} ${dropSet === s.id ? "drop" : ""} ${moving ? "ghosted" : ""} ${insertAt === i ? "insert" : ""}`}
              onPointerDown={(e) => beginDrag(e, () => ({ kind: "set", from: i }), undefined, () => selectSet(s.id))}
              onDoubleClick={() => setEditing(s.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                selectSet(s.id);
                setMenu({ x: e.clientX, y: e.clientY, id: s.id });
              }}
              title="Drag to reorder · double-click to rename · right-click for more"
            >
              <span className="set-icon">{KIND_ICON[s.kind]}</span>
              <span className="set-name">{s.name}</span>
              <span className="set-meta">
                {s.kind === "singles" ? "mixed" : ratioLabel(p)} · <b className={over ? "warn" : ""}>{n}</b>
              </span>
            </button>
          );
        })}
        {insertAt === sets.length && <div className="set-insert-end" />}
      </div>
      <div className="new-set">
        <button className="sm" onClick={() => newSet("carousel")}>
          + Carousel
        </button>
        <button className="sm" onClick={() => newSet("singles")}>
          + Posts
        </button>
        <button className="sm" onClick={() => newSet("panorama")}>
          + Panorama
        </button>
      </div>

      {menu && menuSet && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} role="menu">
          <button role="menuitem" onClick={() => (setEditing(menuSet.id), setMenu(null))}>
            Rename
          </button>
          <button role="menuitem" onClick={() => (duplicateSet(menuSet.id), setMenu(null))}>
            Duplicate
          </button>
          <div className="ctx-sep" />
          <button role="menuitem" className="danger" onClick={() => (setMenu(null), confirmDeleteSet(menuSet))}>
            Delete set
          </button>
        </div>
      )}
    </section>
  );
}
