/**
 * Dev-only: fake Tauri backend so the UI can be developed and checked in a plain browser
 * (`npm run dev`, open http://localhost:1420). Never loaded inside the real app or in builds.
 */
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

const SAMPLES: [string, number, number][] = [
  ["beach_portrait.jpg", 1200, 1600],
  ["forest_portrait.jpg", 1200, 1600],
  ["city_portrait.jpg", 1125, 1500],
  ["lake_landscape.jpg", 1600, 1067],
  ["dunes_landscape.jpg", 1600, 900],
  ["cafe_square.jpg", 1400, 1400],
  ["mountains_pano.jpg", 3600, 1000],
  ["logo_alpha.png", 1000, 1000],
];
const url = (name: string) => `${location.origin}/dev-samples/${name}`;

type Chan<T> = { onmessage: (m: T) => void };

// Browse: the samples plus two fake RAW files (shown with a sample as their "embedded preview").
const RAWS: [string, string][] = [
  ["DSCF0001.RAF", "lake_landscape.jpg"],
  ["IMG_0420.CR3", "forest_portrait.jpg"],
];
const dims = new Map(SAMPLES.map(([n, w, h]) => [url(n), [w, h] as const]));
for (const [raw, src] of RAWS) dims.set(url(raw), dims.get(url(src))!);
const rawSrc = new Map(RAWS.map(([raw, src]) => [url(raw), url(src)]));
let renderChan: Chan<unknown> | null = null;
const laneTimers: Record<string, number[]> = { thumb: [], display: [] };
let presentWin: Window | null = null;
/** A presentation tab opened by hand (`/?window=presentation`) said hello: use it instead of a popup. */
let presentTab = false;

export function installMock() {
  mockWindows("main");
  mockIPC(
    async (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "load_settings":
          return JSON.parse(localStorage.getItem("spillover-dev-settings") ?? "null");
        case "save_settings":
          localStorage.setItem("spillover-dev-settings", JSON.stringify(a.settings));
          return null;
        case "scan_paths":
          return SAMPLES.map(([name, width, height], i) => ({
            path: url(name),
            name,
            width,
            height,
            bytes: 1,
            exif: i % 2 ? null : { camera: "FUJIFILM X100V", lens: null, focal: "23mm", fNumber: "f/2.8", shutter: "1/250s", iso: 160, date: "2024-06-0" + (i + 1) },
          }));
        case "generate_previews": {
          const ch = a.onEvent as Chan<unknown>;
          (a.paths as string[]).forEach((p, i) => setTimeout(() => ch.onmessage({ path: p, thumb: p, preview: p }), 80 * i));
          return null;
        }
        case "export": {
          const req = a.req as { jobs: { path: string; names: string[] }[] };
          const ch = a.onProgress as Chan<unknown>;
          req.jobs.forEach((j, i) => setTimeout(() => ch.onmessage({ done: i + 1, total: req.jobs.length, path: j.path, outputs: j.names }), 60 * i));
          console.log("[mock export]", req);
          await new Promise((r) => setTimeout(r, 60 * req.jobs.length + 20));
          return { total: req.jobs.length, succeeded: req.jobs.length, failed: 0, files: req.jobs.reduce((n, j) => n + j.names.length, 0), cancelled: false, millis: 420, firstOutput: null, outputs: req.jobs.flatMap((j) => j.names.map((n) => `C:/out/${n}.jpg`)) };
        }
        case "plugin:dialog|open":
          return (a.options as { directory?: boolean })?.directory ? "C:/dev/folder" : SAMPLES.map(([n]) => url(n));
        case "image_colors":
          return { average: [120, 130, 110], dark: [30, 32, 28], light: [245, 236, 200], dominant: [[96, 140, 90], [240, 200, 150], [60, 90, 70]] };
        case "share_start":
          return {
            url: "http://192.168.1.23:52011/0123456789abcdef0123456789abcdef/",
            seconds: 900,
            qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" width="240" height="240"><rect width="21" height="21" fill="#fff"/><path d="M1 1h7v7H1zM13 1h7v7h-7zM1 13h7v7H1zM10 10h2v2h-2z" fill="#000"/></svg>',
          };
        case "share_stop":
          return null;
        case "write_text_file":
          console.log("[mock write_text_file]", a);
          return `${a.outDir}/${a.subdir ?? ""}/${a.name}.txt`;
        case "pick_color":
          return [Math.round(255 * (a.x as number)), 140, Math.round(255 * (a.y as number))];
        case "plugin:dialog|ask":
          return true;
        case "browse_scan": {
          const dir = String(a.dir);
          if (/\.(jpe?g|png|webp|tiff?|raf|cr3)$/i.test(dir)) throw new Error("not a folder");
          return {
            entries: [...SAMPLES.map(([n]) => [n, false] as const), ...RAWS.map(([n]) => [n, true] as const)].map(([name, raw], i) => ({ path: url(name), name, bytes: 1, mtime: 1_700_000_000_000 + i * 86_400_000, raw })),
            folders: [{ name: "day 2", path: `${dir}/day 2` }],
          };
        }
        case "browse_state_load":
          return JSON.parse(localStorage.getItem(`spillover-dev-browse:${a.dir}`) ?? "null");
        case "browse_state_save":
          localStorage.setItem(`spillover-dev-browse:${a.dir}`, JSON.stringify(a.state));
          return null;
        case "browse_subscribe":
          renderChan = a.onEvent as Chan<unknown>;
          return null;
        case "browse_request": {
          const lane = a.lane as string;
          laneTimers[lane].forEach(clearTimeout);
          laneTimers[lane] = (a.paths as string[]).map((p, i) =>
            window.setTimeout(() => {
              const [w, h] = dims.get(p) ?? [1000, 1000];
              const s = Math.min(1, (a.maxEdge as number) / Math.max(w, h));
              renderChan?.onmessage({ path: p, lane, src: rawSrc.get(p) ?? p, width: Math.round(w * s), height: Math.round(h * s) });
            }, 25 * i + (lane === "display" ? 120 : 0)),
          );
          return null;
        }
        case "monitors":
          return [
            { name: "Built-in display", x: 0, y: 0, width: 2880, height: 1800, scale: 2, primary: true },
            { name: "Projector", x: 2880, y: 0, width: 1920, height: 1080, scale: 1, primary: false },
          ];
        case "present_open":
          if (!presentTab && (!presentWin || presentWin.closed)) presentWin = window.open(`${location.origin}/?window=presentation`, "spillover-presentation", "popup,width=960,height=540");
          return null;
        case "present_close":
          presentWin?.close();
          presentWin = null;
          return null;
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  // Sample "paths" are already URLs.
  const internals = (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string; invoke: (cmd: string, args?: unknown, o?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  internals.convertFileSrc = (p) => p;
  // The mock drops `emitTo`; carry it between the main and presentation browser windows instead.
  const bus = new BroadcastChannel("spillover-dev-events");
  const invoke = internals.invoke;
  internals.invoke = (cmd, args, o) => {
    if (cmd === "plugin:event|emit_to") {
      const { event, payload } = args as { event: string; payload: unknown };
      bus.postMessage({ event, payload });
      return Promise.resolve(null);
    }
    return invoke(cmd, args, o);
  };
  bus.onmessage = async (m) => {
    if (m.data.event === "present:ready") presentTab = true;
    (await import("@tauri-apps/api/event")).emit(m.data.event, m.data.payload);
  };
}
