// People, map, slideshow, PDF print and book, and web galleries.
import { slideshowVideo } from './slideshow.js';
import { app, renderCanvas, batch, AI } from './core.js';
import { lib, thumbURL, saveKV, savePhoto, on, emit } from './store.js';
import { selected, go, analyze, L, setAll, faceCrop, mergePeople, personName } from './library.js';
import { saveAll, save, nameFor, iccOf } from './export.js';
import { emptyState, h, icon, btn, tbtn, toast, dialog, canvas, toBlob, clamp, loadScript, loadJSON } from './util.js';
const back = () => btn('arrow-left', 'Back to library', () => emit('view', 'library'));

// ---------- people ----------
let seenOnce = false,
  shownIn = null;
on((t) => t === 'faces' && app.view === 'people' && shownIn && people(shownIn));
export async function people(root) {
  shownIn = root;
  const all = [...lib.photos.values()],
    G = new Map();
  for (const r of all) for (const f of r.faces || []) if (f.person) (G.get(f.person) || G.set(f.person, []).get(f.person)).push([r, f]);
  // Named people first, then the ones seen most. People seen in one photo only wait behind a button.
  const full = [...G].sort((a, b) => !!personName(b[0]) - !!personName(a[0]) || b[1].length - a[1].length),
    once = full.filter(([id, l]) => l.length < 2 && !personName(id)),
    list = seenOnce || full.length - once.length < 1 ? full : full.filter((x) => !once.includes(x)),
    un = all.filter((r) => !r.faces);
  const pick = new Set();
  // The average face of each person, to suggest that an unnamed group is someone already named.
  const mean = ([, fs]) => {
    const l = fs.filter((x) => x[1].emb).slice(0, 40);
    if (!l.length) return null;
    const m = l[0][1].emb.map((_, i) => l.reduce((a, x) => a + x[1].emb[i], 0)),
      n = Math.hypot(...m) || 1;
    return m.map((v) => v / n);
  };
  const known = full.filter(([id]) => personName(id)).map((x) => [x[0], mean(x)]);
  const guess = (x) => {
    if (personName(x[0]) || !known.length) return null;
    const m = mean(x),
      not = new Set(x[1].flatMap(([, f]) => f.not || []));
    let best = null,
      bs = 0.42;
    for (const [id, k] of known) {
      if (!m || !k || not.has(id)) continue;
      const v = AI.samePerson(m, k);
      if (v > bs) {
        bs = v;
        best = id;
      }
    }
    return best;
  };
  const g = h(
    'div.ppl',
    list.map(([id, fs]) => {
      const p = lib.people.find((q) => q.id === id) || (lib.people.push({ id, name: '' }), lib.people.at(-1)),
        c = h('canvas', { width: 180, height: 180 });
      faceCrop(c, ...fs[0]).catch(() => {});
      const sure = guess([id, fs]);
      const e = h(
        'div.pp',
        h(
          'button.pf',
          {
            onclick: () => {
              if (mrg) {
                pick.has(id) ? pick.delete(id) : pick.add(id);
                e.classList.toggle('s');
              } else {
                go({ type: 'person', id });
                emit('view', 'library');
              }
            },
          },
          c,
        ),
        h('input', {
          type: 'text',
          value: p.name,
          placeholder: 'Add a name',
          'aria-label': 'Name',
          onchange: (ev) => {
            const v = ev.target.value.trim(),
              same = v && lib.people.find((q) => q !== p && q.name.toLowerCase() === v.toLowerCase());
            if (same) {
              join([same.id, id]);
              return;
            }
            p.name = v;
            saveKV('people');
          },
        }),
        h('small', fs.length + (fs.length === 1 ? ' photo' : ' photos')),
        sure && tbtn(`Is this ${personName(sure)}?`, () => join([sure, id])),
      );
      return e;
    }),
  );
  let mrg = false;
  function join(ids) {
    mergePeople(ids[0], ids.slice(1));
    people(root);
  }
  if (list.length < full.length)
    g.append(
      h(
        'div.empty',
        { style: { gridColumn: '1 / -1' } },
        tbtn(`Show ${once.length} ${once.length === 1 ? 'person' : 'people'} seen once`, () => {
          seenOnce = true;
          people(root);
        }),
      ),
    );
  root.replaceChildren(
    h(
      'div.vh',
      back(),
      h('b', 'People'),
      h('span.sp'),
      un.length > 0 &&
        tbtn(
          `Find faces in ${un.length} photos`,
          async () => {
            await analyze(un);
            people(root);
          },
          '.pri',
          'scan-search',
        ),
      list.length > 1 &&
        tbtn('Merge', (e) => {
          if (mrg && pick.size > 1) return join([...pick]);
          mrg = !mrg;
          pick.clear();
          root.classList.toggle('mrg', mrg);
          e.currentTarget.lastChild.textContent = mrg ? 'Merge selected' : 'Merge';
          toast(mrg ? 'Tap everyone who is the same person, then press Merge selected.' : 'Merge cancelled.');
        }),
    ),
    list.length
      ? g
      : un.length
        ? emptyState('users', 'Find the people in your photos', 'Faces are found and grouped on your device. Nothing is uploaded.')
        : emptyState('users', 'No faces found', 'None of your photos show a face that could be found.'),
  );
}

// ---------- map ----------
export async function map(root, { set } = {}) {
  await loadScript('vendor/topojson.js');
  const W0 = await loadJSON('data/world.json'),
    land = topojson.feature(W0, W0.objects.countries).features;
  const c = h('canvas.map', { tabIndex: 0, 'aria-label': 'World map' }),
    pop = h('div.mpop', { hidden: true });
  let z = 1,
    cx = 0.5,
    cy = 0.42,
    pins = [];
  const mx = (lon) => (lon + 180) / 360,
    my = (lat) => {
      const s = Math.sin((clamp(lat, -85, 85) * Math.PI) / 180);
      return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    },
    inv = (u, v) => [(Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180) / Math.PI, u * 360 - 180];
  const paths = land.map((f) => {
    const p = new Path2D(),
      polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    let b = [9, 9, -9, -9];
    for (const poly of polys)
      for (const ring of poly) {
        let px = null;
        const rb = [9, 9, -9, -9];
        ring.forEach(([a, l], i) => {
          let x = mx(a);
          const y = my(l);
          if (px != null) {
            if (x - px > 0.5) x -= 1;
            else if (px - x > 0.5) x += 1;
          }
          px = x;
          {
            const b = rb;
            rb.splice(0, 4, Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y));
          }
          i ? p.lineTo(x, y) : p.moveTo(x, y);
        });
        p.closePath();
        if ((rb[2] - rb[0]) * (rb[3] - rb[1]) > (b[2] - b[0]) * (b[3] - b[1]) || b[0] === 9) b = rb;
      }
    return { p, b, n: f.properties.name };
  });
  const paint = () => {
    const R = c.getBoundingClientRect();
    if (!R.width) return;
    const d = Math.min(2, devicePixelRatio),
      w = (c.width = R.width * d),
      hh = (c.height = R.height * d),
      x = c.getContext('2d'),
      S = Math.max(w, hh * 1.3) * z;
    x.fillStyle = '#17222b';
    x.fillRect(0, 0, w, hh);
    x.save();
    x.translate(w / 2 - cx * S, hh / 2 - cy * S);
    x.scale(S, S);
    x.lineWidth = (d * 0.7) / S;
    x.fillStyle = '#34383a';
    x.strokeStyle = '#5d6467';
    for (const q of paths) {
      x.fill(q.p, 'evenodd');
      x.stroke(q.p);
    }
    x.restore();
    x.font = `${11 * d}px Geist`;
    x.textAlign = 'center';
    x.fillStyle = '#a5a5a9';
    for (const q of paths) {
      const bw = (q.b[2] - q.b[0]) * S;
      if (bw > 90 * d && bw < w * 3) {
        const X = ((q.b[0] + q.b[2]) / 2 - cx) * S + w / 2,
          Y = ((q.b[1] + q.b[3]) / 2 - cy) * S + hh / 2;
        if (X > 0 && X < w && Y > 0 && Y < hh) x.fillText(q.n, X, Y);
      }
    }
    pins = [];
    for (const r of lib.photos.values()) {
      if (!r.gps) continue;
      const X = (mx(r.gps[1]) - cx) * S + w / 2,
        Y = (my(r.gps[0]) - cy) * S + hh / 2,
        g = pins.find((p) => Math.hypot(p.x - X, p.y - Y) < 26 * d);
      g ? g.l.push(r) : pins.push({ x: X, y: Y, l: [r] });
    }
    for (const p of pins) {
      x.beginPath();
      x.arc(p.x, p.y, (p.l.length > 1 ? 14 : 8) * d, 0, 7);
      x.fillStyle = '#ff5a3c';
      x.fill();
      x.strokeStyle = '#fff';
      x.lineWidth = 2 * d;
      x.stroke();
      if (p.l.length > 1) {
        x.fillStyle = '#1b1b1c';
        x.font = `600 ${11 * d}px Geist`;
        x.fillText(p.l.length, p.x, p.y + 4 * d);
      }
    }
    c.S = S;
    c.d = d;
  };
  const at = (e) => {
    const r = c.getBoundingClientRect();
    return [(e.clientX - r.left) * c.d, (e.clientY - r.top) * c.d];
  };
  const uv = ([x, y]) => [(x - c.width / 2) / c.S + cx, (y - c.height / 2) / c.S + cy];
  const zoom = (k, p) => {
    const a = uv(p);
    z = clamp(z * k, 1, 400);
    paint();
    const b = uv(p);
    cx += a[0] - b[0];
    cy += a[1] - b[1];
    paint();
  };
  const ps = new Map();
  let mv = false,
    pd = 0;
  c.onpointerdown = (e) => {
    c.setPointerCapture(e.pointerId);
    ps.set(e.pointerId, at(e));
    mv = false;
    pd = 0;
  };
  c.onpointermove = (e) => {
    if (!ps.has(e.pointerId)) return;
    const o = ps.get(e.pointerId),
      n = at(e);
    if (ps.size === 1) {
      if (Math.hypot(n[0] - o[0], n[1] - o[1]) < 3 && !mv) return;
      mv = true;
      cx -= (n[0] - o[0]) / c.S;
      cy = clamp(cy - (n[1] - o[1]) / c.S);
    }
    ps.set(e.pointerId, n);
    if (ps.size === 2) {
      mv = true;
      const [a, b] = [...ps.values()],
        d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pd) zoom(d / pd, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      pd = d;
    } else paint();
  };
  c.onpointerup = c.onpointercancel = (e) => {
    ps.delete(e.pointerId);
    if (mv || e.type === 'pointercancel') return;
    const p = at(e);
    if (set) {
      const [la, lo] = inv(...uv(p));
      setAll(set, { gps: [+la.toFixed(5), +lo.toFixed(5)] });
      toast(`Location set for ${set.length} photo${set.length > 1 ? 's' : ''}.`);
      set = null;
      return paint();
    }
    const h2 = pins.find((q) => Math.hypot(q.x - p[0], q.y - p[1]) < 22 * c.d);
    pop.hidden = !h2;
    if (h2) {
      pop.replaceChildren(
        h('b', h2.l.length + (h2.l.length > 1 ? ' photos here' : ' photo here')),
        h(
          'div.pr3',
          h2.l.slice(0, 6).map((r) => {
            const im = h('img', { alt: r.name, onclick: () => emit('goto', r) });
            thumbURL(r).then((u) => {
              im.src = u || '';
            });
            return im;
          }),
        ),
        tbtn('Show in library', () => {
          go({ type: 'ids', ids: h2.l.map((r) => r.id), name: 'On the map' });
          emit('view', 'library');
        }),
      );
    }
  };
  c.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(-e.deltaY * 0.002), at(e));
  };
  const n = [...lib.photos.values()].filter((r) => r.gps).length;
  root.replaceChildren(
    h(
      'div.vh',
      back(),
      h('b', set ? 'Tap the place this was taken' : 'Map'),
      h('span.sp'),
      btn('zoom-in', 'Zoom in', () => zoom(1.6, [c.width / 2, c.height / 2])),
      btn('zoom-out', 'Zoom out', () => zoom(1 / 1.6, [c.width / 2, c.height / 2])),
    ),
    h(
      'div.mapb',
      c,
      pop,
      !n &&
        !set &&
        h(
          'p.mnote',
          'No photos have a location yet. Photos from a phone usually bring one. You can also open Info on any photo and choose Set on map.',
        ),
    ),
  );
  new ResizeObserver(paint).observe(c);
  paint();
}

// ---------- slideshow ----------
export function slideshow(rs) {
  let i = -1,
    t = 0,
    play = true,
    sec = lib.settings.slSec || 5;
  const a = h('div.sl0'),
    bar = h(
      'div.slb',
      btn('chevron-left', 'Previous', () => step(-1)),
      btn('pause', 'Pause', (e) => {
        play = !play;
        e.currentTarget.replaceChildren(icon(play ? 'pause' : 'play'));
        play ? step(1) : clearTimeout(t);
      }),
      btn('chevron-right', 'Next', () => step(1)),
      h(
        'select',
        {
          'aria-label': 'Seconds per photo',
          onchange: (e) => {
            sec = lib.settings.slSec = +e.target.value;
            saveKV('settings');
          },
        },
        [2, 3, 5, 8, 12].map((s) => h('option', { value: s, selected: s === sec }, s + ' s')),
      ),
      btn('type', 'Titles', () => el.classList.toggle('nt')),
      btn('x', 'Close', () => close()),
    ),
    el = h('div.show', { tabIndex: 0 }, a, bar);
  const cache = new Map();
  const get = (r) => {
    if (!cache.has(r.id))
      cache.set(
        r.id,
        renderCanvas(r, Math.min(2560, Math.max(innerWidth, innerHeight) * Math.min(2, devicePixelRatio))).catch(() => null),
      );
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    return cache.get(r.id);
  };
  async function step(d) {
    clearTimeout(t);
    i = (i + d + rs.length) % rs.length;
    const k = i,
      c = await get(rs[k]);
    if (k !== i || !el.isConnected) return;
    const s = h('figure', c || '', h('figcaption', rs[k].title || rs[k].name));
    s.style.setProperty('--kb', (matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : sec + 2) + 's');
    s.classList.add(k % 2 ? 'k1' : 'k2');
    const old = [...a.children];
    a.append(s);
    setTimeout(() => old.forEach((o) => o.remove()), 1000);
    get(rs[(k + 1) % rs.length]);
    if (play) t = setTimeout(() => step(1), sec * 1000);
  }
  const key = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' || e.key === ' ') step(1);
    if (e.key === 'ArrowLeft') step(-1);
    e.stopPropagation();
  };
  function close() {
    clearTimeout(t);
    el.remove();
    document.exitFullscreen?.().catch(() => {});
  }
  el.addEventListener('keydown', key);
  document.body.append(el);
  el.focus();
  el.requestFullscreen?.().catch(() => {});
  step(1);
}

// ---------- PDF ----------
const INK = [0.15, 0.15, 0.15];
const ruler = canvas(1, 1).getContext('2d');
const textW = (t, s) => {
  ruler.font = `${s * 10}px Helvetica, Arial, sans-serif`;
  return ruler.measureText(t).width / 10;
};
// Shorten a caption that is wider than its space.
const fitText = (t, s, w) => {
  t = String(t ?? '').replace(/\s+/g, ' ');
  if (textW(t, s) <= w) return t;
  const l = [...t];
  while (l.length > 1 && textW(l.join('') + '...', s) > w) l.pop();
  return l.join('').trimEnd() + '...';
};
class PDF {
  constructor() {
    this.o = [null, null, null];
    this.pages = [];
    const icc = iccOf('srgb');
    this.icc = this.add([`<</N 3/Alternate/DeviceRGB/Length ${icc.length}>>\nstream\n`, icc, '\nendstream']);
  }
  add(x) {
    this.o.push(x);
    return this.o.length;
  }
  img(b, w, h2) {
    return this.add([
      `<</Type/XObject/Subtype/Image/Width ${w}/Height ${h2}/ColorSpace[/ICCBased ${this.icc} 0 R]/BitsPerComponent 8/Filter/DCTDecode/Length ${b.length}>>\nstream\n`,
      b,
      '\nendstream',
    ]);
  }
  // Text outside Western Latin is drawn with the device's own fonts, so every script and emoji-free name prints as typed.
  words(i) {
    const k = 300 / 72,
      f = `${i.s * k}px Geist, system-ui, sans-serif`,
      c = canvas(1, 1);
    let x = c.getContext('2d', { willReadFrequently: true });
    x.font = f;
    const W = Math.ceil(x.measureText(i.text).width) + 4,
      H = Math.ceil(i.s * k * 1.9),
      base = i.s * k * 1.3;
    c.width = W;
    c.height = H;
    x.font = f;
    x.fillText(i.text, x.direction === 'rtl' ? W - 2 : 2, base);
    const d = x.getImageData(0, 0, W, H).data,
      a = new Uint8Array(W * H);
    for (let n = 0; n < a.length; n++) a[n] = d[n * 4 + 3];
    const m = this.add([
        `<</Type/XObject/Subtype/Image/Width ${W}/Height ${H}/ColorSpace/DeviceGray/BitsPerComponent 8/Length ${a.length}>>\nstream\n`,
        a,
        '\nendstream',
      ]),
      rgb = Uint8Array.from(i.c || INK, (v) => v * 255),
      id = this.add([
        `<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceRGB/BitsPerComponent 8/SMask ${m} 0 R/Length 3>>\nstream\n`,
        rgb,
        '\nendstream',
      ]);
    return { img: id, w: W / k, h: H / k, x: i.a === 'c' ? i.x - W / k / 2 : i.x, y: i.y - base / k };
  }
  page(w, h2, items, bg) {
    items = items.map((i) => (i.text != null && /[^\x20-\x7e\xa0-\xff]/.test(i.text) ? this.words(i) : i));
    let s = bg ? `${bg.join(' ')} rg 0 0 ${w} ${h2} re f\n` : '';
    const X = [];
    for (const i of items) {
      if (i.img) {
        X.push(`/I${i.img} ${i.img} 0 R`);
        s += `q ${i.w.toFixed(2)} 0 0 ${i.h.toFixed(2)} ${i.x.toFixed(2)} ${(h2 - i.y - i.h).toFixed(2)} cm /I${i.img} Do Q\n`;
      } else if (i.line)
        s += `.6 G .4 w ${i.line
          .map((v, k) => (k % 2 ? h2 - v : v))
          .map((v) => v.toFixed(1))
          .join(' ')
          .replace(/^(\S+ \S+) /, '$1 m ')} l S\n`;
      else {
        const t = i.text.replace(/[\\()]/g, '\\$&'),
          sw = textW(i.text, i.s);
        s += `BT /F1 ${i.s} Tf ${(i.c || INK).join(' ')} rg ${(i.a === 'c' ? i.x - sw / 2 : i.x).toFixed(1)} ${(h2 - i.y).toFixed(1)} Td (${t}) Tj ET\n`;
      }
    }
    const lat = Uint8Array.from(s, (c) => c.charCodeAt(0)),
      c = this.add([`<</Length ${lat.length}>>\nstream\n`, lat, '\nendstream']);
    this.pages.push(
      this.add([
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h2}]/Resources<</Font<</F1 3 0 R>>/XObject<<${X.join(' ')}>>>>/Contents ${c} 0 R>>`,
      ]),
    );
  }
  blob() {
    this.o[0] = ['<</Type/Catalog/Pages 2 0 R>>'];
    this.o[1] = [`<</Type/Pages/Count ${this.pages.length}/Kids[${this.pages.map((p) => p + ' 0 R').join(' ')}]>>`];
    this.o[2] = ['<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
    const te = new TextEncoder(),
      out = [te.encode('%PDF-1.4\n')];
    let p = out[0].length;
    const off = [];
    const w = (x) => {
      const b = typeof x === 'string' ? te.encode(x) : x;
      out.push(b);
      p += b.length;
    };
    this.o.forEach((x, i) => {
      off.push(p);
      w(`${i + 1} 0 obj\n`);
      x.forEach(w);
      w('\nendobj\n');
    });
    const xr = p;
    w(
      `xref\n0 ${off.length + 1}\n0000000000 65535 f \n${off.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${off.length + 1}/Root 1 0 R>>\nstartxref\n${xr}\n%%EOF`,
    );
    return new Blob(out, { type: 'application/pdf' });
  }
}
const PAPER = {
  Letter: [612, 792],
  A4: [595, 842],
  A3: [842, 1191],
  '4 × 6 in': [288, 432],
  '5 × 7 in': [360, 504],
  '8 × 10 in': [576, 720],
  '12 × 12 in': [864, 864],
};
async function pdfImg(pdf, r, wpt, hpt, fill, dpi) {
  const c0 = await renderCanvas(r, Math.min(6000, (Math.max(wpt, hpt) / 72) * dpi * (fill ? 1.4 : 1)));
  let c = c0;
  const ar = wpt / hpt,
    a = c0.width / c0.height;
  if (fill) {
    const w = a > ar ? c0.height * ar : c0.width,
      hh = a > ar ? c0.height : c0.width / ar;
    c = canvas(w, hh);
    c.getContext('2d').drawImage(c0, (w - c0.width) / 2, (hh - c0.height) / 2);
  }
  const b = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer()),
    id = pdf.img(b, c.width, c.height),
    q = c.width / c.height;
  const w = fill ? wpt : Math.min(wpt, hpt * q),
    hh = fill ? hpt : w / q;
  return { img: id, w, h: hh, dx: (wpt - w) / 2, dy: (hpt - hh) / 2 };
}
const selF = (l, o, k, opts) =>
  h(
    'label.fl',
    l,
    h(
      'select',
      {
        onchange: (e) => {
          const v = e.target.value;
          o[k] = isFinite(v) && v !== '' ? +v : v;
        },
      },
      opts.map((v) => {
        const [a, t] = Array.isArray(v) ? v : [v, v];
        return h('option', { value: a, selected: String(o[k]) === String(a) }, t);
      }),
    ),
  );
const ck = (l, o, k) =>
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
// A layout is a list of pages: { bg, items }. An item is a photo slot { r, x, y, w, h, fill }, { text } or { line }.
async function makePdf(label, plan, dpi, file) {
  const pdf = new PDF(),
    [W, H] = plan.size,
    slots = plan.pages.flatMap((p) => p.items.filter((i) => i.r)),
    done = new Map();
  await batch(
    label,
    slots,
    async (i) => {
      done.set(i, await pdfImg(pdf, i.r, i.w, i.h, i.fill, dpi));
    },
    (res) => {
      if (res.stopped || !done.size) return;
      for (const p of plan.pages)
        pdf.page(
          W,
          H,
          p.items.flatMap((i) => {
            const m = done.get(i);
            return !i.r ? [i] : m ? [{ ...m, x: i.x + m.dx, y: i.y + m.dy }] : [];
          }),
          p.bg,
        );
      return save(file, pdf.blob());
    },
  );
}
// Live page preview from thumbnails.
function pagePreview(layout) {
  const c = h('canvas', { style: { display: 'block', maxWidth: '100%', margin: '0 auto', borderRadius: '2px' }, role: 'img' }),
    n = h('span', { style: { minWidth: '7em', textAlign: 'center' } }),
    pics = new Map();
  let at = 0,
    run = 0;
  const pic = (r) => {
    if (!pics.has(r.id))
      pics.set(
        r.id,
        thumbURL(r)
          .then((u) => fetch(u))
          .then((q) => q.blob())
          .then((b) => createImageBitmap(b))
          .catch(() => null),
      );
    return pics.get(r.id);
  };
  const paint = async () => {
    const me = ++run,
      { size, pages } = layout();
    at = clamp(at, 0, pages.length - 1);
    const p = pages[at],
      ims = await Promise.all(p.items.map((i) => i.r && pic(i.r)));
    if (me !== run) return;
    const [W, H] = size,
      css = Math.min(300 / W, 260 / H),
      k = css * Math.min(2, devicePixelRatio || 1),
      rgb = (v) => `rgb(${v.map((q) => q * 255).join()})`;
    c.width = W * k;
    c.height = H * k;
    c.style.width = W * css + 'px';
    const x = c.getContext('2d');
    x.fillStyle = rgb(p.bg || [1, 1, 1]);
    x.fillRect(0, 0, c.width, c.height);
    x.scale(k, k);
    x.imageSmoothingQuality = 'high';
    p.items.forEach((i, j) => {
      if (i.r) {
        const b = ims[j];
        if (!b) return;
        const s = (i.fill ? Math.max : Math.min)(i.w / b.width, i.h / b.height),
          w = b.width * s,
          v = b.height * s;
        x.save();
        x.beginPath();
        x.rect(i.x, i.y, i.w, i.h);
        x.clip();
        x.drawImage(b, i.x + (i.w - w) / 2, i.y + (i.h - v) / 2, w, v);
        x.restore();
      } else if (i.line) {
        x.strokeStyle = '#999';
        x.lineWidth = 0.6;
        x.beginPath();
        x.moveTo(i.line[0], i.line[1]);
        x.lineTo(i.line[2], i.line[3]);
        x.stroke();
      } else {
        x.fillStyle = rgb(i.c || INK);
        x.font = `${i.s}px Helvetica, Arial, sans-serif`;
        x.textAlign = i.a === 'c' ? 'center' : 'left';
        x.fillText(i.text, i.x, i.y);
      }
    });
    n.textContent = `Page ${at + 1} of ${pages.length}`;
    c.setAttribute('aria-label', `Preview of page ${at + 1} of ${pages.length}`);
    nav.style.display = pages.length > 1 ? 'flex' : 'none';
  };
  const go = (d) => {
      const l = layout().pages.length;
      at = (at + d + l) % l;
      paint();
    },
    nav = h(
      'div',
      { style: { alignItems: 'center', justifyContent: 'center', gap: '8px' } },
      btn('chevron-left', 'Previous page', () => go(-1)),
      n,
      btn('chevron-right', 'Next page', () => go(1)),
    );
  paint();
  return { el: h('div', c, nav), paint };
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function printDlg(rs) {
  const o = {
    paper: 'Letter',
    per: 1,
    land: false,
    margin: 36,
    fill: false,
    names: false,
    marks: false,
    dpi: 300,
    ...lib.settings.print,
  };
  const layout = () => {
    let [W, H] = PAPER[o.paper];
    if (o.land) [W, H] = [H, W];
    const n = o.per;
    let cols = 1,
      best = 0;
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c),
        s = Math.min((W - 2 * o.margin) / c / 1.2, (H - 2 * o.margin) / r);
      if (s > best) {
        best = s;
        cols = c;
      }
    }
    const rows = Math.ceil(n / cols),
      gap = n > 1 ? 8 : 0,
      cap = o.names ? 12 : 0,
      cw = (W - 2 * o.margin - gap * (cols - 1)) / cols,
      ch = (H - 2 * o.margin - gap * (rows - 1)) / rows - cap,
      pages = [];
    rs.forEach((r, k) => {
      if (k % n === 0) pages.push({ items: [] });
      const x = o.margin + ((k % n) % cols) * (cw + gap),
        y = o.margin + Math.floor((k % n) / cols) * (ch + cap + gap),
        l = pages.at(-1).items;
      l.push({ r, x, y, w: cw, h: ch, fill: o.fill });
      if (o.names) l.push({ text: fitText(r.name, 7, cw), x: x + cw / 2, y: y + ch + 10, s: 7, a: 'c' });
      if (o.marks)
        for (const a of [x, x + cw]) for (const b of [y, y + ch]) l.push({ line: [a - 6, b, a + 6, b] }, { line: [a, b - 6, a, b + 6] });
    });
    return { size: [W, H], pages };
  };
  const pv = pagePreview(layout);
  dialog(
    `Print ${plural(rs.length, 'photo')}`,
    [
      pv.el,
      h(
        'div',
        { onchange: () => pv.paint() },
        h('p.hint', 'Makes a print-ready PDF. Open it and print from there.'),
        selF('Paper', o, 'paper', Object.keys(PAPER)),
        ck('Landscape page', o, 'land'),
        selF('Photos per page', o, 'per', [1, 2, 4, 6, 9, 12, [20, '20 (contact sheet)'], [30, '30 (contact sheet)']]),
        selF('Margin', o, 'margin', [
          [0, 'None'],
          [18, '¼ inch'],
          [36, '½ inch'],
          [72, '1 inch'],
        ]),
        selF('Resolution', o, 'dpi', [
          [150, '150 dpi'],
          [300, '300 dpi'],
        ]),
        ck('Fill each space (crops the photo)', o, 'fill'),
        ck('File names', o, 'names'),
        ck('Cut lines', o, 'marks'),
      ),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Make PDF',
        primary: true,
        fn: () => {
          lib.settings.print = { ...o };
          saveKV('settings');
          makePdf('Preparing pages', layout(), o.dpi, 'latent-print.pdf');
        },
      },
    ],
  );
}
function bookDlg(rs) {
  const o = { title: 'Photo book', by: lib.settings.copyright || '', size: '12 × 12 in', style: 'mixed', bg: 'white', caps: true };
  const layout = () => {
    const [W, H] = PAPER[o.size],
      bg = { white: [1, 1, 1], black: [0.06, 0.06, 0.06], cream: [0.97, 0.95, 0.9] }[o.bg],
      c = o.bg === 'black' ? [0.9, 0.9, 0.9] : INK,
      M = W * 0.09,
      cap = (r, y) => (o.caps && r.title ? [{ text: fitText(r.title, 10, W - 2 * M), x: W / 2, y, s: 10, a: 'c', c }] : []),
      pages = [
        {
          bg,
          items: [
            { r: rs[0], x: 0, y: 0, w: W, h: H * 0.78, fill: true },
            { text: fitText(o.title, 30, W - 2 * M), x: M, y: H * 0.88, s: 30, c },
            { text: fitText(o.by, 13, W - 2 * M), x: M, y: H * 0.92, s: 13, c },
          ],
        },
      ];
    for (let i = 1, n = 0; i < rs.length; n++) {
      const st = o.style === 'mixed' ? ['full', 'framed', 'two'][n % 3] : o.style,
        r = rs[i];
      if (st === 'full') pages.push({ bg, items: [{ r, x: 0, y: 0, w: W, h: H, fill: true }] });
      else if (st === 'two' && i + 1 < rs.length) {
        const hh = (H - 2.5 * M) / 2 - (o.caps ? 14 : 0),
          items = [0, 1].flatMap((k) => {
            const y = M + k * ((H - 2.5 * M) / 2 + M * 0.5);
            return [{ r: rs[i + k], x: M, y, w: W - 2 * M, h: hh }, ...cap(rs[i + k], y + hh + 13)];
          });
        pages.push({ bg, items });
        i++;
      } else {
        const w = W - 2 * M,
          hh = H - 2.6 * M,
          a = ((r.w || 3) * r.p.crop.w) / ((r.h || 2) * r.p.crop.h),
          v = Math.min(hh, w / (r.p.orient % 2 ? 1 / a : a));
        pages.push({ bg, items: [{ r, x: M, y: M, w, h: hh }, ...cap(r, M + (hh + (r.w ? v : hh)) / 2 + 20)] });
      }
      i++;
    }
    return { size: [W, H], pages };
  };
  const pv = pagePreview(layout),
    text = (l, k) =>
      h(
        'label.fl',
        l,
        h('input', {
          type: 'text',
          value: o[k],
          oninput: (e) => {
            o[k] = e.target.value;
            pv.paint();
          },
        }),
      );
  dialog(
    `Book from ${plural(rs.length, 'photo')}`,
    [
      pv.el,
      h(
        'div',
        { onchange: () => pv.paint() },
        h('p.hint', 'The first photo becomes the cover. You get a PDF you can print or send to a photo-book printer.'),
        text('Title', 'title'),
        text('By', 'by'),
        selF('Page size', o, 'size', ['12 × 12 in', 'A4', 'Letter', '8 × 10 in']),
        selF('Layout', o, 'style', [
          ['mixed', 'Mixed'],
          ['full', 'One photo to the edge'],
          ['framed', 'One framed photo'],
          ['two', 'Two per page'],
        ]),
        selF('Paper color', o, 'bg', [
          ['white', 'White'],
          ['black', 'Black'],
          ['cream', 'Cream'],
        ]),
        ck('Captions from photo titles', o, 'caps'),
      ),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Make book',
        primary: true,
        fn: () => {
          makePdf('Laying out the book', layout(), 250, fileName(o.title, 'book') + '.pdf');
        },
      },
    ],
  );
}
const fileName = (t, or) =>
  t
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .trim()
    .slice(0, 80) || or;

// ---------- web gallery ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function galleryDlg(rs) {
  const o = {
    title: L.src.type === 'album' ? lib.albums.find((a) => a.id === L.src.id)?.name || 'Gallery' : 'Gallery',
    px: 2048,
    theme: 'dark',
    dl: false,
    one: rs.length <= 30,
  };
  dialog(
    `Web gallery from ${rs.length} photos`,
    [
      h('p.hint', 'A finished web page you can put on any web host, or open from the file.'),
      h(
        'label.fl',
        'Title',
        h('input', {
          type: 'text',
          value: o.title,
          oninput: (e) => {
            o.title = e.target.value;
          },
        }),
      ),
      selF('Photo size', o, 'px', [
        [1400, 'Small'],
        [2048, 'Medium'],
        [3200, 'Large'],
      ]),
      selF('Background', o, 'theme', [
        ['dark', 'Dark'],
        ['light', 'Light'],
      ]),
      ck('One single file (best for up to 30 photos)', o, 'one'),
      ck('Let visitors download', o, 'dl'),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Make gallery',
        primary: true,
        fn: () => {
          run();
        },
      },
    ],
  );
  async function run() {
    const files = [],
      it = [];
    let k = 0;
    const b64 = (b) =>
      new Promise((r) => {
        const f = new FileReader();
        f.onload = () => r(f.result);
        f.readAsDataURL(b);
      });
    const each = async (r) => {
      const c = await renderCanvas(r, o.px),
        s = Math.min(1, 700 / Math.max(c.width, c.height)),
        t = canvas(c.width * s, c.height * s);
      t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
      const big = await toBlob(c, 'image/jpeg', 0.86),
        sm = await toBlob(t, 'image/jpeg', 0.8),
        n = nameFor(r, '{n}-{name}', k++).replace(/[^\w.-]+/g, '-');
      let a = `photos/${n}.jpg`,
        b = `thumbs/${n}.jpg`;
      if (o.one) {
        a = await b64(big);
        b = await b64(sm);
      } else files.push([a, big], [b, sm]);
      it.push({ a, b, w: c.width, h: c.height, t: r.title || '', c: r.caption || '' });
    };
    await batch('Building gallery', rs, each, (res) => res.stopped || finish());
    function finish() {
      if (!it.length) return;
      const D = o.theme === 'dark';
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title><style>*{box-sizing:border-box}body{margin:0;background:${D ? '#151516' : '#fafafa'};color:${D ? '#eee' : '#222'};font:16px/1.5 system-ui,sans-serif}h1{font-weight:600;font-size:clamp(24px,5vw,40px);margin:0;padding:8vh 16px 4vh;max-width:1600px}main{display:flex;flex-wrap:wrap;gap:6px;padding:0 6px 10vh}main a{flex:var(--r) 1 calc(var(--r)*260px);display:block;position:relative}main img{width:100%;height:100%;object-fit:cover;display:block}dialog{border:0;padding:0;background:#000e;width:100vw;height:100dvh;max-width:none;max-height:none;color:#eee}dialog img{width:100%;height:calc(100% - 64px);object-fit:contain}dialog p{margin:0;height:64px;display:flex;align-items:center;gap:16px;padding:0 16px}dialog p span{flex:1}button,dialog a{background:none;border:0;color:inherit;font:inherit;padding:10px;cursor:pointer}</style></head><body><h1>${esc(o.title)}</h1><main>${it.map((x, i) => `<a href="${x.a}" data-i="${i}" style="--r:${(x.w / x.h).toFixed(3)};aspect-ratio:${x.w}/${x.h}"><img src="${x.b}" alt="${esc(x.t)}" loading="lazy"></a>`).join('')}</main><dialog><img alt=""><p><span></span>${o.dl ? '<a download>Download</a>' : ''}<button data-d="-1">Previous</button><button data-d="1">Next</button><button data-d="0">Close</button></p></dialog><script>const A=[...document.querySelectorAll('main a')],T=${JSON.stringify(it.map((x) => [x.t, x.c].filter(Boolean).join('. '))).replace(/</g, '\\u003c')},d=document.querySelector('dialog');let i=0;function s(n){i=(n+A.length)%A.length;d.querySelector('img').src=A[i].href;d.querySelector('span').textContent=T[i];const l=d.querySelector('a');if(l)l.href=A[i].href;d.open||d.showModal()}A.forEach((a,n)=>a.onclick=e=>{e.preventDefault();s(n)});d.onclick=e=>{const v=e.target.dataset.d;v==='0'?d.close():v&&s(i+ +v)};addEventListener('keydown',e=>{if(d.open)e.key==='ArrowRight'?s(i+1):e.key==='ArrowLeft'&&s(i-1)})</script></body></html>`;
      const f = new Blob([html], { type: 'text/html' });
      if (o.one) save(fileName(o.title, 'gallery') + '.html', f);
      else saveAll([['index.html', f], ...files], fileName(o.title, 'gallery'));
    }
  }
}
export function outputs() {
  const s = selected(),
    rs = s.length > 1 || app.view === 'develop' ? s : L.list;
  if (!rs.length) return toast('Nothing to show yet.');
  const d = dialog(
    `${rs.length} photo${rs.length > 1 ? 's' : ''}`,
    h(
      'div.qa',
      [
        ['Slideshow', 'play', () => slideshow(rs)],
        ['Slideshow as video, with music', 'clapperboard', () => slideshowVideo(rs)],
        ['Print or contact sheet', 'printer', () => printDlg(rs)],
        ['Photo book', 'book-open', () => bookDlg(rs)],
        ['Web gallery', 'globe', () => galleryDlg(rs)],
      ].map(([n, i, f]) =>
        h(
          'button',
          {
            onclick: () => {
              d.close();
              f();
            },
          },
          icon(i, 22),
          h('span', n),
        ),
      ),
    ),
  );
}
