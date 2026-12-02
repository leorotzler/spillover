import { create } from "zustand";
import { useStore } from "./store";

/**
 * Pointer-based drag & drop. HTML5 drag events don't fire inside the Tauri webview on Windows
 * while native file drops are enabled, so library → set and slide reordering use pointer events.
 */
export type DragKind = { kind: "library"; paths: string[] } | { kind: "slide"; setId: string; from: number };

interface DragState {
  drag: DragKind | null;
  x: number;
  y: number;
  /** Where a drop would land: a set and an insert index. */
  target: { setId: string; index: number } | null;
  thumb?: string;
}

export const useDrag = create<DragState>(() => ({ drag: null, x: 0, y: 0, target: null }));

const THRESHOLD = 6;

/** Find the drop target under the pointer: a slide strip (with insert index) or a set in the list. */
function hitTest(x: number, y: number): DragState["target"] {
  const el = document.elementFromPoint(x, y);
  const strip = el?.closest<HTMLElement>("[data-strip-set]");
  if (strip) {
    const setId = strip.dataset.stripSet!;
    const tiles = [...strip.querySelectorAll<HTMLElement>("[data-index]")];
    let index = tiles.length;
    for (const t of tiles) {
      const b = t.getBoundingClientRect();
      if (x < b.left + b.width / 2) {
        index = Number(t.dataset.index);
        break;
      }
    }
    return { setId, index };
  }
  const setRow = el?.closest<HTMLElement>("[data-drop-set]");
  if (setRow) {
    const setId = setRow.dataset.dropSet!;
    const set = useStore.getState().sets.find((s) => s.id === setId);
    return { setId, index: set?.slides.length ?? 0 };
  }
  return null;
}

/** Call from onPointerDown. `onClick` runs instead if the pointer barely moves. */
export function beginDrag(e: React.PointerEvent, make: () => DragKind, thumb?: string, onClick?: () => void) {
  if (e.button !== 0) return;
  const sx = e.clientX;
  const sy = e.clientY;
  let started = false;

  const move = (ev: PointerEvent) => {
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < THRESHOLD) return;
      started = true;
      document.body.classList.add("dragging");
      useDrag.setState({ drag: make(), thumb });
    }
    useDrag.setState({ x: ev.clientX, y: ev.clientY, target: hitTest(ev.clientX, ev.clientY) });
  };

  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    document.body.classList.remove("dragging");
    if (!started) {
      onClick?.();
      return;
    }
    const { drag, target } = useDrag.getState();
    useDrag.setState({ drag: null, target: null });
    if (!drag || !target) return;
    const st = useStore.getState();
    if (drag.kind === "library") {
      st.addSlides(target.setId, drag.paths, target.index);
    } else if (drag.setId === target.setId) {
      st.moveSlide(drag.setId, drag.from, target.index > drag.from ? target.index - 1 : target.index);
    } else {
      // Dragging a slide onto another set copies it there.
      const src = st.sets.find((s) => s.id === drag.setId)?.slides[drag.from];
      if (src) st.addSlides(target.setId, [src.path], target.index);
    }
  };

  const cancel = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    document.body.classList.remove("dragging");
    useDrag.setState({ drag: null, target: null });
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
}
