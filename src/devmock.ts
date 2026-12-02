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
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  // Sample "paths" are already URLs.
  (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string } }).__TAURI_INTERNALS__.convertFileSrc = (p) => p;
}
