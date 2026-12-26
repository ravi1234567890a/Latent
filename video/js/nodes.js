// Grade nodes. A clip is its own first node; more nodes sit in clip.nodes. No DOM in here, so it runs in Node for tests.
//
// clip.nodes[] { id, name, join, off, blend, p, k, curves, hsl, huec, ranges, lut, key }
// A node without `join` starts a new step that works on the result of the step before. `join: 'par'` puts it beside the
// node before it, and the changes add up. `join: 'lay'` stacks it over the node before it, joined with `blend`.
// Every node may have a color key, `key: { inv, off, p, k }` with the names in KEYDEF. Its windows are clip masks whose
// `to` is the node's id ('color' for the first node). `clip.nodeOff` switches the first node off, `clip.key` is its key.
import { uid } from './model.js';

// how a color range or a color key starts out
export const RANGE = {
  h: 0, hw: 180, hs: 15, s0: 0, s1: 100, ss: 10, l0: 0, l1: 100, ls: 10, blur: 4,
  temp: 0, tint: 0, exp: 0, con: 0, sat: 100, hue: 0, amt: 100,
}; // prettier-ignore
export const KEYDEF = { ...RANGE, clo: 0, chi: 0 };
export const NODE = Symbol('node');
const OWN = new Set(['p', 'k', 'curves', 'hsl', 'huec', 'ranges', 'lut', 'key']);

// the nodes in order, as { id, n (what holds the grade), join, off, key, blend }
export const nodesOf = c => [
  { id: 'color', n: c, off: c.nodeOff, key: c.key },
  ...(c.nodes || []).map(n => ({ id: n.id, n, join: n.join, off: n.off, key: n.key, blend: n.blend, name: n.name })),
];
// grouped into steps: [{ kind: 'one' | 'par' | 'lay', of: [node] }]
export function stepsOf(c) {
  const out = [];
  for (const n of nodesOf(c)) {
    const s = out.at(-1);
    if (n.join && s) {
      s.of.push(n);
      if (s.kind === 'one') s.kind = n.join;
    } else out.push({ kind: 'one', of: [n] });
  }
  return out;
}
export const hasNodes = c => !!(c.nodes?.length || c.key || c.nodeOff || (c.p?.nmix ?? 100) !== 100 || c.k?.nmix);
export const windowsOf = (c, id) => (c.masks || []).filter(m => m.to === id);

// A clip seen as one of its nodes: the grade is the node's, everything else is the clip's. i 0 is the clip itself.
export function nodeView(c, i) {
  const n = i && c.nodes?.[i - 1];
  if (!n) return i ? null : c;
  return new Proxy(c, {
    get: (t, k) => (k === NODE ? i : OWN.has(k) ? n[k] : t[k]),
    set: (t, k, v) => (((OWN.has(k) ? n : t)[k] = v), true),
    deleteProperty: (t, k) => delete (OWN.has(k) ? n : t)[k],
    has: (t, k) => k === NODE || k in (OWN.has(k) ? n : t),
  });
}

// what the clip looks like going into node i: only the steps before it
export function before(c, i) {
  let k = i;
  while (k > 0 && c.nodes[k - 1]?.join) k--;
  return k > 0
    ? { ...c, nodes: c.nodes.slice(0, k - 1) }
    : { ...c, nodes: [], colorOff: true, key: undefined, nodeOff: false };
}

// ---- edits. Each returns the index of the node to select.
const blank = join => ({ id: uid(), p: {}, ...(join ? { join } : {}) });
const stepEnd = (c, i) => {
  let k = i;
  while (c.nodes?.[k]?.join) k++;
  return k;
};
export function addNode(c, i, kind) {
  const l = (c.nodes ??= []);
  if (kind === 'before') {
    // the clip itself is always the first node, so its grade moves into the new one behind it
    if (!i) {
      const n = blank();
      moveGrade(c, n);
      l.unshift(n);
      return 0;
    }
    let k = i;
    while (k > 0 && l[k - 1].join) k--;
    if (!k) return addNode(c, 0, 'before');
    l.splice(k - 1, 0, blank());
    return k;
  }
  const at = stepEnd(c, i);
  if (kind === 'serial') l.splice(at, 0, blank());
  else {
    l.splice(at, 0, blank(kind));
    let k = at;
    while (k > 0 && l[k - 1].join) l[k-- - 1].join = kind; // one step is either parallel or layered
  }
  return at + 1;
}
function moveGrade(c, n) {
  const p = {},
    k = {};
  for (const x in c.p || {}) if (GRADE.has(x)) ((p[x] = c.p[x]), delete c.p[x]);
  for (const x in c.k || {}) if (GRADE.has(x)) ((k[x] = c.k[x]), delete c.k[x]);
  n.p = p;
  if (Object.keys(k).length) n.k = k;
  for (const x of OWN)
    if (x !== 'p' && x !== 'k' && c[x] !== undefined) {
      n[x] = c[x];
      delete c[x];
    }
  for (const m of c.masks || []) if (m.to === 'color') m.to = n.id;
  if (c.nodeOff) n.off = true;
  delete c.nodeOff;
}
export function removeNode(c, i) {
  if (!i) return 0;
  const n = c.nodes[i - 1],
    next = c.nodes[i];
  if (!n.join && next?.join) delete next.join;
  c.nodes.splice(i - 1, 1);
  if (c.masks) c.masks = c.masks.filter(m => m.to !== n.id);
  if (!c.nodes.length) delete c.nodes;
  return i - 1;
}
export function setKind(c, i, kind) {
  let k = i;
  while (k > 0 && c.nodes[k - 1].join) k--;
  for (let j = k; c.nodes[j]?.join; j++) c.nodes[j].join = kind;
}
export const GRADE = new Set(
  (
    'temp tint exp con piv hi sh wh bl sat vib hue fade sharp clar lx ly ll mx my ml gx gy gl ox oy ol ' +
    'lutAmt vig vigMid vigF grain nmix'
  ).split(' '),
);
// The whole grade of a clip, to keep with a still or paste on another clip.
export function takeGrade(c) {
  const pick = o => Object.fromEntries(Object.entries(o || {}).filter(([k]) => GRADE.has(k))),
    g = { p: pick(c.p), k: pick(c.k) };
  for (const k of ['curves', 'hsl', 'huec', 'ranges', 'lut', 'key', 'nodes', 'nodeOff', 'log', 'colorOff'])
    if (c[k] !== undefined) g[k] = c[k];
  g.masks = (c.masks || []).filter(m => m.to && m.to !== 'clip' && m.to !== 'fx');
  return structuredClone(g);
}
export function putGrade(c, g, { log = true } = {}) {
  g = structuredClone(g);
  for (const o of [c.p, c.k]) for (const n in o || {}) if (GRADE.has(n)) delete o[n];
  c.p = { ...c.p, ...g.p };
  if (Object.keys(g.k || {}).length) c.k = { ...c.k, ...g.k };
  for (const k of [
    'curves',
    'hsl',
    'huec',
    'ranges',
    'lut',
    'key',
    'nodes',
    'nodeOff',
    'colorOff',
    ...(log ? ['log'] : []),
  ])
    if (g[k] !== undefined) c[k] = g[k];
    else delete c[k];
  const own = (c.masks || []).filter(m => !m.to || m.to === 'clip' || m.to === 'fx');
  c.masks = [...own, ...(g.masks || [])];
  if (!c.masks.length) delete c.masks;
}
