// Nothing may be wider than the screen, whatever the photo is called.
for (const id of ['s-lake-meadow', 's-grand-canyon']) {
  await open(id);
  await ev(async () => {
    const { D } = await import('./js/stage.js');
    const b = document.querySelector('.nm b');
    if (b) b.textContent = 'A very long photo title that goes on and on ' + D.rec.id;
  });
  await w(200);
  for (const tool of ['edit', 'presets', 'crop', 'retouch', 'masks', 'quick', 'history', 'info']) {
    await ev(async (t) => (await import('./js/panels.js')).setTool(t), tool);
    await w(150);
    const width = await ev(() => [document.body.scrollWidth, innerWidth, document.querySelector('#bar .tb.pri').getBoundingClientRect().right, document.querySelector('#bar .tb.pri').offsetWidth]);
    check(`${id} ${tool} fits the screen ${width}`, width[0] <= width[1] && width[2] <= width[1] && width[3] >= 44);
  }
}
await ev(async () => (await import('./js/panels.js')).setTool('edit'));
await shot('phone-width');
