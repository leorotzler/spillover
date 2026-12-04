# CLAUDE.md

Guidance for Claude (and humans) working in this repository.

> **Keep this file current.** If a change makes anything here outdated (new or renamed files, commands, data model fields, conventions, dependencies, version pins), update this file in the same change.

## What it is

**Spillover** is a desktop app (Windows + macOS) for preparing images for Instagram. You import photos, arrange them in **sets**, frame each image, preview the result as Instagram would show it, and export files at exact Instagram pixel sizes.

Set kinds:
- **Carousel**: ordered slides, max 20 (`CAROUSEL_LIMIT`), all sharing one ratio (Instagram crops every slide to the first slide's ratio). Exported as numbered files.
- **Posts** (`kind: "singles"`): independent single images; each may use its own size.
- **Panorama**: one wide image cropped to `N·W : H` and cut into N seamless W×H slides.

Per slide: **crop** (movable/zoomable box locked to the ratio) or **fit + border** (whole image on a colored border). Borders have layouts (Even / Gallery / Polaroid / Custom sides), an optional 35mm film strip (rebate, sprocket holes, edge print `{film}` / frame `{n}`; vertical for portrait photos), photo position, keyline, rounded corners, "same photo size on every slide", color from swatches / eyedropper / photo palette, per-slide override, and saved styles (`settings.borderStyles`).
Border text: one line above/below the photo from a template with tokens (`TEXT_TOKENS` in `meta.ts`: {film} {camera} {lens} {focal} {f} {shutter} {iso} {date} {notes} {handle} {n} {set} {name}), drawn in Rust with the embedded JetBrains Mono. "Shot on" info (film stock, camera, lens, notes) per set with per-slide override; camera/lens fall back to EXIF read at import. Caption with 2,200-char / 30-hashtag counters, alt text per slide, optional caption.txt on export.
Send to phone: after an export, a QR code opens a temporary read-only page on the local network with the exported files and caption (15 min, random token, stops when the dialog closes).
Scan tools per slide: rotate 90° (`[` `]`), mirror, straighten ±10° (auto-trimmed to the largest inner rectangle with the same aspect ratio).
Undo/redo (Cmd/Ctrl+Z, Shift+Z, Ctrl+Y) covers the sets, not the library or settings.
Extras: phone preview (swipe through a carousel), profile-grid preview (centered 3:4 crop), saved projects (`.spillover` JSON), sRGB conversion, JPG/PNG/WebP output with quality, JPG/PNG/WebP/TIFF input.

**Browse mode** (`settings.mode: "instagram" | "browse"`, toolbar switch or Mod+Shift+1/2): a separate side of the app for browsing a folder (grid, or detail view with a filmstrip) incl. camera RAW via the embedded JPEG preview, app-side rotation, a custom drag order, and **presentations**: a fullscreen second window (`presentation` label) on a chosen monitor showing the images fitted on a background color, while the main window shows a presenter view (current, next, count, timer). Browse state never touches the files and is not part of undo or `.spillover` projects.

Built-in sizes (`BUILTIN_PRESETS` in `src/types.ts`): 4:5 1080×1350, 3:4 1080×1440, 1:1 1080×1080, 1.91:1 1080×566, Reel/Story 9:16 1080×1920. Users can add custom sizes in Settings.

Sets can be reordered by dragging in the set list; right-click a set for Rename / Duplicate / Delete.

## Tech stack

| Layer | Choice |
|---|---|
| Shell | Tauri 2 (WebView2 on Windows, WKWebView on macOS) |
| Backend | Rust, edition 2024 |
| Decode | `image` 0.25 with `default-features = false` + `jpeg, png, webp, tiff, rayon` (default features pull in slow avif/rav1e) |
| Resize | `fast_image_resize` 6 (SIMD Lanczos3, sub-pixel `f64` crop boxes) |
| Color | `moxcms` (ICC → sRGB) |
| WebP encode | `webp` crate (lossy; `image` only writes lossless) |
| Parallelism | `rayon` |
| Frontend | React 19 + TypeScript + Vite, Zustand store, hand-written CSS (no UI framework) |
| Font | JetBrains Mono (bundled via `@fontsource-variable/jetbrains-mono`); film edge print: Barlow Condensed SemiBold (TTF in `src-tauri/assets/fonts`, loaded by `@font-face` in App.css) |
| Dialogs | `tauri-plugin-dialog` |
| EXIF / text | `kamadak-exif`, `ab_glyph` |
| Send to phone | `tiny_http`, `qrcode` (svg only) |
| Browse | `jpeg-decoder` (DCT-scaled decode for thumbnails); RAW previews parsed by hand in `raw.rs` (no RAW crate) |

## Directory map

```
src-tauri/
  src/imaging.rs        Pure image pipeline + unit tests. NO Tauri types here.
  src/raw.rs            Pure RAW embedded-JPEG finder (TIFF-based, RAF, CR3, fallback scan) on Read+Seek + tests
  src/browse.rs         Pure browse: folder listing, cached renditions (DCT-scaled JPEG decode via jpeg-decoder), Renderer worker pool with display/thumb lanes + tests
  src/transform.rs      Pure rotate / flip / straighten (bilinear) + tests
  src/share.rs          Send-to-phone LAN server (tiny_http): token routes, page HTML, QR SVG + tests
  src/meta.rs           EXIF (kamadak-exif) → formatted ExifInfo + tests
  src/text.rs           Border text drawing with ab_glyph + embedded font + tests
  assets/fonts/         JetBrainsMono-Regular.ttf (static wght 400, latin subset, made from the @fontsource woff2) + OFL.txt;
                        BarlowCondensed-SemiBold.ttf (from @fontsource/barlow-condensed latin 600 woff2 via fontTools: GSUB/GPOS/kern dropped,
                        hhea/typo/win metrics unified to ascent 1.0 / descent 0.2, family "Spillover Edge") + OFL-BarlowCondensed.txt
  src/border.rs         Pure fit + border rendering (layout, keyline, rounded corners), palette + eyedropper + tests
  src/film.rs           Pure 35mm film strip: geometry in strip space (`marks`, `place`) and drawing + tests
  src/lib.rs            Tauri commands, export name planning, settings/project IO, browse + presentation window commands + tests
  src/main.rs           Binary entry (calls spillover_lib::run)
  examples/bench.rs     Speed benchmark
  capabilities/default.json   Permissions (core, window set-title/destroy, dialog) for windows "main" and "presentation"
  tauri.conf.json       App config: identifier ch.spillover.desktop, asset protocol scope $APPCACHE/**, bundle targets "all"
  icons/                Generated by `npx tauri icon assets/icon-1024.png -o src-tauri/icons`
src/
  main.tsx              Bootstraps React; in dev without Tauri, installs devmock first; the "presentation" window (or ?window=presentation) mounts PresentWindow instead of App
  App.tsx               Layout, toolbar, keyboard shortcuts, native file drop, project open/save, close-confirm
  App.css               Design tokens (dark/light) + all styles
  types.ts              Data model, presets, defaults, constants
  store.ts              Zustand store: settings, library, sets/slides, view, projects, export state
  browseStore.ts        Browse Zustand store (separate, no undo): folder listing, order/sort, rotations, selection, renditions, presentation state; wantThumbs/wantDisplays, initBrowse
  present.ts            Main ⇄ presentation window events (present:show/key/ready/closed), presentKey, initPresentBus
  crop.ts               Normalized-rect math (mirrors Rust): defaultCrop, scaleRect, transferCrop, panoTile, straightenScale, viewItem, unviewPoint
  meta.ts               Border-text tokens + expandTemplate, film info merge, caption stats, caption.txt contents
  edgeFont.ts           GENERATED advance widths of the edge font (regenerate if the TTF changes)
  border.ts             Border model helpers (mirrors Rust border.rs): sidesOf, fitLayout, filmMarks, placeFilmMark, equalLongEdge, fitSpecFor, borderSpec, normalizeBorder
  export.ts             Sets → export jobs + file names ({n} {name} {set} {w} {h})
  api.ts                Typed invoke wrappers, Channels, convertFileSrc
  drag.ts               Pointer-based drag & drop (library → set, slide reorder, set reorder via SET_LIST, browse reorder via BROWSE_LIST)
  platform.ts           isMac / Cmd-vs-Ctrl, path helpers that handle both \ and /
  devmock.ts            DEV-ONLY fake backend for running the UI in a browser
  components/
    Library.tsx         Imported images grid; select, double-click to add, drag to a set
    SetList.tsx         Sets list: select, drag to reorder, drop target, right-click menu, inline rename; confirmDeleteSet
    SlideStrip.tsx      Ordered slide strip (reorder, remove, insert marker); panorama tile preview
    CropEditor.tsx      Crop box over the preview (move, corner-resize, wheel/pinch zoom, panorama seams)
    SlideRender.tsx     Renders a slide exactly as exported, via CSS (crop or fit + border); `XfImg` draws a rotated/flipped/straightened image
    Inspector.tsx       Set settings (ratio, border, styles, panorama count) + current slide settings (own border)
    BorderControls.tsx  Border editor (layout, sides, color/eyedropper/palette, position, keyline, radius, text); `usePicker` eyedropper state
    SendToPhone.tsx     QR dialog for the last export (share_start / share_stop)
    CaptionPanel.tsx    "Shot on" fields, EXIF line, caption with counters + copy, alt text
    ExportPanel.tsx     Output folder, format, quality, naming, export buttons, progress
    PhonePreview.tsx    Instagram-style phone frame (PhonePreview) and profile grid (GridPreview)
    SettingsDialog.tsx  Theme, sRGB, import recursion, presentation background/fade, default size, custom presets
    browse/Browse.tsx   Browse mode: bar (folder, sort, view, rotate, → Instagram, monitor, Play) + keys
    browse/BrowseGrid.tsx   Virtualized grid (only visible rows in the DOM); pressItem/clickMode shared with the filmstrip
    browse/BrowseDetail.tsx Large image + virtualized vertical filmstrip
    browse/PresenterView.tsx Main window while presenting (current, next, count, timer)
    browse/PresentWindow.tsx The fullscreen audience window (preloads with img.decode, crossfade)
    browse/FitImg.tsx   useSize + FitImg: contain-fit an image with an app-side quarter turn
scripts/release.mjs     `npm run release`: release branch, bump version, date CHANGELOG, commit, push, open PR
scripts/changelog.mjs   Prints one version's CHANGELOG section (release notes); exports changelogSection
.github/workflows/ci.yml       PRs + main: tsc, vite build, cargo test --locked on windows-latest and macos-latest
.github/workflows/release.yml  Push to main with an untagged package.json version: tag vX.Y.Z, draft release, tauri-action builds (Windows NSIS/MSI, universal macOS dmg)
LICENSE                 MIT (fonts are OFL, see src-tauri/assets/fonts)
CHANGELOG.md            Keep a Changelog; add entries under [Unreleased]
assets/icon-1024.png    Source icon
dev-samples/            (gitignored) sample images for the browser mock
```

## Core model & data flow

- **Crops are normalized rects (0–1) on the orientation-corrected original** (`Rect {x,y,w,h}`). The UI never touches full-size pixels; Rust turns the same rect into pixels at export.
- Model (`src/types.ts`): `PostSet { id, kind, name, presetId, slides: Slide[], border: Border, panoCount }`, `Slide { id, path, crop?, fit?, presetId? (singles only), border?: Partial<Border>, rotate?, flipH?, straighten?, film?, alt? }`; `PostSet` also has `film?` and `caption?`; `ImageItem.exif?` comes from `scan_paths`. **Crops are normalized on the transformed image**: always go through `viewItem(item, slide)` (transformed width/height + `xf`) before ratio/crop math or rendering; `cropOrDefault` does this itself. `Border { color, padding, layout, sides{t,r,b,l}, align{x,y}, keyline|null, radius, equalSize, text|null, film|null }` (`FilmFrame { label, frame, ink, rebate, marks }`); sizes are fractions of the frame's short side. Effective border = set border merged with the slide override (`effectiveBorder`); equal size sends a `longEdge` cap computed in TS, `ImageItem` (library entry with oriented `width/height`, `thumb`, `preview`).
- A slide's framing ratio comes from `frameRatio(set, slide, presets)` in `store.ts` (panorama = tile ratio × `panoCount`). Changing a ratio or panorama count keeps framing via `transferCrop`.
- **Import:** `scan_paths` (folders/files → `ImageInfo` with EXIF-oriented dims, parallel) → library → `generate_previews` streams a 320 px thumb + 1600 px preview per image through a `Channel` (cached in `$APPCACHE/previews`, key = hash of path + size + mtime + sRGB flag + `PREVIEW_VERSION`). Store batches preview events per animation frame. Previews load via `convertFileSrc` (asset protocol).
- **Export:** `buildJobs` (export.ts) creates `ExportJob { path, op, names[], subdir }` where `op` is `crop | fit | panorama` (serde tag `kind`, mirrors `imaging::Op`). Rust `plan_outputs` sanitizes names, adds extensions, makes them unique **sequentially before** the parallel run, and never overwrites a source file. `export` runs jobs with rayon, streams `ExportProgress`, and can be cancelled through an `AtomicBool`.
- **Pipeline** (`imaging.rs`): decode → normalize to RGB8/RGBA8 → ICC→sRGB (if enabled and profile isn't sRGB) → apply EXIF orientation → `transform::apply` (job `transform`) → `render(op)` (crop_to / fit_into / split_panorama) → encode (JPG flattens alpha onto white).
- **Undo:** `store.ts` keeps `past`/`future` snapshots of `{sets, currentSetId, currentSlide}` (100 deep). Mutations go through `editSet`/`record(key)`; edits with the same key within 800 ms merge into one step.
- **Send to phone:** `ExportSummary.outputs` lists written files; `share_start(files, caption)` binds 0.0.0.0 on a random port and serves only `/<token>/`, `/<token>/f/<i>`, `/<token>/d/<i>` (files by index, never by path). `AppState.share` holds the running server; dropping it stops it.
- **Browse:** `browse_scan(dir)` lists one folder (read_dir only, no headers). `browse_subscribe(channel)` starts a `browse::Renderer` (cores−1 threads, 2..8) once; `browse_request(lane, paths, maxEdge, srgb)` **replaces** that lane's waiting list (display lane served first), so the UI sends "visible first, then the rest". Renditions live in `$APPCACHE/browse/<key>.jpg|webp` (key = path + size + mtime + srgb + max edge + `BROWSE_VERSION`), EXIF/RAW orientation baked in; the app-side rotation is a CSS turn (`FitImg`, thumbnails). Thumbs are 400 px (`THUMB_EDGE`); display size = largest monitor long edge clamped 1600..3840. Per-folder state `{version, sort, order: names[], rotate: {name: deg}}` in `app_data_dir()/browse/<hash>.json` via `browse_state_load/save`.
- **Presentation:** `present_open(monitor)` (async: window creation off the main thread on Windows) builds the `presentation` webview window hidden and undecorated, moves it onto the monitor, then fullscreen + show. The main window is the source of truth: it `emitTo("presentation", "present:show", ShowMsg)`; the presentation window sends `present:ready` on load and `present:key` for key presses/clicks; Rust emits `present:closed` to main when that window is destroyed, and destroys it when main closes.
- **Settings:** JSON in `app_config_dir()/settings.json` via `load_settings`/`save_settings` (temp file + rename); the store saves with a 300 ms debounce. **Projects:** `.spillover` JSON `{ app, version: 1, library[], sets[], currentSetId }` via `save_project`/`load_project`; missing images are dropped on load with a notice.

## Conventions

- Keep `imaging.rs` free of Tauri types so `cargo test` covers it. Put new image logic there with a unit test.
- Lanczos samples slightly past crop edges: tests that check colors at a boundary skip the outermost pixel column.
- Film strip: `fitLayout` (content box = photo + rebate) mirrors Rust `border::fit_boxes`; `filmMarks`/`placeFilmMark`/`filmMargins` and the constants `F` mirror `film.rs`. TS expands and uppercases the label; border text sits outside the content box. Edge print uses `text::Face::Edge` / `edgeTextWidth` (no kerning on either side, line box 1.2). Realism effects (grain, glow, gate feather, hole rims) are approximated in CSS and not pixel-identical to the export; geometry and colors are.
- `border.ts` `fitLayout` must mirror Rust `border::fit_layout`; the preview draws keyline/radius with CSS container units (`--short`).
- Border text: TS expands tokens (`fitSpecFor` → `FitSpec.text`), Rust only draws the final string. `fitText` mirrors Rust `border::text_layout`; CSS uses the same font with ligatures off and line-height 1.32 (`TEXT_LINE`). The TTF only has the latin subset; other characters draw as nothing.
- `viewItem`/`straightenScale` mirror Rust `transform::transformed_size`/`straighten_scale`; the CSS transform order in `XfImg` (rotate, then mirror, then straighten) must match `transform::apply`.
- TS crop math in `crop.ts` must mirror the Rust functions (`default_crop`, `fit_size`, …). Change both together.
- Paths: `PathBuf`/`Path::join` in Rust; in TS split on `/[\\/]/` and use `platform.ts` helpers. Never build paths with a hard-coded `\\`.
- Shortcuts use Cmd on macOS and Ctrl elsewhere (`modKey`, `MOD`). In browse mode the App-wide handler only handles the mode switch and Mod+, — browse keys live in `Browse.tsx`; presentation keys go through `presentKey`.
- Browse lists can hold thousands of files: keep the grid/filmstrip virtualized, per-cell selectors primitive (`s.thumbs[path]`, `s.selected.has(path)`), and rendition updates batched per animation frame.
- The webview's native context menu is suppressed globally in `App.tsx` (except in text inputs). Add custom right-click menus per component (see `.ctx-menu` in SetList).
- Destructive actions use the `danger` button style (soft red border/text) and ask for confirmation when data would be lost.
- Don't use HTML5 drag & drop: it doesn't fire in the Tauri webview on Windows while native file drop is on. Use `beginDrag` from `drag.ts`.
- Zustand selectors must return stable values (no new objects/arrays per call), or React loops. Don't put `useStore.getState()` in effect deps.
- Styling: only CSS variables from `App.css`. Mono font, black/white base, accents `--accent #57cc99` and `--accent-2 #80ed99`. Text on an accent fill uses `--on-accent`; accent-colored text uses `--accent-ink` (darker in light mode for contrast). Dark is the default; light comes from `prefers-color-scheme` or `data-theme="light"` on `<html>`.
- **Version pinning:** `tauri build` fails if the npm `@tauri-apps/*` and Rust crates differ in major.minor. Currently npm `@tauri-apps/api ~2.12`, `plugin-dialog ~2.8`, `cli ~2.12` ↔ crates `tauri 2.12.x`, `tauri-plugin-dialog 2.8.x` (pinned by `Cargo.lock`). Upgrade both sides together; check with `cargo tree -i tauri`.
- **Versioning:** SemVer, tags `vX.Y.Z`. `package.json` is the single source: `tauri.conf.json` has `"version": "../package.json"`, Vite injects `__APP_VERSION__` (declared in `vite-env.d.ts`, shown in Settings), and `Cargo.toml` is synced by `scripts/release.mjs`. Don't edit versions by hand; use `npm run release`, which opens a `release/vX.Y.Z` PR. Merging it lets `release.yml` tag and build a **draft** release (published by hand). No tags are made locally. The `.spillover` project `version: 1` is the file-format version, unrelated.
- **Branches:** `main` is protected (PR + passing CI required); work on a branch and open a PR. Never push to `main` directly.
- **Changelog:** every user-visible change adds a line under `## [Unreleased]` in `CHANGELOG.md` (Added / Changed / Fixed / Removed) in the same commit.
- Bundle identifier `ch.spillover.desktop` (don't end it in `.app`; changing it moves where settings are stored).
- Testing: don't drive native file dialogs with computer use. Use `cargo test`, the dev-only "dev: path" input in the toolbar (`npm run tauri dev`; in browse mode it opens a folder), or the browser mock. Mock presentation: the mock carries `emitTo` over a BroadcastChannel; open `http://localhost:1420/?window=presentation` in a second tab first, then press Play in the first (otherwise it tries a popup).

## Common commands

```
npm install                     # install JS deps
npm run tauri dev               # run the app with hot reload
npm run dev                     # UI only in a browser at http://localhost:1420 with devmock (needs dev-samples/)
npx tsc --noEmit                # type-check frontend
cd src-tauri && cargo test      # Rust unit tests
npm run release -- patch        # on clean up-to-date main: release/vX.Y.Z branch + PR (or minor/major/X.Y.Z); merge → CI tags + builds draft release
npm run tauri build             # Windows: NSIS + MSI in src-tauri/target/release/bundle/
npm run tauri build -- --target universal-apple-darwin   # macOS (on a Mac): .app + .dmg
cd src-tauri && cargo run --release --example bench -- <in_dir> <out_dir> [jpg|png|webp]
npx tauri icon assets/icon-1024.png -o src-tauri/icons   # regenerate icons (then delete android/ and ios/)
```

macOS setup and unsigned-app notes are in `README.md`.
