# Latent video editor

Plain ES modules, no build step. Serve the repository root over HTTP and open `video/index.html`.
Chrome, Edge, or Safari 26 and later. Format with `prettier --print-width 120 --single-quote --arrow-parens avoid`.

## Layout

| File | What it holds |
| --- | --- |
| `js/app.js` | App state `A` (`window.latentVideo`), playback, commands, picture handles, boot |
| `js/model.js` | Pure functions on the sequence: trim, split, ripple, place, keyframes, history |
| `js/timeline.js` | Desktop timeline |
| `js/edit-ops.js` | Trim, ripple, roll, slip, slide and sync repair, as pure functions (tests in `tests/`) |
| `js/timeline-tools.js` | Trim mode, extend edit, marker list, camera angle view |
| `js/touch.js`, `js/phone.js` | Phone timeline, toolbar, focused sheets, start screen |
| `js/panels.js` | Library, inspector and dialogs |
| `js/mods.js` | List of feature modules |
| `js/gl.js` | WebGL2 compositor, grade shader, effects, masks, transitions |
| `js/color.js` | Camera log, `.cube` import, hue curves, color ranges, scopes, shot matching and their panels (tests in `tests/color.test.mjs`) |
| `js/nodes.js` | Grade nodes as data: steps, adding, removing, copying a grade. No DOM (tests in `tests/nodes.mjs`) |
| `js/color-page.js` | Color page: node graph, palettes, clip strip, stills (tests in `tests/pages.mjs`) |
| `js/cut-page.js` | Cut page (overview, smart insert, close up) and Deliver page |
| `js/workspace.js` | The bar of pages at the bottom on desktop. `A.space(k)`, `A.page()`, `A.onPage` |
| `js/previews.js` | Moving previews in the libraries, green screen color picker |
| `js/keys.js` | Keyframe lanes and the easing graph |
| `js/media.js` | Decoding, frame cache, filmstrips, waveforms, storage |
| `js/projects.js` | Autosave, crash recovery, undo across reloads, versions, clean-up |
| `js/source.js` | Source viewer, in and out points, subclips, missing files, light copies |
| `js/audio.js`, `js/dsp.worker.js` | Live mix, offline mix, processing. `dsp.worker.js` is loaded twice: as a worker for whole clips, and as an audio worklet that runs the effect chains and the loudness meter |
| `js/studio.js` | Sound studio: effect chains (`snd[]` of `{ id, type, off, p }` on a clip, a track, a bus in `seq.buses[]` or `seq.master`; settings are listed in `SND` in `model.js`), console, meters, Balance the mix (tests in `tests/studio.mjs` and `tests/studio-dsp.mjs`) |
| `js/text.js` | Titles and captions |
| `js/ai.js`, `js/asr.worker.js` | On-device speech, people, faces, stabilizer, tracking |
| `js/base64.js` | Reads model files stored as base64 JSON (the hosted page refuses .bin, .tflite and .binarypb) |
| `js/export.js` | Encoding, presets, fitting the picture to another shape |
| `js/export-panel.js` | Export dialog and queue (`P.exportDialog`, `P.exportQueue`, `A.exports`) |
| `js/interchange.js` | Timelines for other editors: XML, OTIO, EDL. No DOM |

## Adding a feature

Put it in its own module that exports `mount(A, P, kit)` and add one line to `js/mods.js`.
`A` is the app, `P` the panels. `P.views.<tab> = body => {}` replaces an inspector tab and
`P.views.left.<tab>` a library tab. `kit` has `slider, param, keyBtn, section, reset, kindSel, setAll, drag, listSearch, cardFor`.
Wrap every edit in `A.edit('Label', () => {})`, which records undo and autosaves.

A section made with `kit.section(key, title, children)` gets `data-k="c-<key>"`. The phone sheets show sections by
that key, and turn several `.row` sliders in one section into chips with one large slider, so keep the existing keys:
`basic looks curves wheels hsl finish` (color), `text motion op speed stab crop trans masks fx keys` (clip), `lvl voice rack parts mix` (sound).

## Tests

`tests/*.mjs` drive Google Chrome through Playwright: `PW=$(npm root -g)/x.js node video/tests/saving.mjs`.

## Data

Project `{ v, app, id, name, media[], seqs[], active, cubes }`.
Marker `{ id, f, name, d (length), color, note }`. Clip markers are `clip.marks[] { id, t (seconds in the source), name, color }`.
Sequence `{ id, name, w, h, fps, tracks[], clips[], markers[], caps: { on, style, items[] }, master }`. Times are whole frames.
Track `{ id, kind: video|audio, name, vol, pan, mute, solo, lock, hide, nosync (stays put when other tracks ripple) }`. Video tracks run bottom to top.
Clip `{ id, tr, s, d, type: av|title|color|adjust|seq, m, in (seconds in the source), name, link, role, p, k, fx[], masks[], tin, tout, text, curves, hsl, lut, stab, hold, reverse, off }`.
`p` holds fixed values and `k` keyframes `{ t (seconds from the clip start), v, e }` under the same names (`e: 'bez'` adds its own curve, `b: [x1, y1, x2, y2]`); defaults are `DEF` in `model.js`.
`clip.log = { id, legal }` converts camera log before every other color step, even with `colorOff`; ids are the keys of `LOGS` in `color.js`.
`clip.nodes[] { id, name, join, off, blend, p, k, curves, hsl, huec, ranges, lut, key }` are grade nodes after the clip's own
grade, which is node 1. `join` is `'par'` or `'lay'`; without it a node works on the result so far. Read and write a node through
`A.graded(clip, i)`, and use `A.raw(view)` for the real clip. A node's windows are clip masks with `to: node.id`. `p.stills[]` holds saved stills.
`clip.huec = { hh, hs, hl, ls, ss }` holds hue curve points `[x, y]`, y 0.5 meaning no change. `clip.ranges[] { id, off, inv, p, k }` are
changes to one range of colors; the names and defaults are `RANGE` in `color.js`. Both run after the color mixer, ranges after the look.
`cubes[id] = { n, d, b, lo, hi }`: `b: 10` means packed 10-bit entries over the input range `lo` to `hi`, no `b` means 8-bit RGB.
Media `{ id, name, kind: video|image|audio, src, width, height, duration, fps, vfr, hasAudio, role, thumb, proxy, bin, mi, mo, file, base }`. `mi` and `mo` are the in and out points in seconds and are
used by `makeClips` when no range is given; `file` is the id of the item whose stored file a subclip shares; `base` is where a
camera stream's own clock starts.
Caption `{ id, s, e (seconds), text, words: [{ w, s, e, c }] }`.

Fields may be added. Do not rename or repurpose one: saved projects depend on them.

Credits are in `CREDITS.md`.
