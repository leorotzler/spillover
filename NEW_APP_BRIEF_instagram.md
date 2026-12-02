# Brief: Instagram post & carousel cropper (Windows + macOS)

> **For Claude in a new session.** This file is the full brief for a new desktop app. It reuses the architecture of **Croppr** (`C:\Code\croppr`), a working Tauri 2 batch crop/resize app the user liked. Read this whole file, then skim the Croppr files named in §3 before writing code. Copy patterns from Croppr rather than reinventing them, but do **not** copy Croppr's UI wholesale: this app is about posts and carousels, not a generic batch list.
> The user is on Windows 11 and wants **Windows and macOS** builds. Confirm the open questions in §8 with the user before building.

---

## 1. Product goal

A fast desktop app to prepare images for Instagram:
- **Single posts:** crop each image to an Instagram aspect ratio and resize it to the exact pixel size, then export.
- **Carousels:** an ordered set of slides. Every slide shares **one** aspect ratio, because Instagram crops all slides to the first slide's ratio. You can reorder slides and frame each one, then export numbered files (`01.jpg`, `02.jpg`, …).
- **Panorama / seamless carousel:** split one wide image into N consecutive slides that line up edge to edge.
- Optional: **Story / Reel** 9:16 (1080×1920).

Keep Croppr's strengths: very fast Rust processing, a per-image crop box (drag, corner-resize, wheel-zoom, double-click reset), saved settings, JPG/PNG/WebP input, and remembered folders.

### Instagram sizes (verify they're still current before hard-coding)
| Format | Ratio | Export px |
|---|---|---|
| Portrait (feed default) | 4:5 | 1080×1350 |
| Portrait (newer tall grid) | 3:4 | 1080×1440 |
| Square | 1:1 | 1080×1080 |
| Landscape | 1.91:1 | 1080×566 |
| Story / Reel | 9:16 | 1080×1920 |

- Carousel limit has been 20 slides (it used to be 10). Make it a constant.
- Instagram re-compresses uploads. Export **sRGB JPEG, quality ~90, width exactly 1080**. More pixels than that doesn't help.
- Ship these as built-in presets, and let the user add custom ones as in Croppr.

---

## 2. Stack (same as Croppr, proven to work)

| Layer | Choice | Notes |
|---|---|---|
| Shell | **Tauri 2** | Small installers (Croppr: 2.3 MB NSIS, 3.2 MB MSI), low RAM |
| Backend | **Rust** (edition 2024) | All decoding, cropping, resizing and encoding |
| Decode | `image` 0.25 with `default-features = false, features = ["jpeg","png","webp","rayon"]` | Default features pull in avif/rav1e and make builds very slow |
| EXIF orientation | `ImageReader::into_decoder()` → `decoder.orientation()` → `DynamicImage::apply_orientation` | Swap dimensions for Rotate90/270 variants when reading header-only sizes |
| Resize | `fast_image_resize` 6.x with `features = ["image"]` | SIMD Lanczos3; `ResizeOptions::new().crop(l, t, w, h)` takes **f64 sub-pixel** crop boxes; handles alpha premultiplication |
| Parallelism | `rayon` | `par_iter` over images |
| JPEG / PNG encode | `image` (`JpegEncoder::new_with_quality`, `PngEncoder`) | |
| WebP encode (lossy) | `webp` 0.3 with `default-features = false` | `image` can only write lossless WebP. Builds libwebp from C, which works on Windows and Mac |
| Dialogs | `tauri-plugin-dialog` 2 | `open({ directory: true })`, `open({ multiple: true, filters })` |
| Settings | Own `load_settings`/`save_settings` commands writing JSON in `app_config_dir()` (write a temp file, then rename) | Simpler and steadier than the store plugin |
| Frontend | React 19 + TypeScript + Vite, **Zustand** store | No UI framework; hand-written CSS with dark-theme variables |
| Tests | `cargo test` (+ `tempfile` as a dev-dependency) | Pure image pipeline kept free of Tauri types so it's testable |

### Version pinning (this caused a failed build in Croppr)
`tauri build` refuses to build when the npm `@tauri-apps/*` packages and the Rust crates differ in **major.minor**. On Rust 1.92, cargo resolved `tauri` 2.12 / `tauri-plugin-dialog` 2.8, but npm installed 2.13 / 2.9. **Fix:** pin npm to match the crates (Croppr uses `"@tauri-apps/api": "~2.12.0"`, `"@tauri-apps/plugin-dialog": "~2.8.0"`), or update Rust with `rustup update` and move both sides together. Run `cargo tree -i tauri` to see the resolved crate version.

### Cargo profiles to copy
```toml
[profile.release]
codegen-units = 1
lto = true
opt-level = 3
panic = "abort"
strip = true

# Image codecs are painfully slow unoptimized; optimize deps even in dev.
[profile.dev.package."*"]
opt-level = 3
```

### Scaffold
```
npx create-tauri-app@latest <name> --template react-ts --manager npm --identifier <reverse.domain.id> --yes
```
Then remove `tauri-plugin-opener` (Croppr didn't need it on Windows; **see §6 for Mac, where you may want it back**), add the crates above, and `npm i @tauri-apps/plugin-dialog zustand`.
⚠️ **Don't** end the identifier in `.app` (for example `ch.croppr.app`). macOS warns about it, and changing it later moves where settings are stored. Use something like `ch.<name>.desktop`.

---

## 3. Croppr files to read and reuse

All under `C:\Code\croppr`:

| File | What to take |
|---|---|
| `src-tauri/src/imaging.rs` | **Copy almost verbatim.** `load_oriented`, `oriented_dimensions`, `normalize` (to Rgb8/Rgba8), `default_crop`, `crop_to_pixels`, `plan` (cover/ratio/fit/width modes), `crop_resize`, `flatten_white` (alpha → white for JPG), `encode_to`/`save`, `process`, and its unit tests |
| `src-tauri/src/lib.rs` | Command patterns: `scan_paths` (folders/files → `ImageInfo` with oriented dims, parallel), `generate_previews` (thumb 240 px + preview 1600 px, cached by hash of path+size+mtime, streamed through `Channel`), `export_batch` (rayon + `Channel<ExportProgress>` + `AtomicBool` cancel in managed state), `plan_outputs` (unique names, never overwrite a source, `{name}{preset}{w}{h}` tokens), settings commands, `examples/bench.rs` |
| `src-tauri/tauri.conf.json` | `assetProtocol` enabled with scope `$APPCACHE/**` so previews load through `convertFileSrc`, window size and minimums, `dragDropEnabled` |
| `src-tauri/capabilities/default.json` | `core:default`, `dialog:default` |
| `src/crop.ts` | Normalized-rect math that mirrors Rust: `defaultCrop`, `heightFor`, `clampPosition`, `scaleRect`, `transferCrop` (copies framing between images with different ratios), `outputSize`, `orientationOf` (2% square tolerance) |
| `src/components/CropEditor.tsx` | Crop box over the preview: pointer capture, move/corner-resize in **source-pixel space** so the ratio is exact, non-passive wheel listener for zoom, rule-of-thirds lines, dark mask via `box-shadow: 0 0 0 100vmax` |
| `src/store.ts` | Zustand store: settings load/merge/validate on init, debounced save through `subscribe`, preview events batched per `requestAnimationFrame`, crops keyed `presetId|path`, per-image overrides |
| `src/api.ts` | Typed `invoke` wrappers, `Channel` usage, `convertFileSrc` |
| `src/App.css` | Dark theme variables and layout (toolbar / left list / center editor / right panel) |

**Core model to keep:** crops are **normalized rects (0–1) on the orientation-corrected original**. The UI works only with small previews; export always uses the full-resolution original, with the same rect turned into pixels in Rust.

---

## 4. Proposed architecture for the new app

```
src-tauri/src/
  imaging.rs      ← copy from Croppr (+ split_panorama, see below)
  lib.rs          ← scan, previews, export, settings, reveal_in_folder
  project.rs      ← optional: save/load a carousel project (.json)
examples/bench.rs ← keep the speed benchmark
src/
  types.ts        Preset, Rect, ImageItem, Slide, Carousel, Settings
  crop.ts         ← copy from Croppr
  store.ts        posts[], carousels[], current selection, settings
  api.ts
  components/
    Library.tsx         imported images (left), drag into a carousel
    CarouselStrip.tsx   ordered slide strip with drag-to-reorder, ratio picker for the whole carousel, limit badge
    CropEditor.tsx      ← from Croppr; locked to the carousel ratio
    PanoramaSplitter.tsx  one wide image → N slides, overlay of slide boundaries
    PhonePreview.tsx    optional: Instagram-like frame, swipe through slides, grid-view crop preview
    ExportPanel.tsx     folder, naming (01_…), JPG quality, export current / all
```

### New backend pieces
- **Panorama split.** Given an image, a crop rect (normalized), N slides and a slide size W×H: the crop must have ratio `N·W : H`. Resize the crop to `(N·W) × H` once, then cut N tiles of W×H, so seams line up exactly. Keep it in `imaging.rs` as a pure function with a unit test (N tiles; tile *k*'s left edge equals tile *k−1*'s right edge in the source).
- **Carousel export.** Same as `export_batch`, but jobs carry an `index` and names come from `{index:02}_{name}` or `{carousel}_{index:02}`. Every job in one carousel shares one preset.
- **sRGB.** The `image` crate ignores embedded ICC profiles. If the user's photos are Display P3 (iPhone) or Adobe RGB, colors shift. Decide with the user (§8). One way is the `moxcms` crate (already a transitive dependency of `image` 0.25) to convert to sRGB on decode.

### Frontend ideas
- A carousel is `{ id, name, presetId, slides: { path, crop?: Rect }[] }`. Changing the carousel's ratio keeps each slide's framing through `transferCrop`.
- Slide 1 sets the ratio, as on Instagram. Show a clear "all slides use 4:5" chip.
- Keyboard: ←/→ slides, R reset, Delete removes a slide. Use **Cmd on Mac, Ctrl on Windows** for any shortcuts (`navigator.platform`/`userAgent` check).

---

## 5. Performance reference (Croppr, release build, 16 threads)
200 × 12 MP JPEG → 1920×1080: **JPG 1.4 s, PNG 1.1 s, WebP 2.4 s**. Previews: decode once, then build the 1600 px preview and the 240 px thumb from it. Thumbnails in the list use `loading="lazy"` and `content-visibility: auto`.

---

## 6. Windows + macOS specifics

- **Builds:** Tauri can't cross-compile a Mac app from Windows. Options:
  1. Build on a Mac: `npm run tauri build -- --target universal-apple-darwin` (needs `rustup target add aarch64-apple-darwin x86_64-apple-darwin`) → `.app` + `.dmg`.
  2. **GitHub Actions** with `tauri-apps/tauri-action` on a `windows-latest` + `macos-latest` matrix. Recommended, because the user develops on Windows. It needs the repo on GitHub (Croppr isn't a git repo yet).
- `tauri.conf.json` → `bundle.targets`: use `"all"` or per-OS lists (`["nsis","msi"]` on Windows, `["app","dmg"]` on Mac). Croppr hard-codes `["nsis","msi"]`, so change that.
- **Icons:** `npx tauri icon path/to/1024.png` generates `.ico` and `.icns`. Croppr still has the default Tauri icon.
- **Open output folder:** Croppr's `open_folder` runs `explorer`, which is Windows only. Use `tauri-plugin-opener` `revealItemInDir` (permission `opener:allow-reveal-item-in-dir`), or `#[cfg(target_os)]` with `open` on macOS.
- **Paths:** use `PathBuf`/`Path::join` in Rust. In TS, split file names on `/[\\/]/` and never build paths with `\\`. Croppr's `openFolder` defaults the output folder to `${dir}\\croppr`, so fix that pattern.
- **Signing:**
  - Windows: unsigned builds trigger SmartScreen ("More info → Run anyway").
  - macOS: unsigned or un-notarized apps are blocked by Gatekeeper. Distributing to anyone else needs an Apple Developer ID plus notarization (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`, signing identity in the CI secrets). For personal use, right-click → Open, or `xattr -dr com.apple.quarantine`.
- **Fonts:** Croppr's CSS starts with `"Segoe UI Variable", "Segoe UI"`. Add `-apple-system, BlinkMacSystemFont` for Mac.
- **WebView:** WebView2 on Windows, WKWebView on Mac. Both show WebP and support `convertFileSrc`. Test drag & drop and the wheel/pinch zoom on a Mac trackpad, where `ctrlKey` + wheel means pinch.

---

## 7. Lessons learned in Croppr (avoid repeating)
1. Plan the **per-image size** model from day one. Croppr started with one global preset and had to be changed to orientation groups plus per-image overrides.
2. Keep the Rust image pipeline free of Tauri types so `cargo test` covers it. Croppr has 11 tests, including an end-to-end test for all formats.
3. Lanczos samples slightly past the crop edge. Tests checking colors at a crop boundary should skip the outermost pixel column.
4. Never let an export overwrite a source file, even with "overwrite" on (`plan_outputs` handles it).
5. Work out output file names **sequentially before** running the parallel export, so threads never race for a name.
6. `tauri build` fails on npm/crate version mismatches (see §2).
7. Don't test by driving the native file dialog with computer use: it once picked a random file from the user's Pictures folder. Test with prepared folders, through a hidden dev-only "load path" input, or with `scan_paths` directly.
8. Keep projects off the D: drive for now. Its SSD threw I/O errors mid-session (NTFS event 140 / disk 51). Croppr was moved to `C:\Code\croppr`.

---

## 8. Open questions to ask the user first
1. **App name** and bundle identifier.
2. Which formats are needed at launch: 4:5, 3:4, 1:1, 1.91:1, 9:16? Is panorama split needed in v1?
3. Should the app **save carousel projects** so you can reopen them later, or is export-only enough?
4. Is an Instagram-style **phone preview** (with the profile-grid crop preview) wanted?
5. Convert colors to **sRGB** (recommended for iPhone P3 photos) or keep them as they are?
6. **Mac builds:** is there a Mac to build on, or should it be set up with GitHub Actions? Is signing and notarization needed, or is this for personal use only?
7. Should the app also add simple borders or padding (for example "fit with white border into 4:5") so nothing gets cropped? This is common for carousels.

---

## 9. Definition of done (v1)
- Import from a folder, files, or drag & drop. Each image is grouped or shown with its orientation.
- Create a carousel, add and reorder slides, set one ratio, frame each slide, and export numbered files at exact Instagram sizes.
- Single-post export works, and panorama split works if in scope.
- Settings and custom presets persist.
- `cargo test` passes, and the frontend passes `npx tsc --noEmit`.
- Windows installer (NSIS) built locally, and a macOS `.dmg` built through CI or on a Mac.
