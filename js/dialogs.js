// Import, export, merges, upscaling, open eyes, look matching and compare.
import { upscale as enlarge } from './detail-enlarge.js';
import { app, engine, load, withPhoto, prepare, commit, renderCanvas, refreshThumb, batch, unpin, AI } from './core.js';
import { D, refresh, setBusy } from './stage.js';
import { lib, addPhoto, dbGet, dbPut, dbDel, dbKeys, thumbURL, saveKV, savePhoto, emit } from './store.js';
import { ACCEPT, RAW_EXT, IMG_EXT, kindOf, readExif, rawThumb, decode, MAXDIM } from './decode.js';
import { L, selected, refreshLib, setAll, rateRow, phash, ham, go, analyze, lookalikes, tellUndo } from './library.js';
import { matchTo, allPresets, presetRecipe } from './panels.js';
import { EXPORT_DEF, FORMATS, SPACES, can, exportOne, saveAll, nameFor } from './export.js';
import { complete, defaults, effective, isEdited } from './params.js';
import { h, btn, tbtn, toast, dialog, job, clone, uid, canvas, toBlob, clamp, sleep, fmtShutter } from './util.js';

const sha = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
async function quickThumb(blob, name) {
  const k = kindOf(name);
  let src, wide;
  if (k === 'raw') {
    const t = await rawThumb(blob);
    if (!t) return null;
    src = await createImageBitmap(t);
  } else if (k === 'img') src = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  else {
    const d = await decode(blob, name, 2048);
    if (d.img.data) return null;
    src = d.img;
    wide = d.wide;
  }
  const s = Math.min(1, 560 / Math.max(src.width, src.height)),
    c = canvas(src.width * s, src.height * s),
    x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  if (wide)
    x.putImageData(new ImageData(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { colorSpace: 'display-p3' }), 0, 0);
  const r = { blob: await toBlob(c, 'image/jpeg', 0.82), w: src.width, h: src.height, ph: phash(c) };
  src.close?.();
  return r;
}

// ---------- import ----------
export function pickFiles(dir) {
  const i = h('input', { type: 'file', multiple: true, accept: dir ? null : ACCEPT });
  if (dir) i.webkitdirectory = true;
  i.onchange = () => importDlg([...i.files]);
  i.click();
}
export async function dropFiles(dt) {
  const out = [];
  const walk = async (e) => {
    if (e.isFile) out.push(await new Promise((r, j) => e.file(r, j)));
    else if (e.isDirectory) {
      const rd = e.createReader();
      let b;
      do {
        b = await new Promise((r, j) => rd.readEntries(r, j));
        for (const x of b) await walk(x);
      } while (b.length);
    }
  };
  const es = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (es.length) for (const e of es) await walk(e);
  else out.push(...dt.files);
  importDlg(out);
}
export function importDlg(files) {
  const ok = files.filter((f) => RAW_EXT.test(f.name) || IMG_EXT.test(f.name) || f.type.startsWith('image/')),
    side = files.filter((f) => /\.xmp$/i.test(f.name)),
    other = files.length - ok.length - side.length;
  if (!ok.length) return toast(files.length ? 'None of those files are photos this app can read.' : 'No files chosen.');
  const pickd = new Set(ok),
    o = { name: '{name}', kw: '', cr: lib.settings.copyright || '', album: '', preset: '', dup: true, pair: true, folder: '' };
  const g = h('div.igrid'),
    cnt = h('p.hint');
  const urls = [];
  const show = (l) => {
    g.replaceChildren(
      ...l.slice(0, 400).map((f) => {
        const im =
          kindOf(f.name) === 'img' && f.size < 4e7
            ? h('img', { src: (urls.push(URL.createObjectURL(f)), urls.at(-1)), alt: '', loading: 'lazy' })
            : h('i.ph', f.name.split('.').pop().toUpperCase());
        const e = h(
          'button.ic' + (pickd.has(f) ? '.s' : ''),
          {
            onclick: () => {
              pickd.has(f) ? pickd.delete(f) : pickd.add(f);
              e.classList.toggle('s');
              up();
            },
          },
          im,
          h('span', f.name),
        );
        return e;
      }),
    );
  };
  const up = () => {
    cnt.textContent = `${pickd.size} of ${ok.length} will be imported${other ? `. ${other} other file${other > 1 ? 's' : ''} skipped` : ''}.`;
  };
  const filt = (t, f) =>
    tbtn(t, () => {
      pickd.clear();
      ok.filter(f).forEach((x) => pickd.add(x));
      show(ok);
      up();
    });
  show(ok);
  up();
  const fld = (l, k, ph, props) =>
    h(
      'label.fl',
      l,
      h('input', {
        type: 'text',
        value: o[k],
        placeholder: ph,
        oninput: (e) => {
          o[k] = e.target.value;
        },
        ...props,
      }),
    );
  const day = 864e5,
    hasRaw = ok.some((f) => RAW_EXT.test(f.name));
  dialog(
    'Import photos',
    [
      h(
        'div.row',
        filt('All', () => true),
        filt('None', () => false),
        hasRaw && filt('RAW only', (f) => RAW_EXT.test(f.name)),
        hasRaw && filt('No RAW', (f) => !RAW_EXT.test(f.name)),
        filt('Today', (f) => Date.now() - f.lastModified < day),
        filt('This week', (f) => Date.now() - f.lastModified < 7 * day),
      ),
      cnt,
      g,
      h(
        'details.mo',
        h('summary', 'Import options'),
        fld('Rename to', 'name', ''),
        h('p.hint', 'You can use {name} {date} {time} {n} {camera}.'),
        fld('Add keywords', 'kw', 'trip, family'),
        fld('Copyright', 'cr', ''),
        fld('Folder', 'folder', 'Keep empty for none'),
        h(
          'label.fl',
          'Add to album',
          h(
            'select',
            {
              onchange: (e) => {
                o.album = e.target.value;
              },
            },
            h('option', { value: '' }, 'None'),
            lib.albums.filter((a) => a.ids).map((a) => h('option', { value: a.id }, a.name)),
          ),
        ),
        h(
          'label.fl',
          'Apply a preset',
          h(
            'select',
            {
              onchange: (e) => {
                o.preset = e.target.value;
              },
            },
            h('option', { value: '' }, 'None'),
            allPresets().map((p) => h('option', { value: p.id }, `${p.group}: ${p.name}`)),
          ),
        ),
        h(
          'label.ck',
          h('input', {
            type: 'checkbox',
            checked: true,
            onchange: (e) => {
              o.dup = e.target.checked;
            },
          }),
          'Skip photos that are already here',
        ),
        hasRaw &&
          h(
            'label.ck',
            h('input', {
              type: 'checkbox',
              checked: true,
              onchange: (e) => {
                o.pair = e.target.checked;
              },
            }),
            'Stack RAW and JPEG pairs',
          ),
      ),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Import',
        primary: true,
        fn: () => {
          lib.settings.copyright = o.cr;
          saveKV('settings');
          doImport(
            ok.filter((f) => pickd.has(f)),
            o,
            side,
          );
        },
      },
    ],
    { wide: true, onclose: () => urls.forEach((u) => URL.revokeObjectURL(u)) },
  );
}
async function doImport(files, o, side = []) {
  let n = 0,
    dup = 0,
    re = 0;
  const ids = [],
    bad = [],
    pr = allPresets().find((p) => p.id === o.preset),
    stems = new Map(),
    { parsePreset } = await import('./recipes.js');
  const j = job(`Importing 0 of ${files.length}`);
  const keys = new Set((await dbKeys('files')).map(String));
  for (const f of files) {
    if (j.signal.aborted) break;
    try {
      const buf = await f.arrayBuffer(),
        id = await sha(buf),
        have = [...lib.photos.values()].filter((r) => r.file === id);
      if (have.length && !keys.has(id) && !have[0].src) {
        await dbPut('files', id, new Blob([buf], { type: f.type }));
        re += have.length;
        have.forEach(refreshThumb);
        continue;
      }
      if (have.length && o.dup) {
        dup++;
        continue;
      }
      if (!keys.has(id)) {
        await dbPut('files', id, new Blob([buf], { type: f.type }));
        keys.add(id);
      }
      const ex = await readExif(f),
        t = await quickThumb(f, f.name).catch((e) => {
          bad.push(`${f.name}: ${e.message}`);
          return null;
        });
      if (!t && kindOf(f.name) === 'img') continue;
      const { taken, gps, rating, keywords, caption, copyright, artist, ...exif } = ex;
      const rec = {
        id: uid(),
        name: f.name,
        file: id,
        kind: kindOf(f.name),
        rv: kindOf(f.name) === 'raw' ? undefined : 3, // read with its color profile
        w: t?.w,
        h: t?.h,
        size: f.size,
        added: Date.now(),
        taken: taken || f.lastModified,
        exif,
        gps,
        rating: clamp(rating || 0, 0, 5),
        keywords: [
          ...new Set([
            ...(keywords || []),
            ...o.kw
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean),
          ]),
        ],
        caption,
        artist,
        copyright: copyright || o.cr || undefined,
        folder: o.folder || (f.webkitRelativePath || '').split('/').slice(-2, -1)[0] || '',
        phash: t?.ph,
        p: complete({}),
      };
      if (rec.kind === 'raw') {
        rec.w = undefined;
        rec.h = undefined;
      }
      rec.name = nameFor(rec, o.name, n) + (f.name.match(/\.\w+$/)?.[0] || '');
      const sc = side.find(
        (s) =>
          s.name
            .replace(/\.xmp$/i, '')
            .replace(/\.\w{2,4}$/, '')
            .toLowerCase() === f.name.replace(/\.\w+$/, '').toLowerCase(),
      );
      if (sc)
        try {
          rec.p = complete(parsePreset(await sc.text(), sc.name).p);
        } catch {}
      if (pr) rec.p = presetRecipe(rec.p, pr);
      const st = f.name.replace(/\.\w+$/, '').toLowerCase();
      if (o.pair) {
        if (stems.has(st)) {
          const a = stems.get(st);
          a.stack ||= uid();
          rec.stack = a.stack;
        } else stems.set(st, rec);
      }
      if (t) await setThumbQuiet(rec, t.blob);
      addPhoto(rec);
      ids.push(rec.id);
      n++;
      if (!t || pr || sc) refreshThumb(rec);
    } catch (e) {
      bad.push(`${f.name}: ${e.message}`);
      if (e.name === 'QuotaExceededError') break;
    }
    j.set((n + dup + re) / files.length, `Importing ${n + dup + re} of ${files.length}`);
    await sleep(0);
  }
  j.done();
  if (o.album && ids.length) {
    lib.albums.find((a) => a.id === o.album)?.ids.push(...ids);
    saveKV('albums');
  }
  if (ids.length) {
    go({ type: 'all' });
    L.sort = 'added';
    L.desc = true;
    refreshLib();
    emit('view', 'library');
  }
  toast(
    [
      n && `Imported ${n}.`,
      dup && `${dup} already here.`,
      re && `Relinked ${re} missing photo${re > 1 ? 's' : ''}.`,
      bad.length && `${bad.length} could not be read: ${bad[0]}`,
    ]
      .filter(Boolean)
      .join(' ') || 'Nothing imported.',
    bad.length ? 8000 : 4500,
    n ? { label: 'Analyze for search', fn: () => analyze(ids.map((i) => lib.photos.get(i)).filter(Boolean)) } : null,
  );
}
const setThumbQuiet = async (rec, b) => {
  await dbPut('thumbs', rec.id, b);
  rec.tv = 1;
};
export async function addResult(blob, name, from, extra = {}) {
  const buf = await blob.arrayBuffer(),
    id = await sha(buf);
  await dbPut('files', id, blob);
  const rec = {
    ...clone({
      exif: from?.exif || {},
      gps: from?.gps,
      keywords: from?.keywords || [],
      folder: from?.folder || '',
      copyright: from?.copyright,
      artist: from?.artist,
      attr: from?.attr,
    }),
    id: uid(),
    name,
    file: id,
    kind: kindOf(name),
    rv: kindOf(name) === 'raw' ? undefined : 3, // read with its color profile
    size: blob.size,
    added: Date.now(),
    taken: from?.taken || Date.now(),
    p: defaults(),
    ...extra,
  };
  addPhoto(rec);
  refreshThumb(rec);
  return rec;
}

// ---------- export ----------
const PART = 3e8; // bigger exports are saved as several ZIP files, so phones do not run out of memory
export function exportDlg() {
  const rs = selected();
  if (!rs.length) return toast('Select some photos first.');
  const o = { ...clone(EXPORT_DEF), ...clone(lib.settings.exp || {}) };
  o.wm = { ...EXPORT_DEF.wm, ...o.wm };
  const b = h('div.exp');
  dbGet('kv', 'wmImage').then((x) => {
    if (x && !o.wm.file) {
      o.wm.file = x;
      f();
    }
  });
  const sets = (lib.settings.expSets ||= []);
  const sel = (l, k, opts, ob = o) =>
    h(
      'label.fl',
      l,
      h(
        'select',
        {
          onchange: (e) => {
            const v = e.target.value;
            ob[k] = isFinite(v) && v !== '' ? +v : v;
            f();
          },
        },
        opts.map(([v, t]) => h('option', { value: v, selected: String(ob[k]) === String(v) }, t)),
      ),
    );
  const num = (l, k, mn, mx, ob = o) =>
    h(
      'label.fl',
      l,
      h('input', {
        type: 'number',
        min: mn,
        max: mx,
        value: ob[k] ?? '',
        onchange: (e) => {
          ob[k] = clamp(+e.target.value || 0, mn, mx);
        },
      }),
    );
  const rng = (l, k, mn, mx, ob = o) => {
    const v = h('b', ob[k]);
    return h(
      'label.fl',
      h('span', l + ' ', v),
      h('input', {
        type: 'range',
        min: mn,
        max: mx,
        value: ob[k],
        oninput: (e) => {
          ob[k] = +e.target.value;
          v.textContent = e.target.value;
        },
      }),
    );
  };
  const Q = [
    ['Web', { fmt: 'jpeg', q: 82, size: 'long', px: 2048, sharp: 'screen', space: 'srgb', meta: 'copyright', up: 1 }],
    ['Instagram', { fmt: 'jpeg', q: 90, size: 'width', px: 1080, sharp: 'screen', space: 'srgb', meta: 'copyright', up: 1 }],
    ['Full quality', { fmt: 'jpeg', q: 96, size: 'full', sharp: 'none', space: 'srgb', meta: 'all', up: 1 }],
    ['Print', { fmt: 'tiff', size: 'full', sharp: 'glossy', meta: 'all', up: 1 }],
    ['Archive', { fmt: 'xmp' }],
  ];
  const f = () => {
    const lossy = ['jpeg', 'hdrjpeg', 'webp'].includes(o.fmt),
      raster = !['original', 'xmp'].includes(o.fmt),
      canv = can.finish(o.fmt);
    if (o.space === 'prophoto' && !can.deep(o.fmt)) o.space = 'adobe';
    const ext = FORMATS[o.fmt][1] || rs[0].name.split('.').pop();
    b.replaceChildren(
      ...[
        h(
          'div.chips.scroll',
          [...Q, ...sets.map((s) => [s.name, s.o])].map(([n, v]) =>
            h(
              'button',
              {
                onclick: () => {
                  Object.assign(o, clone(v));
                  o.wm = { ...EXPORT_DEF.wm, ...o.wm };
                  f();
                },
              },
              n,
            ),
          ),
        ),
        sel(
          'Format',
          'fmt',
          Object.entries(FORMATS).map(([k, v]) => [k, v[0]]),
        ),
        o.fmt === 'dng' && h('p.hint', 'A 16-bit linear DNG with your edits applied. To keep the untouched RAW, choose Original file.'),
        o.fmt === 'hdrjpeg' &&
          h(
            'p.hint',
            'Looks normal on ordinary screens and brighter on HDR screens. The extra highlight detail comes from RAW files and HDR merges.',
          ),
        o.fmt === 'original' && h('p.hint', 'The file exactly as you imported it.'),
        lossy && rng('Quality', 'q', 30, 100),
        o.fmt === 'jpeg' && num('Limit file size to (KB, 0 for no limit)', 'limit', 0, 1e5),
        raster &&
          sel('Size', 'size', [
            ['full', 'Full size'],
            ['long', 'Long edge'],
            ['short', 'Short edge'],
            ['width', 'Width'],
            ['height', 'Height'],
            ['mp', 'Megapixels'],
          ]),
        raster && o.size !== 'full' && num(o.size === 'mp' ? 'Megapixels' : 'Pixels', 'px', 1, 16000),
        can.up(o.fmt) &&
          sel('AI enlarge', 'up', [
            [1, 'Off'],
            [2, '2×'],
            [3, '3×'],
            [4, '4×'],
          ]),
        can.space(o.fmt) &&
          sel(
            'Color space',
            'space',
            Object.entries(SPACES)
              .filter(([k]) => k !== 'prophoto' || can.deep(o.fmt))
              .map(([k, v]) => [k, v.name]),
          ),
        canv &&
          sel('Output sharpening', 'sharp', [
            ['none', 'None'],
            ['screen', 'For screens'],
            ['glossy', 'For glossy paper'],
            ['matte', 'For matte paper'],
          ]),
        can.meta(o.fmt) &&
          sel('Metadata', 'meta', [
            ['all', 'Everything'],
            ['nogps', 'Everything except location'],
            ['copyright', 'Copyright only'],
            ['none', 'None'],
          ]),
        canv &&
          h(
            'label.ck',
            h('input', {
              type: 'checkbox',
              checked: o.wm.on,
              onchange: (e) => {
                o.wm.on = e.target.checked;
                f();
              },
            }),
            'Add a watermark',
          ),
        canv &&
          o.wm.on &&
          h(
            'div.card',
            h(
              'label.fl',
              'Text',
              h('input', {
                type: 'text',
                value: o.wm.text,
                placeholder: '© Your name',
                oninput: (e) => {
                  o.wm.text = e.target.value;
                },
              }),
            ),
            h(
              'label.fl',
              o.wm.file ? `Image: ${o.wm.file.name || 'your last logo'}. It is used instead of the text.` : 'Or an image (PNG)',
              h('input', {
                type: 'file',
                accept: 'image/*',
                onchange: (e) => {
                  o.wm.file = e.target.files[0];
                  if (o.wm.file) dbPut('kv', 'wmImage', o.wm.file).catch(() => {});
                  f();
                },
              }),
            ),
            o.wm.file &&
              tbtn('Remove the image', () => {
                delete o.wm.file;
                dbDel('kv', 'wmImage');
                f();
              }),
            sel(
              'Position',
              'pos',
              [
                ['tl', 'Top left'],
                ['tc', 'Top center'],
                ['tr', 'Top right'],
                ['ml', 'Middle left'],
                ['mc', 'Center'],
                ['mr', 'Middle right'],
                ['bl', 'Bottom left'],
                ['bc', 'Bottom center'],
                ['br', 'Bottom right'],
              ],
              o.wm,
            ),
            rng('Size', 'size', 5, 60, o.wm),
            rng('Opacity', 'opacity', 5, 100, o.wm),
          ),
        h(
          'label.fl',
          'File name',
          h('input', {
            type: 'text',
            value: o.name,
            oninput: (e) => {
              o.name = e.target.value;
              ex.textContent = `Example: ${nameFor(rs[0], o.name)}.${ext}`;
            },
          }),
        ),
        ex,
      ].filter(Boolean),
    );
    ex.textContent = `Example: ${nameFor(rs[0], o.name)}.${ext}`;
  };
  const ex = h('p.hint');
  f();
  const keepIt = () => {
    const w = { ...o.wm };
    delete w.file;
    delete w.img;
    return { ...o, wm: w };
  };
  const run = async (share) => {
    lib.settings.exp = clone(keepIt());
    saveKV('settings');
    let files = [],
      size = 0,
      part = 0;
    const flush = async (last) => {
      if (!files.length) return;
      const l = files;
      files = [];
      size = 0;
      if (!last || part) part++;
      await deliver(l, share, part ? `Latent export part ${part}` : undefined);
    };
    // Stopping saves what is finished; Resume then saves the rest.
    await batch(
      'Exporting',
      rs,
      async (r, j) => {
        const k = rs.indexOf(r);
        const out = await exportOne(r, o, k, (v) => j.set((k + v) / rs.length), j.signal);
        const add = out.reduce((n, f) => n + f[1].size, 0);
        if (!share && size && size + add > PART) await flush();
        files.push(...out);
        size += add;
      },
      (res) => flush(!res.stopped),
    );
  };
  const deliver = async (files, share, name) => {
    if (share && navigator.canShare) {
      const fs = files.map(([n, bl]) => new File([bl], n, { type: bl.type }));
      if (navigator.canShare({ files: fs })) {
        try {
          await navigator.share({ files: fs });
          return;
        } catch (e) {
          if (e.name === 'AbortError') return;
        }
      }
    }
    toast(files.length > 1 ? `${files.length} files are ready.` : `${files[0][0]} is ready.`, 9000, {
      label: 'Save',
      fn: () => saveAll(files, name),
    });
    saveAll(files, name).then((ok) => ok && toast('Saved.'));
  };
  dialog(
    `Export ${rs.length} photo${rs.length > 1 ? 's' : ''}`,
    b,
    [
      {
        label: 'Save these settings',
        fn: async () => {
          const { promptDlg } = await import('./util.js');
          const n = await promptDlg('Export preset name', '');
          if (n) {
            sets.push({ name: n, o: clone(keepIt()) });
            saveKV('settings');
            f();
          }
          return false;
        },
      },
      navigator.share && {
        label: 'Share',
        fn: () => {
          run(true);
        },
      },
      {
        label: 'Export',
        primary: true,
        fn: () => {
          run();
        },
      },
    ].filter(Boolean),
    { wide: true },
  );
}

// ---------- merges ----------
export function mergeDlg() {
  const rs = selected();
  if (rs.length < 2) return toast('Select two or more photos to merge.');
  const o = { align: true, deghost: true, projection: 'auto', warp: 100 };
  const ck = (l, k) =>
    h(
      'label.ck',
      h('input', {
        type: 'checkbox',
        checked: o[k],
        onchange: (e) => {
          o[k] = e.target.checked;
        },
      }),
      l,
    );
  const w = h('b', '100');
  const go2 = (k) => {
    d.close();
    runMerge(k, rs, o);
  };
  const d = dialog(`Merge ${rs.length} photos`, [
    h(
      'div.opt',
      h('h4', 'HDR'),
      h('p.hint', 'Combines different exposures of the same view into one photo with the full brightness range.'),
      ck('Line up handheld shots', 'align'),
      ck('Remove ghosts of moving things', 'deghost'),
      tbtn('Merge to HDR', () => go2('hdr'), '.pri'),
    ),
    h(
      'div.opt',
      h('h4', 'Panorama'),
      h('p.hint', 'Stitches overlapping shots. Works across rows and columns.'),
      h(
        'label.fl',
        'Shape',
        h(
          'select',
          {
            onchange: (e) => {
              o.projection = e.target.value;
            },
          },
          h('option', { value: 'auto' }, 'Automatic'),
          h('option', { value: 'spherical' }, 'Very wide or several rows (spherical)'),
          h('option', { value: 'cylindrical' }, 'Wide (cylindrical)'),
          h('option', { value: 'perspective' }, 'Flat, straight lines (perspective)'),
        ),
      ),
      h(
        'label.fl',
        h('span', 'Boundary warp ', w),
        h('input', {
          type: 'range',
          min: 0,
          max: 100,
          value: 100,
          oninput: (e) => {
            o.warp = +e.target.value;
            w.textContent = e.target.value;
          },
        }),
      ),
      tbtn('Stitch panorama', () => go2('pano'), '.pri'),
    ),
    h(
      'div.opt',
      h('h4', 'Focus stack'),
      h('p.hint', 'Keeps the sharpest part of each shot.'),
      tbtn('Stack focus', () => go2('focus'), '.pri'),
    ),
  ]);
}
async function runMerge(kind, rs, o) {
  const M = await import('./merge.js'),
    j = job({ hdr: 'Merging HDR', pano: 'Stitching panorama', focus: 'Stacking focus' }[kind]);
  try {
    const nm = rs[0].name.replace(/\.\w+$/, '');
    let rec;
    if (kind === 'hdr') {
      const items = [];
      for (const r of rs) items.push({ s: await load(r, true), rec: r });
      try {
        const m = await M.mergeHDR(engine(), items, {
          ...o,
          side: MAXDIM,
          area: MAXDIM > 4096 ? 5e7 : 1.6e7,
          signal: j.signal,
          onp: (v) => j.set(v),
        });
        rec = await addResult(m.blob, nm + '-HDR.hdr', rs[0], { w: m.w, h: m.h });
        toast(`HDR merged from ${rs.length} photos covering ${m.stops} stops.`, 5000);
      } finally {
        rs.forEach(unpin);
      }
    } else if (kind === 'pano') {
      const load = (i, long) =>
        withPhoto(rs[i], async (s) => ({ size: engine().size(s, effective(rs[i].p)), canvas: await renderCanvas(rs[i], long) }));
      const m = await M.mergePano(rs.length, load, {
        ...o,
        side: MAXDIM,
        area: MAXDIM > 4096 ? 6e7 : 1.6e7,
        signal: j.signal,
        onp: (v) => j.set(v),
      });
      rec = await addResult(await toBlob(m.canvas, 'image/jpeg', 0.95), nm + '-pano.jpg', rs[0], { w: m.canvas.width, h: m.canvas.height });
      const left = m.total - m.used;
      toast(
        `Stitched ${m.used} of ${m.total} photos.` + (left ? ` ${left === 1 ? 'One did' : left + ' did'} not overlap the others.` : ''),
        5000,
      );
    } else {
      const cv = [];
      const long = rs.length > 6 ? 1600 : 2400;
      for (const r of rs) {
        cv.push(await renderCanvas(r, long));
        j.set((0.1 * cv.length) / rs.length);
      }
      const w = cv[0].width,
        hh = cv[0].height;
      const c2 = cv.map((c) => {
        if (c.width === w && c.height === hh) return c;
        const t = canvas(w, hh);
        t.getContext('2d').drawImage(c, 0, 0, w, hh);
        return t;
      });
      const c = await M.mergeFocus(c2, { onp: (v) => j.set(v) });
      rec = await addResult(await toBlob(c, 'image/jpeg', 0.95), nm + '-focus.jpg', rs[0], { w: c.width, h: c.height });
    }
    if (rec) emit('goto', rec);
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message, 7000);
  }
  j.done();
}

// ---------- AI enlarge ----------
export function upscaleDlg() {
  const r = selected()[0];
  if (!r) return;
  let k = 2,
    dn = r.p.deepNR || r.p.dn > 0;
  dialog(
    'Enlarge with AI',
    [
      h(
        'p.hint',
        'Makes a new, larger photo with sharper detail, next to the original. Your edits are included. This runs on your device, so large photos take a while; you can keep working.',
      ),
      h(
        'label.fl',
        'Size',
        h(
          'select',
          {
            onchange: (e) => {
              k = +e.target.value;
            },
          },
          [2, 3, 4].map((v) =>
            h('option', { value: v }, `${v}×  (${Math.round((r.w || 0) * r.p.crop.w) * v} × ${Math.round((r.h || 0) * r.p.crop.h) * v})`),
          ),
        ),
      ),
      h(
        'label.ck',
        h('input', {
          type: 'checkbox',
          checked: dn,
          onchange: (e) => {
            dn = e.target.checked;
          },
        }),
        'Remove noise first',
      ),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Enlarge',
        primary: true,
        fn: () => {
          upscaleRun(r, k, dn);
        },
      },
    ],
  );
}
async function upscaleRun(r, k, dn) {
  const j = job(`Enlarging ${r.name}`);
  try {
    const p0 = r.p,
      p = dn && !p0.nr && !p0.dn ? { ...p0, dn: 80, off: { ...p0.off, detail: false } } : p0,
      c = await renderCanvas(r, 4096, { p });
    if (c.width * c.height * k * k > 1.6e8)
      throw new Error('That would be larger than a browser can hold. Try a smaller size or crop first.');
    const u = await enlarge(c, k === 2 ? 2 : 4, (v) => j.set(v), j.signal);
    let o = u;
    if (k === 3) {
      o = canvas(c.width * 3, c.height * 3);
      const x = o.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(u, 0, 0, o.width, o.height);
    }
    const rec = await addResult(await toBlob(o, 'image/jpeg', 0.94), r.name.replace(/\.\w+$/, '') + `-${k}x.jpg`, r, {
      w: o.width,
      h: o.height,
    });
    toast(`${rec.name} is ready.`, 7000, { label: 'Open', fn: () => emit('goto', rec) });
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message, 6000);
  }
  j.done();
}

// ---------- open eyes: borrow them from another shot of the same person ----------
export async function openEyes() {
  const rec = D.rec,
    s = D.s,
    E = engine();
  setBusy('Looking at faces');
  let F;
  try {
    F = await AI.faces(E, s);
  } catch (e) {
    toast(e.message);
    return;
  } finally {
    setBusy('');
  }
  if (!F.length) return toast('No faces found in this photo.');
  const others = [...lib.photos.values()].filter((r) => r.file !== rec.file);
  const cands = [];
  for (const r of others)
    for (const f of r.faces || [])
      if (f.emb && Math.min(...f.open) > 0.5)
        for (let i = 0; i < F.length; i++)
          if (F[i].emb && AI.samePerson(F[i].emb, f.emb) > 0.5) cands.push({ r, f, i, v: Math.min(...f.open) + f.focus });
  const un = others.filter((r) => !r.faces).length;
  cands.sort((a, b) => b.v - a.v);
  const list = h('div.igrid');
  const put = async (r, i) => {
    d.close();
    setBusy('Opening eyes');
    try {
      await transplant(rec, s, F[i], r);
      toast('Eyes replaced. Change the strength or delete it under Retouch.', 5000);
    } catch (e) {
      toast(e.message, 6000);
    }
    setBusy('');
  };
  for (const c of cands.slice(0, 24)) {
    const im = h('img', { alt: c.r.name });
    thumbURL(c.r).then((u) => {
      im.src = u;
    });
    list.append(h('button.ic', { onclick: () => put(c.r, c.i) }, im, h('span', `${c.r.name}, face ${c.i + 1}`)));
  }
  const wi = F.map((f, i) => [Math.min(...f.open), i]).sort((a, b) => a[0] - b[0])[0][1];
  const d = dialog('Open closed eyes', [
    h(
      'p.hint',
      cands.length
        ? 'Choose a photo of the same person with open eyes. Their real eyes are copied over and matched in color.'
        : 'Choose another photo of the same person with open eyes. Similar head angle works best.',
    ),
    un > 0 && !cands.length && h('p.hint', `${un} photos have not been analyzed yet. Analyzing them finds matching faces for you.`),
    list,
    h(
      'div.row',
      un > 0 &&
        tbtn(
          'Analyze library',
          () => {
            d.close();
            analyze(others.filter((r) => !r.faces));
          },
          '',
          'scan-search',
        ),
      tbtn(
        'Choose from all photos',
        async () => {
          d.close();
          const r = await choosePhoto('Photo with open eyes', others);
          if (r) put(r, wi);
        },
        '',
        'images',
      ),
    ),
  ]);
}
async function transplant(rec, s, f, src) {
  const E = engine(),
    g = await withPhoto(src, async (t) => {
      const fs = await AI.faces(E, t);
      if (!fs.length) throw new Error('No face found in that photo.');
      let b = fs[0],
        bv = -9;
      for (const x of fs) {
        const v = x.emb && f.emb ? AI.samePerson(x.emb, f.emb) : x.box[2];
        if (v > bv) {
          bv = v;
          b = x;
        }
      }
      await prepare(t, src.p);
      const L = 2600,
        k = Math.min(1, L / Math.max(t.w, t.h));
      const pl = E.pixels(t, { ...defaults(), lensOn: false }, Math.round(t.w * k), Math.round(t.h * k));
      const c = canvas(pl.width, pl.height);
      c.getContext('2d').putImageData(pl, 0, 0);
      return { f: b, c };
    });
  const heals = [];
  const pl = AI.plain(E, s);
  for (const ids of [
    [33, 133, AI.IDX.eyeR, AI.IDX.browR],
    [362, 263, AI.IDX.eyeL, AI.IDX.browL],
  ]) {
    const [a, b] = ids,
      A = f.lm[a],
      B = f.lm[b],
      p = g.f.lm[a],
      q = g.f.lm[b];
    const W = s.tw,
      H = s.th,
      w = Math.hypot((B[0] - A[0]) * W, (B[1] - A[1]) * H),
      cx = ((A[0] + B[0]) / 2) * W,
      cy = ((A[1] + B[1]) / 2) * H,
      bw = Math.ceil(w * 1.9),
      bh = Math.ceil(w * 1.25),
      x0 = cx - bw / 2,
      y0 = cy - bh / 2;
    const sw = Math.hypot((q[0] - p[0]) * g.c.width, (q[1] - p[1]) * g.c.height),
      k = w / sw,
      rot = Math.atan2((B[1] - A[1]) * H, (B[0] - A[0]) * W) - Math.atan2((q[1] - p[1]) * g.c.height, (q[0] - p[0]) * g.c.width);
    const t = canvas(bw, bh),
      x = t.getContext('2d', { willReadFrequently: true });
    x.translate(bw / 2, bh / 2);
    x.rotate(rot);
    x.scale(k, k);
    x.translate((-(p[0] + q[0]) / 2) * g.c.width, (-(p[1] + q[1]) / 2) * g.c.height);
    x.imageSmoothingQuality = 'high';
    x.drawImage(g.c, 0, 0);
    const d = x.getImageData(0, 0, bw, bh),
      base = canvas(bw, bh),
      y = base.getContext('2d', { willReadFrequently: true });
    y.drawImage(pl.c, (x0 / W) * pl.W, (y0 / H) * pl.H, (bw / W) * pl.W, (bh / H) * pl.H, 0, 0, bw, bh);
    const o = y.getImageData(0, 0, bw, bh).data;
    const gain = [1, 1, 1],
      el = (i, j) => Math.hypot((i - bw / 2) / (bw * 0.46), (j - bh / 2) / (bh * 0.44));
    for (let c = 0; c < 3; c++) {
      let m1 = 0,
        m2 = 0;
      for (let j = 0; j < bh; j += 2)
        for (let i = 0; i < bw; i += 2) {
          const e = el(i, j);
          if (e < 0.78 || e > 1.05) continue;
          const z = (j * bw + i) * 4;
          m1 += o[z + c];
          m2 += d.data[z + c];
        }
      gain[c] = clamp(m1 / (m2 || 1), 0.5, 2);
    }
    for (let j = 0; j < bh; j++)
      for (let i = 0; i < bw; i++) {
        const z = (j * bw + i) * 4,
          e = el(i, j);
        for (let c = 0; c < 3; c++) d.data[z + c] = clamp(d.data[z + c] * gain[c], 0, 255);
        d.data[z + 3] = d.data[z + 3] * clamp((1 - e) * 3.2);
      }
    const key = `patch:${rec.file}:${uid()}`;
    await dbPut('bitmaps', rec.file + ':' + key, { data: d.data, w: bw, h: bh });
    heals.push({
      id: uid(),
      mode: 'patch',
      label: 'Open eye',
      key: rec.file + ':' + key,
      box: [x0 / W, y0 / H, bw / W, bh / H].map((v) => +v.toFixed(5)),
      opacity: 100,
    });
  }
  rec.p.heals.push(...heals);
  await refresh();
  await commit(rec, 'Open eyes');
}
export function choosePhoto(title, rs = [...lib.photos.values()]) {
  return new Promise((r) => {
    let out = null;
    const g = h(
      'div.igrid',
      rs.slice(0, 600).map((x) => {
        const im = h('img', { alt: x.name, loading: 'lazy' });
        thumbURL(x).then((u) => {
          im.src = u || '';
        });
        return h(
          'button.ic',
          {
            onclick: () => {
              out = x;
              d.close();
            },
          },
          im,
          h('span', x.title || x.name),
        );
      }),
    );
    const d = dialog(title, g, [], { wide: true, onclose: () => r(out) });
  });
}
export async function matchDlg() {
  const r = await choosePhoto(
    'Match the look of',
    [...lib.photos.values()].filter((x) => x !== D.rec),
  );
  if (!r) return;
  setBusy('Matching');
  try {
    await matchTo(await renderCanvas(r, 700));
    toast(`Matched to ${r.title || r.name}.`);
  } catch (e) {
    toast(e.message);
  }
  setBusy('');
}

// ---------- compare and cull ----------
export function compare(root, rs) {
  let i = 0,
    two = rs.length > 1 && rs.length < 9 ? 'survey' : 'one',
    z = 1,
    px = 0.5,
    py = 0.5;
  const cache = new Map();
  const big = async (r, im) => {
    im.src = cache.get(r.id) || (await thumbURL(r)) || '';
    if (!cache.has(r.id)) {
      try {
        const u = URL.createObjectURL(await toBlob(await renderCanvas(r, 2000), 'image/jpeg', 0.88));
        cache.set(r.id, u);
        if (im.isConnected) im.src = u;
      } catch (e) {
        toast(e.message);
      }
    }
  };
  const paint = () => {
    rs = rs.filter((r) => lib.photos.has(r.id));
    if (!rs.length) return emit('view', 'library');
    i = clamp(i, 0, rs.length - 1);
    const show = two === 'survey' ? rs : two === 'pair' ? [rs[i], rs[(i + 1) % rs.length]] : [rs[i]];
    const cols =
      innerWidth < 900 ? (show.length > 1 ? (innerHeight > innerWidth && show.length < 3 ? 1 : 2) : 1) : Math.ceil(Math.sqrt(show.length));
    const g = h(
      'div.cmp',
      { style: { '--n': cols } },
      show.map((r) => {
        const im = h('img', { alt: r.name, draggable: false });
        big(r, im);
        const info = [
          r.sharp != null && (r.sharp > 0.4 ? 'Sharp' : r.sharp > 0.18 ? 'Slightly soft' : 'Soft'),
          r.faces?.length && (r.faces.some((f) => Math.min(...f.open) < 0.4) ? 'Eyes closed' : 'Eyes open'),
          r.exif?.f && 'f/' + r.exif.f,
          fmtShutter(r.exif?.t),
        ]
          .filter(Boolean)
          .join('  ');
        const v = h(
          'div.cv',
          {
            onclick: () => {
              if (moved) return;
              z = z > 1 ? 1 : 3;
              tr();
            },
          },
          im,
        );
        return h(
          'div.cc' + (r.flag === -1 ? '.rej' : ''),
          v,
          h(
            'div.cb',
            h('span', r.title || r.name),
            h('small', info),
            rateRow([r.id]),
            two === 'survey' &&
              btn('x', 'Take out of the comparison', () => {
                rs = rs.filter((q) => q !== r);
                paint();
              }),
            btn('sliders-horizontal', 'Edit', () => emit('goto', r)),
          ),
        );
      }),
    );
    let moved = false,
      dn = null;
    const tr = () =>
      g.querySelectorAll('img').forEach((im) => {
        im.style.transform = `scale(${z})`;
        im.style.transformOrigin = `${px * 100}% ${py * 100}%`;
      });
    g.onpointerdown = (e) => {
      dn = [e.clientX, e.clientY, px, py];
      moved = false;
      const b = e.target.closest('.cv')?.getBoundingClientRect();
      if (b && z === 1) {
        px = (e.clientX - b.left) / b.width;
        py = (e.clientY - b.top) / b.height;
      }
      dn[2] = px;
      dn[3] = py;
      dn[4] = b;
    };
    g.onpointermove = (e) => {
      if (!dn || z === 1 || !dn[4]) return;
      const dx = e.clientX - dn[0],
        dy = e.clientY - dn[1];
      if (Math.hypot(dx, dy) > 4) moved = true;
      px = clamp(dn[2] - dx / dn[4].width / (z - 1));
      py = clamp(dn[3] - dy / dn[4].height / (z - 1));
      tr();
    };
    g.onpointerup = g.onpointercancel = () => {
      dn = null;
    };
    tr();
    root.replaceChildren(
      h(
        'div.vh',
        btn('arrow-left', 'Back to library', () => emit('view', 'library')),
        h('b', two === 'survey' ? `${rs.length} photos` : `${i + 1} of ${rs.length}`),
        h(
          'div.chips',
          [
            ['one', 'One'],
            ['pair', 'Two'],
            ['survey', 'All'],
          ].map(([k, l]) =>
            h(
              'button',
              {
                'aria-pressed': two === k,
                disabled: k === 'survey' && rs.length > 12,
                onclick: () => {
                  two = k;
                  paint();
                },
              },
              l,
            ),
          ),
        ),
        h('span.sp'),
        btn('scan-search', 'Check focus and eyes', async () => {
          await analyze(rs.filter((r) => !r.faces));
          paint();
        }),
        btn('sparkles', 'Suggest the best', () => suggest(rs, paint)),
        btn('chevron-left', 'Previous', () => step(-1)),
        btn('chevron-right', 'Next', () => step(1)),
      ),
      g,
    );
  };
  const step = (d) => {
    i = (i + d + rs.length) % rs.length;
    paint();
  };
  const key = (e) => {
    if (!root.isConnected || app.view !== 'compare') return removeEventListener('keydown', key);
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (/^[0-5]$/.test(e.key)) {
      setAll([rs[i]], { rating: +e.key });
      two === 'one' ? step(1) : paint();
    } else if ('pxu'.includes(e.key)) {
      setAll([rs[i]], { flag: { p: 1, x: -1, u: 0 }[e.key] });
      two === 'one' ? step(1) : paint();
    }
  };
  addEventListener('keydown', key);
  paint();
}
async function suggest(rs, done) {
  await analyze(rs.filter((r) => !r.faces));
  const sc = (r) =>
    (r.sharp || 0) * 1.2 +
    (r.faces?.length ? r.faces.reduce((a, f) => a + Math.min(1, Math.min(...f.open) * 1.6) + f.focus, 0) / r.faces.length : 0.8);
  const groups = [];
  for (const r of rs) {
    const g = groups.find((q) => r.phash && q[0].phash && ham(q[0].phash, r.phash) < 14);
    g ? g.push(r) : groups.push([r]);
  }
  let n = 0;
  for (const g of groups) {
    g.sort((a, b) => sc(b) - sc(a));
    setAll([g[0]], { flag: 1 });
    n++;
  }
  toast(`Picked ${n} of ${rs.length}: the sharpest shot with open eyes from each group of similar photos.`, 6000);
  done();
}

// ---------- duplicates ----------
export async function duplicates(root) {
  const all = [...lib.photos.values()].filter((r) => !r.copy);
  const need = all.filter((r) => !r.phash);
  if (need.length)
    await batch('Comparing photos', need, async (r) => {
      const u = await thumbURL(r);
      const b = await createImageBitmap(await (await fetch(u)).blob());
      const c = canvas(b.width, b.height);
      c.getContext('2d').drawImage(b, 0, 0);
      r.phash = phash(c);
      savePhoto(r, true);
    });
  // The copy you worked on is the one to keep: picked, then rated, then edited, then RAW, then the most pixels.
  const worth = (r) => [r.flag || 0, r.rating || 0, +isEdited(r.p), +(r.kind === 'raw'), (r.w || 0) * (r.h || 0), r.size || 0];
  const better = (a, b) => {
    const x = worth(a),
      y = worth(b),
      i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? 0 : y[i] - x[i];
  };
  const apart = (lib.settings.notDup ||= []);
  let G = lookalikes(all.filter((r) => r.phash)).filter((g) => !apart.some((s) => g.every((r) => s.includes(r.id))));
  G.forEach((g) => g.sort(better));
  const keep = new Set(G.map((g) => g[0].id));
  const shown = 60;
  const group = (g) => {
    const cells = g.map((r) => {
      const im = h('img', { alt: r.name });
      thumbURL(r).then((u) => {
        im.src = u || '';
      });
      const st = h('small');
      const b = h(
        'button.ic',
        {
          title: 'Keep or drop this one',
          onclick: () => {
            keep.has(r.id) ? keep.delete(r.id) : keep.add(r.id);
            if (!g.some((x) => keep.has(x.id))) keep.add(r.id); // one of each group always stays
            mark();
          },
        },
        im,
        h('span', r.name),
        h(
          'small',
          [`${r.w || '?'} × ${r.h || '?'}`, r.kind === 'raw' && 'RAW', r.rating && '★'.repeat(r.rating), isEdited(r.p) && 'Edited']
            .filter(Boolean)
            .join('  '),
        ),
        st,
      );
      return { b, r, st };
    });
    const mark = () => {
      for (const { b, r, st } of cells) {
        const k = keep.has(r.id);
        b.classList.toggle('s', k);
        b.setAttribute('aria-pressed', k);
        st.textContent = k ? 'Keep' : 'Extra';
      }
      count();
    };
    const row = h(
      'div.dg',
      cells.map((c) => c.b),
      h(
        'div.dga',
        tbtn('Compare', () => {
          app.sel = new Set(g.map((r) => r.id));
          emit('compare');
        }),
        tbtn('Stack', () => {
          setAll(g, { stack: uid(), cover: undefined });
          drop();
          tellUndo(`Stacked ${g.length} photos.`);
        }),
        tbtn('Not the same', () => {
          apart.push(g.map((r) => r.id));
          saveKV('settings');
          drop();
        }),
      ),
    );
    const drop = () => {
      G = G.filter((x) => x !== g);
      row.remove();
      count();
    };
    mark();
    return row;
  };
  const extras = () => G.flatMap((g) => g.filter((r) => !keep.has(r.id)));
  const title = h('b'),
    pickBtn = tbtn('Review extras', () => {
      const ids = extras().map((r) => r.id);
      go({ type: 'ids', ids, name: 'Duplicates' });
      app.sel = new Set(ids);
      L.selecting = true;
      emit('view', 'library');
      refreshLib();
    });
  function count() {
    const n = extras().length;
    title.textContent = G.length ? `${G.length} group${G.length > 1 ? 's' : ''} of look-alikes` : 'No duplicates found';
    pickBtn.hidden = !n;
    pickBtn.lastChild.textContent = `Select ${n} extra${n === 1 ? '' : 's'}`;
  }
  const list = h('div.dups');
  const more = tbtn('Show more', () => fill());
  let at = 0;
  const fill = () => {
    list.append(...G.slice(at, (at += shown)).map(group));
    more.hidden = at >= G.length;
    list.append(more);
  };
  root.replaceChildren(
    h(
      'div.vh',
      btn('arrow-left', 'Back to library', () => emit('view', 'library')),
      title,
      h('span.sp'),
      pickBtn,
    ),
    h('p.hint.duh', { hidden: !G.length }, 'Tap a photo to keep it or mark it as an extra. Nothing is deleted from here.'),
    list,
  );
  fill();
  count();
}
