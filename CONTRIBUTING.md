# Working on Latent

Many branches are open at once, so small, separate changes matter more than anything else.

## Branches

1. Branch from the latest `main` as `improve/<area>`. Do not push to `main`.
2. Before handing over, `git fetch`, merge `origin/main` into your branch, and run the smoke test.
3. Tell the owner the branch name, what changed for the user, and what you tested. Keep each hand-over to one improvement or a few related ones. Several small hand-overs are better than one large one.

The photo owner merges everything outside `video/`. The video owner merges `video/`.

## Where to work

"Main files" are yours to change freely. In a shared file, only touch the part named.

| Area | Main files | Parts of shared files |
| --- | --- | --- |
| RAW and color accuracy | `js/decode.js`, `vendor/libraw/` | `wbMatrix`, `calMatrix` in `engine.js` |
| Light and curves | new `js/light-*.js` | tone and curve code in `engine.js` and `shaders.js`; Light and Curve sections in `panels.js`; `autoTone` in `recipes.js` |
| Color grading | new `js/color-*.js` | HSL, point color and grading code in `engine.js` and `shaders.js`; Color sections in `panels.js`; `autoWB`, `matchLook` in `recipes.js` |
| Masking | `js/ai.js`, `js/ai-worker.js` | Masks tool in `panels.js`; brush and overlay in `stage.js` |
| Retouching | `js/heal.js`, `js/heal-worker.js` | Retouch tool in `panels.js`; `openEyes` in `dialogs.js` |
| Sharpening and noise | new `js/detail-*.js` | Detail code in `engine.js` and `shaders.js`; Detail section in `panels.js`; `upscaleDlg` in `dialogs.js` |
| Crop, lens, lens blur and merges | `js/geometry.js`, `data/lenses.json`, `js/merge.js`, `js/cv-worker.js` | Crop tool in `panels.js` and `stage.js`; Optics, Geometry and Lens blur sections in `panels.js`; the bokeh shader; `mergeDlg` in `dialogs.js` |
| Presets | `js/presets.js`, `js/preset-io.js`, `js/recipes.js`, `css/presets.css`, `tools/build-presets.mjs`, `looks/`, `data/luts.json`, `data/presets.json` | grain and vignette in `shaders.js`, `engine.js` and the Effects section of `panels.js` |
| Library and search | `js/library.js`, `js/views.js` | `compare`, `duplicates` in `dialogs.js` |
| Import, export and sharing | `js/export.js`, `js/connect.js` | import and export dialogs in `dialogs.js` |
| Phone layout and design | `css/app.css`, `index.html`, `js/icons.js` | top bar, tool strip and view switching in `main.js`; buttons, menus, dialogs and toasts in `util.js`; small layout and touch edits in `panels.js`, `stage.js` and `library.js` |
| Speed and reliability | `js/store.js`, `js/core.js` | render scheduling in `engine.js` and `stage.js` |

Ask the photo owner before you:

- change `js/main.js`, `js/params.js`, `js/util.js` or `index.html` in more than a few lines
- rename or remove an exported function
- change what is saved in the browser's database, or the meaning of an existing setting. Photos people have already edited must look the same after an update.
- add more than four files in total. The hosted page allows 256 files, and we are close to that.
- add a file over 5 MB or a new dependency

Put new code in a new module and import it where it is needed. Two branches adding a block to the same long file is the most common conflict.

Styles for a feature go in their own file, `css/<area>.css`, linked from `index.html` after `app.css`. Leave `app.css` to the design branch, and use its existing colors and spacing.

`js/icons.js` holds only the Lucide icons in use. Add one by copying its inner SVG from the `lucide-static` package.

## Rules

- **Nothing generated.** Photos, looks, icons, sounds and models come from the web, with a licence that allows it. Add the source to `CREDITS.md` and to `data/credits.json`.
- **Free and local.** Everything works without a key or an account. Paid AI is optional, through the user's own key.
- **Phone first.** Check every change at 390 px wide as well as on desktop. Touch targets are at least 44 px.
- **Safari.** Do not use `ctx.filter` on a 2D canvas, because Safari on iPhone ignores it. The uses still in the code are being replaced.
- **Hosted page limits.** The app also runs as a hosted page that blocks `alert`, `confirm`, `prompt`, `window.open`, `<a download>` and requests to other sites. Use `confirmDlg`, `promptDlg` and `toast` from `util.js`, and `save` from `export.js`. Raw camera files and `.onnx` files are not served there, so they ship as base64 JSON.
- **No secrets or personal photos.** This repository is public.
- **Do not reformat files.** The code is formatted with Prettier, using `.prettierrc`. Format only what you changed.

## Tests

```
npm i --no-save playwright-core     # only if it is not installed already
node tests/run.mjs tests/smoke.js                  # one script, desktop
node tests/run.mjs tests/smoke.js 390 800          # phone size
ENGINE=webkit node tests/run.mjs tests/smoke.js    # Safari's engine
node tests/all.mjs smoke storage graphics-reset    # these scripts, both engines, both sizes
node tests/all.mjs                                 # everything, about half an hour
```

The runner starts its own server and uses Chrome (set `CHROME` if it is not at `/usr/bin/google-chrome`). Safari's engine is WebKit for Linux, from `apt install webkit2gtk-driver xvfb`. It is the engine iPhones use, but not the same build, so it finds most Safari bugs and not all. A script that needs something only Chrome offers, such as picking files, says `SKIP` from that point on.

Screenshots go to `tests/out/`. Look at them, because a passing script does not tell you whether an edit looks right.

Before a hand-over, run your own script and `smoke` in both engines. `storage.js` checks that edits are never lost, and `graphics-reset.js` that the editor survives losing the graphics chip.

Add a script for your area as `tests/<area>.js`. `tests/pre.js` has helpers to open a photo, change settings, import files and add a mask.
