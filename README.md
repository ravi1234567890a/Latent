# Latent

A free photo editor and library that runs entirely in the browser. It covers the jobs people use Lightroom for: importing, sorting, editing, masking, merging, exporting and sharing.

There is no build step and no server code. It is plain JavaScript modules, WebGL shaders and AI models that run on your own device.

## Run it

The app must be served over HTTP. Opening `index.html` straight from disk will not work.

```
git clone https://github.com/ravi1234567890a/latent
cd latent
python3 -m http.server 8000
```

Then open http://localhost:8000. Any static web host works too.

## What it does

- **Edit:** light, color, curves, HSL, point color, grading, profiles, detail, optics, crop, geometry, lens blur, grain and vignette, with undo history and before/after.
- **On-device AI:** subject, sky, people and depth masks, object removal, enlarging, face grouping and plain-word search.
- **Presets and looks:** 407 presets, 129 film looks and adaptive presets, previewed on your own photo. Reads Lightroom `.xmp`, `.lrtemplate`, `.zip` and phone presets shared as `.dng`, masks included, and `.cube` files. Exports presets for Lightroom.
- **Library:** albums, folders, ratings, flags, labels, keywords, duplicates, stacks, virtual copies, batch edits, and one-file backup and restore.
- **Merge:** HDR, panorama and focus stacking.
- **Files:** opens JPEG, PNG, WebP, TIFF, HEIC, DNG and camera RAW. Exports JPEG, HDR JPEG, PNG, WebP, TIFF and DNG, plus print PDF, book PDF and web gallery.

## Optional AI key

Under Settings > AI you can add your own Google, OpenAI or Anthropic key for generative fill and for describing an edit in words. The key is kept in your browser's local storage and is sent only to the provider you chose. Everything else works without a key.

## Known limits

- No camera tethering, Adobe camera profiles or Adobe plug-ins.
- Some RAW files cannot be decoded and fall back to the preview embedded in the file.
- Cloud sync and shared albums only work in the version hosted on Claude, because they use its storage.
- HEIC import, the "open closed eyes" tool and real phones have not been tested yet.
- The Video tab needs the video editor in `video/`, which is being added separately.

## Layout

| Path | What is in it |
| --- | --- |
| `js/main.js` | App shell, settings, shortcuts, backup |
| `js/engine.js`, `js/shaders.js` | WebGL rendering |
| `js/library.js`, `js/store.js` | Library and browser storage |
| `js/panels.js`, `js/stage.js` | Editing panels and canvas |
| `js/ai.js`, `js/heal.js`, `js/merge.js` | Masks, removal, merges |
| `js/decode.js`, `js/export.js` | File import and export |
| `models/`, `looks/` | AI models and film looks, stored as base64 JSON |
| `data/`, `photos/`, `vendor/`, `fonts/` | Lens and map data, sample photos, libraries, typeface |

To work on the code, read [CONTRIBUTING.md](CONTRIBUTING.md). Credits and licences for third-party material are in [CREDITS.md](CREDITS.md).
