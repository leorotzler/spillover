# Changelog

All notable changes to Spillover are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/) (while in `0.x`: minor = new features, patch = fixes).

Add a line under **Unreleased** with every user-visible change (sections: Added, Changed, Fixed, Removed). `npm run release -- <patch|minor|major>` turns it into a dated version in a release PR; merging the PR tags and builds the release.

## [Unreleased]

## [0.1.5] - 2026-12-04

### Added
- Windows and macOS installers are now built automatically and attached to each GitHub Release.
- MIT license.

## [0.1.4] - 2026-12-04

### Added
- Browse mode (switch at the top left, or Ctrl/Cmd+Shift+1 / 2): open a folder and flip through it in a fast grid or a large detail view with a filmstrip. Shows JPG, PNG, WebP, TIFF and camera RAW files (CR2, CR3, NEF, ARW, RAF, DNG, ORF, RW2, PEF and more) through their embedded preview. Rotate with [ ] and drag images into your own order; both are saved by the app, never written into your files. "→ Instagram" adds the selected images to the Instagram library.
- Presentations: ▶ Play (F5) shows the images fullscreen on the display you choose, fitted on a background color (white by default), with an optional crossfade. The main window becomes a presenter view with the current and next image, the slide count and a timer. Arrow keys, Space, PageUp/PageDown (clickers), B to blank the screen, Esc to end.

## [0.1.3] - 2026-12-03

### Fixed
- Film frame: sprocket holes now follow the border color; "Backlit holes" brightens that color instead of replacing it with white.
- Film frame: exported images were blurry at high Realism. The softening, glow and soft edges are now much smaller, so full-size exports stay sharp.

## [0.1.2] - 2026-12-03

### Added
- Film frame border: a 35mm negative look around the photo with sprocket holes and edge printing (stock name from "Shot on", frame number per slide, barcode marks); portrait photos get a vertical strip. A Realism slider adds a scanned look (soft glowing edge print, film grain, soft frame edge, rimmed holes), holes can be backlit, and the edge print uses a condensed typeface (Barlow Condensed).

## [0.1.1] - 2026-12-02

### Added
- App version shown in Settings.
- `CHANGELOG.md` and `npm run release` for versioned releases.

## [0.1.0] - 2026-12-02

First version.

### Added
- Sets: carousel (up to 20 slides, one shared ratio), posts (singles with their own size) and panorama (one wide image cut into seamless slides).
- Built-in Instagram sizes (4:5, 3:4, 1:1, 1.91:1, Reel/Story 9:16) and custom sizes in Settings.
- Crop editor (move, resize, zoom) and fit + border mode.
- Borders: Even / Gallery / Polaroid / Custom layouts, photo position, keyline, rounded corners, same photo size on every slide, eyedropper and photo palette, per-slide override, saved styles.
- Border text from templates with tokens (film, camera, lens, exposure, date, …), "Shot on" info per set and slide, EXIF read at import.
- Caption with character and hashtag counters, alt text per slide, optional caption.txt on export.
- Scan tools: rotate, mirror, straighten.
- Undo / redo for sets.
- Phone preview and profile-grid preview.
- Send to phone: QR code opens a temporary page on the local network with the exported files.
- Saved projects (`.spillover`), sRGB conversion, JPG / PNG / WebP export with quality.
- Set list: drag to reorder; right-click to rename, duplicate or delete.
