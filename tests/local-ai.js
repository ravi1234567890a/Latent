// AI on the person's own hardware: a stand-in model server and image server answer on this machine,
// and nothing may go to a paid service.
const http = require('http');
const seen = [];
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const fake = http.createServer((q, r) => {
  const head = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  if (q.method === 'OPTIONS') return r.writeHead(204, head).end();
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    seen.push({ url: q.url, body: body && JSON.parse(body) });
    const send = (j) => r.writeHead(200, head).end(JSON.stringify(j));
    if (q.url === '/v1/models') return send({ data: [{ id: 'llama3' }, { id: 'qwen2.5vl' }] });
    if (q.url === '/v1/chat/completions')
      return send({ choices: [{ message: { content: '<think>hm {</think>{"say":"Cooled it.","set":{"temp":-30},"areas":[]}' } }] });
    if (q.url === '/sdapi/v1/sd-models') return send([{ model_name: 'inpaint-test' }]);
    if (q.url === '/sdapi/v1/img2img') return send({ images: [png] });
    r.writeHead(404, head).end('{}');
  });
});
await new Promise((ok) => fake.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${fake.address().port}`;
const paid = [];
pg.on('request', (q) => /anthropic|openai|googleapis/.test(q.url()) && paid.push(q.url()));

await ev(async () => {
  localStorage.removeItem('latent-local-ai');
  const { emit } = await import('./js/store.js');
  emit('settings', 'ai');
});
await w(500);
check('settings offers a browser model', /Download model/.test(await pg.locator('dialog').last().textContent()));
await pg.locator('dialog [aria-label="Address of your model server"]').fill(url + '/v1');
await pg.locator('dialog button:has-text("Connect")').first().click();
await pg.waitForFunction(() => /2 models found/.test(document.querySelector('dialog').textContent));
check(
  'a model that can see is picked',
  (await pg.locator('dialog select[aria-label="Model on your computer"]').inputValue()) === 'qwen2.5vl',
);
await pg.locator('dialog [aria-label="Address of your image server"]').fill(url);
await pg.getByRole('button', { name: 'Connect image server', exact: true }).click();
await pg.waitForFunction(() => /inpaint-test/.test(document.querySelector('dialog').textContent));
await shot('local-ai-settings');
await pg.locator('dialog [aria-label="Close"]').click();

const id = await ev(async () => {
  const { lib } = await import('./js/store.js');
  return [...lib.photos.values()].find((x) => x.src && /yosemite-valley/.test(x.src)).id;
});
await open(id);
await ev(async () => (await import('./js/connect.js')).assistant());
await w(300);
await pg.locator('dialog textarea').fill('make it feel like a cold lab');
await pg.locator('dialog textarea').press('Enter');
await pg.waitForFunction(() => /Done on your computer/.test(document.querySelector('dialog .msg.ai:last-child')?.textContent || ''), null, {
  timeout: 30000,
});
await busy();
check('the local model moves the slider', (await ev(async () => (await import('./js/stage.js')).D.rec.p.temp)) === -30);
const chat = seen.find((x) => x.url === '/v1/chat/completions');
check('the photo went to the local model', chat?.body.messages[0].content?.[1]?.image_url.url.startsWith('data:image/jpeg;base64,'));
await pg.locator('dialog [aria-label="Close"]').click();

await ev(async () => (await import('./js/connect.js')).generative({ pts: [[0.5, 0.5]], r: 0.05 }));
await w(300);
await pg.locator('dialog [aria-label="What should be there"]').fill('a small boat');
await pg.locator('dialog button:has-text("Generate")').click();
await pg.waitForFunction(async () => (await import('./js/stage.js')).D.rec.p.heals.some((h) => h.label === 'Generated'), null, {
  timeout: 60000,
});
const fill = seen.find((x) => x.url === '/sdapi/v1/img2img');
check('generative fill ran on the local server', fill?.body.prompt === 'a small boat' && fill.body.mask && fill.body.width === 1024);
await busy();

// Without any server, plain words still work.
await ev(() => localStorage.removeItem('latent-local-ai'));
const rules = await ev(async () =>
  (await import('./js/describe-local.js')).describeLocal('warmer', (await import('./js/params.js')).complete({})),
);
check('built-in words still work', rules.set.temp > 0);
check('nothing was sent to a paid service', paid.length === 0);
fake.close();
