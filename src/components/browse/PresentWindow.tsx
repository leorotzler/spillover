import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { fileSrc } from "../../api";
import { EV_KEY, EV_READY, EV_SHOW, type ShowMsg } from "../../present";
import { FitImg } from "./FitImg";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "../../App.css";

const FADE_MS = 260;
const CURSOR_IDLE_MS = 1500;

/** The fullscreen audience window: shows what the main window sends, sends key presses back. */
export function PresentWindow() {
  const [cur, setCur] = useState<ShowMsg | null>(null);
  const [prev, setPrev] = useState<ShowMsg | null>(null);
  const [idle, setIdle] = useState(false);
  const shown = useRef<ShowMsg | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const un = listen<ShowMsg>(EV_SHOW, async (e) => {
      const m = e.payload;
      const id = ++seq.current;
      // Decode before swapping so the new slide never flashes in half-loaded.
      if (m.src && !m.blank) {
        const img = new Image();
        img.src = fileSrc(m.src)!;
        await img.decode().catch(() => {});
      }
      if (id !== seq.current) return; // a newer slide arrived meanwhile
      const before = shown.current;
      shown.current = m;
      const changed = !before || before.slide !== m.slide || before.blank !== m.blank;
      setPrev(changed && m.fade ? before : null);
      setCur(m);
    });
    emitTo("main", EV_READY).catch(() => {});
    return () => {
      un.then((f) => f());
    };
  }, []);

  // Drop the outgoing layer once the crossfade is over.
  useEffect(() => {
    if (!prev) return;
    const t = window.setTimeout(() => setPrev(null), FADE_MS + 40);
    return () => clearTimeout(t);
  }, [prev]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      emitTo("main", EV_KEY, { key: e.key }).catch(() => {});
    };
    const onMenu = (e: MouseEvent) => e.preventDefault();
    let t: number | undefined;
    const onMove = () => {
      setIdle(false);
      clearTimeout(t);
      t = window.setTimeout(() => setIdle(true), CURSOR_IDLE_MS);
    };
    // Click = next, like a slide show.
    const onClick = (e: MouseEvent) => emitTo("main", EV_KEY, { key: e.button === 0 ? "ArrowRight" : "ArrowLeft" }).catch(() => {});
    window.addEventListener("keydown", onKey);
    window.addEventListener("contextmenu", onMenu);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onClick);
    onMove();
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onClick);
      clearTimeout(t);
    };
  }, []);

  const bg = cur?.bg ?? "#ffffff";
  return (
    <div className={`present-window ${idle ? "idle" : ""}`} style={{ background: bg }}>
      {prev && !prev.blank && <Layer m={prev} key={`p${prev.slide}`} out={!cur || cur.blank} />}
      {cur && !cur.blank && <Layer m={cur} key={`c${cur.slide}`} fade={!!prev} />}
    </div>
  );
}

/** The incoming slide fades in over the outgoing one; going blank fades the old slide out. */
function Layer({ m, fade = false, out = false }: { m: ShowMsg; fade?: boolean; out?: boolean }) {
  return (
    <div className={`present-layer ${fade ? "fade-in" : ""} ${out ? "fade-out" : ""}`} style={{ animationDuration: `${FADE_MS}ms` }}>
      <FitImg src={m.src} w={m.w} h={m.h} rotate={m.rotate} />
    </div>
  );
}
