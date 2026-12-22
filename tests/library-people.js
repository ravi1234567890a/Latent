// Look-alikes, choosing what to keep, and correcting who is in a photo.
const phoneSize = (await pg.viewportSize()).width < 900;
const tag = phoneSize ? 'phone' : 'desk';
await ev(async () => {
  Object.assign(window, { L: await import('./js/library.js'), S: await import('./js/store.js'), P: await import('./js/params.js') });
  window.ph = (id) => S.lib.photos.get(id);
});

// speed and correctness against a plain comparison
const r = await ev(() => {
  const bits = (n) => Array.from({ length: n }, () => (Math.random() > 0.5 ? 1 : 0));
  const rs = Array.from({ length: 3000 }, (_, i) => ({ id: i, w: 3, h: 2, phash: bits(64).join('') }));
  for (let i = 0; i < 300; i++) {
    const b = [...rs[i].phash];
    for (let k = 0; k < i % 8; k++) b[(k * 13 + i) % 64] ^= 1;
    rs.push({ id: 'd' + i, w: 3, h: 2, phash: b.join('') });
  }
  const g = L.lookalikes(rs);
  let want = 0;
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) want += L.ham(rs[i].phash, rs[j].phash) < 6;
  const big = Array.from({ length: 50000 }, (_, i) => ({ id: i, w: 3, h: 2, phash: bits(64).join('') }));
  const t = performance.now();
  L.lookalikes(big);
  return [g.reduce((n, x) => n + x.length - 1, 0), want, Math.round(performance.now() - t)];
});
log('found, expected, ms for 50,000', r);
check('finds every look-alike', r[0] === r[1]);
check('50,000 photos are compared quickly', r[2] < 8000);

// duplicates: the edited copy is the one to keep
const ids = await ev(() => {
  const l = ['s-lake-meadow', 's-pink-dahlia', 's-shoreline'];
  l.forEach((id, i) => {
    const a = ph(id);
    S.lib.photos.set('dup' + i, { ...a, id: 'dup' + i, name: 'copy-' + a.name, w: a.w / 2, h: a.h / 2, p: P.complete({}) });
  });
  ph('dup0').rating = 4;
  S.emit('view', 'duplicates');
  return l;
});
await w(600);
await busy();
await w(800);
check('three pairs are found', (await pg.locator('.dg').count()) === 3);
await shot('library-duplicates-' + tag);
const state = () => pg.locator('.dg .ic').evaluateAll((l) => l.map((b) => b.querySelector('span').textContent + ':' + b.lastChild.textContent));
const st = await state();
log(st);
check('a rated copy is kept over a larger one', st.includes('copy-lake-meadow.jpg:Keep') && st.includes('lake-meadow.jpg:Extra'));
check('otherwise the larger one is kept', st.includes('pink-dahlia.jpg:Keep') && st.includes('copy-pink-dahlia.jpg:Extra'));
await pg.locator('.dg').nth(0).getByRole('button', { name: 'Not the same' }).click();
await pg.locator('.dg').nth(0).getByRole('button', { name: 'Stack' }).click();
await w(300);
check('groups can be dismissed or stacked', (await pg.locator('.dg').count()) === 1);
await pg.getByRole('button', { name: 'Select 1 extra' }).click();
await w(500);
check('extras are selected in the library', await ev(async () => (await import('./js/core.js')).app.sel.size === 1 && L.L.list.length === 1));

// people
await ev(() => {
  const vec = (k, j = 0) => {
    const v = Array.from({ length: 128 }, (_, i) => (i === k ? 1 : i === 100 + j ? 0.25 : 0));
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
  };
  const near = vec(1).map((x, i) => x * 0.5 + (i === 3 ? 0.866 : 0));
  const face = (emb) => ({ box: [0.4, 0.3, 0.2, 0.3], open: [1, 1], focus: 1, emb });
  const l = [...S.lib.photos.values()].slice(0, 7);
  l.forEach((r, i) => (r.faces = [face(i < 3 ? vec(1, i) : i < 5 ? near : vec(2 + i))]));
  l.forEach((r) => L.assignPeople(r));
  window.fp = l.map((r) => r.id);
  S.lib.people.find((p) => p.id === l[0].faces[0].person).name = 'Anna';
  S.emit('view', 'people');
});
await w(700);
const who = (i) => ev((i) => ph(fp[i]).faces[0].person, i);
check('the same face is one person', (await who(0)) === (await who(2)) && (await who(0)) !== (await who(3)));
check('people seen once wait behind a button', (await pg.locator('.pp').count()) === 2 && (await pg.getByRole('button', { name: 'Show 2 people seen once' }).isVisible()));
await shot('library-people-' + tag);
await pg.getByRole('button', { name: 'Is this Anna?' }).click();
await w(400);
check('a suggestion joins two groups', (await who(3)) === (await who(0)) && (await pg.locator('.pp').count()) === 1);
await pg.locator('.toast button', { hasText: 'Undo' }).last().click();
await w(500);
check('joining can be undone', (await who(3)) !== (await who(0)) && (await pg.locator('.pp').count()) === 2);
await ev(async () => {
  L.go({ type: 'person', id: ph(fp[0]).faces[0].person });
  S.emit('view', 'library');
  L.select([fp[2]]);
  L.photoMenu({ x: 200, y: 60 });
});
await pg.getByRole('menuitem', { name: 'Not Anna' }).click();
await w(200);
await shot('library-who-' + tag);
await pg.locator('dialog').getByLabel('Name', { exact: true }).first().fill('Bea');
await pg.locator('dialog').getByRole('button', { name: 'Save', exact: true }).click();
await w(400);
const fixed = await ev(() => {
  const f = ph(fp[2]).faces[0];
  const name = L.personName(f.person);
  const list = L.L.list.length;
  f.person = undefined; // a later analysis must not put the wrong name back
  L.assignPeople(ph(fp[2]));
  return [name, list, L.personName(f.person)];
});
log(fixed);
check('a wrong face gets the right name and does not go back', fixed[0] === 'Bea' && fixed[1] === 2 && fixed[2] !== 'Anna');
