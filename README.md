# Spillover

**Get your photos ready for Instagram, without fighting the crop.**

Spillover is a small desktop app for Windows and macOS. Drop in your photos, put them in a carousel, frame each one the way you like, check how it will look on a phone, and export files at exactly the sizes Instagram wants. Nothing gets squished or cut off by surprise.

It also has a **Browse** side for flipping through a folder of photos (RAW files included) and showing them fullscreen on a second screen.

![Editing a set of posts with a white border](screenshots/instagram_edit_mode.png)

## What you can do

### Build carousels, posts and panoramas

Make a **carousel** (up to 20 slides), a batch of single **posts**, or a **panorama** that's split into slides that line up perfectly when you swipe. Drag photos in from the library, drag slides around to reorder them, and pick a size: 4:5, 3:4, 1:1, 1.91:1 or 9:16, or add your own.

### Crop, or keep the whole photo with a border

For each slide, either move and zoom a crop box, or press **F** to fit the whole photo on a border instead. Borders come in a few styles (Even, Gallery, Polaroid, or your own sides), in any color, including ones picked straight from the photo. Add a thin keyline, rounded corners, a 35mm film-strip frame, or a line of text like the film stock and camera you shot with.

### See it the way your followers will

Switch to **Phone** to swipe through your carousel in an Instagram-style frame, or to **Grid** to see how it crops on your profile.

![Phone preview](screenshots/instagram_phone_mode.png)

### Export and send to your phone

Export JPG, PNG or WebP at the right pixel size, with your caption and alt text ready to copy. Afterwards, scan a QR code to open the files on your phone over Wi-Fi, so you can post right away.

### Browse a folder and present it

Switch to **Browse** to look through a folder in a grid or one at a time with a filmstrip. Sort by name or date, or drag into your own order, and rotate photos without touching the files. Press **Play** to show them fullscreen on another monitor while your laptop shows what's next and a timer. Like what you see? One click adds the selected photos to your Instagram library.

![Browse grid](screenshots/browse_grid.png)

![Browse detail view](screenshots/browse_detail.png)

## All features

- **Carousels**: up to 20 slides, one ratio for all, drag to reorder, frame each slide, export `01_…`, `02_…`.
- **Posts**: single images, each with its own size.
- **Panorama**: one wide image split into N slides that line up edge to edge.
- **Fit + border**: put the whole image on a border instead of cropping it. Even, Gallery (deeper bottom), Polaroid or custom sides; photo position; keyline; rounded corners; 35mm film frame; same photo size on every slide; colors from the photo (eyedropper or palette); per-slide override; saved border styles.
- **Border text**: film stock, camera, lens, exposure, date or your handle in the border (e.g. `{film} · {camera}`), from what you type or the photo's EXIF.
- **Captions & alt text**: caption with character and hashtag counters, copy button, alt text per slide, and an optional caption.txt next to the exported files.
- **Send to phone**: after exporting, scan a QR code to open the files on your phone (same Wi-Fi; Windows asks once to allow Spillover on private networks).
- **Scan tools**: rotate 90°, mirror, and straighten ±10° per slide.
- **Undo / redo** for everything you do to sets.
- **Phone & grid preview**: swipe through a carousel in an Instagram-style frame, and see the 3:4 profile-grid crop.
- **Projects**: save and reopen everything as a `.spillover` file (JSON with absolute image paths).
- **Browse**: grid or detail view of a folder, camera RAW previews, sort by name / date / custom drag order, rotate without changing the files.
- **Presentations**: fullscreen on a chosen monitor with a background color, presenter view (current, next, count, timer) on the main screen.
- sRGB conversion (Display P3 / Adobe RGB → sRGB), JPG / PNG / WebP output, adjustable quality.
- Input: JPG, PNG, WebP, TIFF (and camera RAW in Browse).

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
| Ctrl/⌘ Shift 1 · 2 | Instagram · Browse |
| Ctrl/⌘ , | Settings |

In Browse:

| Key | Action |
|---|---|
| Arrow keys, Home / End | Move through the photos |
| Enter · Space · Esc | Detail view · toggle grid/detail · back to grid |
| [ · ] | Rotate left · right |
| Ctrl/⌘ A | Select all |
| Ctrl/⌘ O | Open folder |
| F5 or Ctrl/⌘ Enter | Start presentation |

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

The version lives in `package.json` (Tauri reads it from there; `src-tauri/Cargo.toml` is kept in sync). Changes are listed in [CHANGELOG.md](CHANGELOG.md): add a line under **Unreleased** with each user-visible change.

`main` is protected: every change goes through a pull request, and CI (type-check, frontend build, `cargo test` on Windows and macOS) has to pass. To release:

```
git switch main && git pull
npm run release -- patch        # or minor, major, or an exact 1.2.3
```

The script needs a clean, up-to-date `main` and at least one Unreleased entry. It creates the branch `release/vX.Y.Z`, bumps the version in `package.json`, `package-lock.json`, `Cargo.toml` and `Cargo.lock`, dates the changelog section, commits `Release vX.Y.Z`, pushes the branch and opens a pull request (with the [GitHub CLI](https://cli.github.com) if installed).

Merging the PR runs the **Release** workflow: it tags `vX.Y.Z`, creates a draft GitHub Release with that version's changelog section, and builds the Windows installers (NSIS `.exe`, `.msi`) and the universal macOS `.dmg` into it. Check the draft on GitHub and click **Publish**.

## License

[MIT](LICENSE). The bundled fonts (JetBrains Mono, Barlow Condensed) are under the SIL Open Font License, see `src-tauri/assets/fonts/`.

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
