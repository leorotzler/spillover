# Spillover

Desktop app (Windows + macOS) that prepares images for Instagram:

- **Carousels**: up to 20 slides, one ratio for all, drag to reorder, frame each slide, export `01_…`, `02_…`.
- **Posts**: single images, each with its own size.
- **Panorama**: one wide image split into N slides that line up edge to edge.
- **Fit + border**: put the whole image on a border instead of cropping it. Even, Gallery (deeper bottom), Polaroid or custom sides; photo position; keyline; rounded corners; same photo size on every slide; colors from the photo (eyedropper or palette); per-slide override; saved border styles.
- **Border text**: film stock, camera, lens, exposure, date or your handle in the border (e.g. `{film} · {camera}`), from what you type or the photo's EXIF.
- **Captions & alt text**: caption with character and hashtag counters, copy button, alt text per slide, and an optional caption.txt next to the exported files.
- **Send to phone**: after exporting, scan a QR code to open the files on your phone (same Wi-Fi; Windows asks once to allow Spillover on private networks).
- **Scan tools**: rotate 90°, mirror, and straighten ±10° per slide.
- **Undo / redo** for everything you do to sets.
- **Phone & grid preview**: swipe through a carousel in an Instagram-style frame, and see the 3:4 profile-grid crop.
- **Projects**: save and reopen everything as a `.spillover` file (JSON with absolute image paths).
- sRGB conversion (Display P3 / Adobe RGB → sRGB), JPG / PNG / WebP output, adjustable quality.
- Input: JPG, PNG, WebP, TIFF.

Built-in sizes: 4:5 (1080×1350), 3:4 (1080×1440), 1:1 (1080×1080), 1.91:1 (1080×566), Reel/Story 9:16 (1080×1920). Add your own in Settings.

Sets: drag to reorder, double-click to rename, right-click for Rename / Duplicate / Delete.

## Keyboard

| Key | Action |
|---|---|
| ← / → | Previous / next slide |
| R or double-click | Reset framing |
| F | Toggle crop / fit + border |
| [ · ] | Rotate left · right |
| Ctrl/⌘ Z · Ctrl/⌘ Shift Z | Undo · redo |
| Delete | Remove slide |
| Ctrl/⌘ S, Shift+S | Save / save as project |
| Ctrl/⌘ O | Open project |
| Ctrl/⌘ E, Shift+E | Export current set / all sets |
| Ctrl/⌘ 1 · 2 · 3 | Edit · Phone · Grid |
| Ctrl/⌘ , | Settings |

## Develop

```
npm install
npm run tauri dev
```

UI only, in a browser with a fake backend and sample images: put images in `dev-samples/` (see `src/devmock.ts`), run `npm run dev`, open http://localhost:1420.

Checks:

```
cd src-tauri && cargo test
npx tsc --noEmit
```

Speed check: `cargo run --release --example bench -- <in_dir> <out_dir> [jpg|png|webp]`

## Build on Windows

```
npm run tauri build
```

Installers end up in `src-tauri/target/release/bundle/nsis/` and `.../msi/`. Unsigned builds show SmartScreen: "More info → Run anyway".

## Build on macOS

One-time setup on the Mac:

```
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
# Node 20+ (e.g. from nodejs.org or `brew install node`)
```

Then, in a copy of this folder (don't copy `node_modules` or `src-tauri/target`):

```
npm install
npm run tauri build -- --target universal-apple-darwin
```

Output: `src-tauri/target/universal-apple-darwin/release/bundle/macos/Spillover.app` and `.../bundle/dmg/Spillover_0.1.0_universal.dmg`.
For an Apple Silicon-only build (faster), leave out `--target …`.

The app is unsigned. The first time you open it: right-click → Open, or run
`xattr -dr com.apple.quarantine /Applications/Spillover.app`.

### Version pinning

`tauri build` refuses to run when the npm `@tauri-apps/*` packages and the Rust crates differ in major.minor. They're pinned to match (`@tauri-apps/api ~2.12`, `plugin-dialog ~2.8`, `cli ~2.12` ↔ `tauri 2.12`, `tauri-plugin-dialog 2.8` in `Cargo.lock`). Keep `Cargo.lock` and `package-lock.json` when copying to the Mac. When upgrading, move both sides together (`cargo tree -i tauri` shows the crate version).

## Versions and releases

The version lives in `package.json` (Tauri reads it from there; `src-tauri/Cargo.toml` is kept in sync). Changes are listed in [CHANGELOG.md](CHANGELOG.md): add a line under **Unreleased** with each user-visible change. To release:

```
npm run release -- patch        # or minor, major, or an exact 1.2.3
git push && git push origin v0.1.1
```

The script needs a clean working tree and at least one Unreleased entry. It bumps the version in `package.json`, `package-lock.json`, `Cargo.toml` and `Cargo.lock`, dates the changelog section, commits `Release vX.Y.Z` and tags `vX.Y.Z`. It doesn't push. Then build as below; installer names carry the version.

## Layout

```
src-tauri/src/imaging.rs   pure image pipeline (decode, EXIF, sRGB, crop, fit, panorama, encode) + tests
src-tauri/src/border.rs    fit + border rendering, palette, eyedropper + tests
src-tauri/src/lib.rs       Tauri commands: scan, previews, export, settings, projects, reveal
src/store.ts               Zustand store: library, sets, slides, projects, settings
src/crop.ts                normalized-rect math mirrored from Rust
src/export.ts              sets → export jobs and file names
src/components/            Library, SetList, SlideStrip, CropEditor, Inspector, ExportPanel, PhonePreview, SettingsDialog
```

Crops are normalized rects (0–1) on the orientation-corrected original. The UI only uses small previews; export always reads the full-resolution original.
