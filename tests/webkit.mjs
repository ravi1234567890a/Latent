// Runs the same test scripts in WebKit, the engine behind Safari and every iPhone browser.
// Needs the Linux build:  apt install webkit2gtk-driver xvfb
// This is a small stand-in for a Playwright page. A script that needs more than it offers is skipped, not failed.
import { spawn } from 'child_process';
import fs from 'fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class Skip extends Error {}
const browserPath = () =>
  ['4.1', '4.0']
    .map((v) => `/usr/lib/${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-linux-gnu/webkit2gtk-${v}/MiniBrowser`)
    .find(fs.existsSync);

// Finds elements in the page. how: [kind, value, exact][] then an index.
const FIND = `(how) => {
  const name = (e) => (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.title || '').trim().replace(/\\s+/g, ' ');
  const hit = (a, b, exact) => (b.re != null ? new RegExp(b.re, b.flags).test(a) : exact ? a === b : a.toLowerCase().includes(b.toLowerCase()));
  const roles = { button: 'button,[role=button]', slider: 'input[type=range],[role=slider]', switch: '[role=switch]', dialog: 'dialog,[role=dialog]', menuitem: '[role=menuitem]', checkbox: 'input[type=checkbox]', textbox: 'textarea,input[type=text]' };
  let set = [document];
  for (const [kind, v, exact] of how) {
    if (kind === 'nth') set = set.slice(v < 0 ? v : v, v < 0 && v !== -1 ? v + 1 : v < 0 ? undefined : v + 1);
    else {
      const css = kind === 'css' ? v : kind === 'role' ? roles[v[0]] || '[role=' + v[0] + ']' : '*';
      let l = [...new Set(set.flatMap((r) => [...r.querySelectorAll(css)]))];
      if (kind === 'role' && v[1] != null) l = l.filter((e) => hit(name(e), v[1], exact));
      if (kind === 'label') l = l.filter((e) => e.matches('input,select,textarea,button,[aria-label]') && hit(name(e), v, exact));
      if (kind === 'text') { l = l.filter((e) => hit((e.textContent || '').trim(), v, exact)); l = l.filter((e) => !l.some((x) => x !== e && e.contains(x))); }
      set = l;
    }
  }
  return set;
}`;
const KEYS = {
  Enter: '\uE007',
  Escape: '\uE00C',
  ArrowLeft: '\uE012',
  ArrowUp: '\uE013',
  ArrowRight: '\uE014',
  ArrowDown: '\uE015',
  Delete: '\uE017',
  Backspace: '\uE003',
  Tab: '\uE004',
  Shift: '\uE008',
  Control: '\uE009',
  Alt: '\uE00A',
  Meta: '\uE03D',
};

export async function webkitPage({ width, height, onerror }) {
  const bin = browserPath();
  if (!bin) throw new Error('WebKit is not installed. Run: apt install webkit2gtk-driver xvfb');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = spawn('xvfb-run', ['-a', '-s', '-screen 0 1600x1200x24', 'WebKitWebDriver', `--port=${port}`], {
    stdio: 'ignore',
    detached: true,
  });
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, body: body && JSON.stringify(body) });
    const { value } = await r.json();
    if (/out of bounds/.test(value?.error)) throw new Skip('the pointer outside the window');
    if (value?.error) throw new Error(value.message || value.error);
    return value;
  };
  let base = '';
  const close = async () => {
    if (base) await call('DELETE', base).catch(() => {});
    try {
      process.kill(-proc.pid);
    } catch {}
  };
  try {
    for (let i = 0; ; i++) {
      try {
        await call('GET', '/status');
        break;
      } catch (e) {
        if (i > 50) throw e;
        await sleep(200);
      }
    }
    const s = await call('POST', '/session', {
      capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: bin, args: ['--automation'] } } },
    });
    base = '/session/' + s.sessionId;
    await call('POST', base + '/timeouts', { script: 120000, pageLoad: 60000 });
    await call('POST', base + '/window/rect', { width, height });
  } catch (e) {
    await close();
    throw e;
  }
  const evaluate = async (f, arg) => {
    // Injected scripts have no address of their own, so imports need a full one.
    const src = String(f).replace(/import\((['"])\.\//g, 'import(location.origin + $1/');
    const body = typeof f === 'string' ? `return (${src})` : `return await (${src})(arguments[0])`;
    const r = await call('POST', base + '/execute/async', {
      script: `const done = arguments[arguments.length - 1], args = arguments; (async function () { ${body} }).apply(null, args).then((v) => done({ v: v === undefined ? null : JSON.stringify(v) }), (e) => done({ e: String(e?.stack || e) + ' ' + (e?.message || '') }))`,
      args: [arg === undefined ? null : arg],
    });
    if (r?.e) throw new Error(r.e);
    return r?.v == null ? undefined : (JSON.parse(r.v) ?? undefined); // as text, because WebDriver reorders the keys
  };
  const waitForFunction = async (f, arg, { timeout = 9000 } = {}) => {
    const end = Date.now() + timeout;
    while (!(await evaluate(f, arg).catch(() => false))) {
      if (Date.now() > end) throw new Error('Timed out waiting for ' + String(f).slice(0, 80));
      await sleep(100);
    }
  };
  const listen = () =>
    evaluate(() => {
      window.__errors = [];
      addEventListener('error', (e) => window.__errors.push(e.message));
      addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason?.stack || e.reason)));
    });
  const errors = async () => {
    for (const e of (await evaluate(() => (window.__errors || []).splice(0)).catch(() => [])) || []) onerror(e);
  };
  const act = (type, id, actions, parameters) =>
    call('POST', base + '/actions', { actions: [{ type, id, actions, ...(parameters && { parameters }) }] });
  const mouse = {
    move: (x, y) =>
      act('pointer', 'm', [{ type: 'pointerMove', x: Math.round(x), y: Math.round(y), duration: 0 }], { pointerType: 'mouse' }),
    down: () => act('pointer', 'm', [{ type: 'pointerDown', button: 0 }], { pointerType: 'mouse' }),
    up: () => act('pointer', 'm', [{ type: 'pointerUp', button: 0 }], { pointerType: 'mouse' }),
    async click(x, y) {
      await mouse.move(x, y);
      await mouse.down();
      await mouse.up();
    },
  };
  const some = (o, name) =>
    new Proxy(o, {
      get(t, k) {
        if (k in t || typeof k === 'symbol' || k === 'then') return t[k];
        throw new Skip(`${name}.${k}`);
      },
    });
  const keyboard = some(
    {
      press(combo) {
        const k = combo.split('+').map((x) => KEYS[x] || x);
        return act('key', 'k', [
          ...k.map((value) => ({ type: 'keyDown', value })),
          ...k.reverse().map((value) => ({ type: 'keyUp', value })),
        ]);
      },
    },
    'keyboard',
  );
  const plain = (v) => (v instanceof RegExp ? { re: v.source, flags: v.flags } : v);
  const locator = (how) => {
    const on = (body, arg) => evaluate(new Function('a', `const l = (${FIND})(a.how), e = l[0]; ${body}`), { how, arg });
    const box = async () => {
      const end = Date.now() + 9000;
      for (;;) {
        const b = await on(
          `if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); return r.width ? { x: r.x, y: r.y, width: r.width, height: r.height } : null`,
        );
        if (b) return b;
        if (Date.now() > end) throw new Error('Not found: ' + JSON.stringify(how));
        await sleep(100);
      }
    };
    const add = (...h) => locator([...how, h]);
    return some(
      {
        first: () => add('nth', 0),
        last: () => add('nth', -1),
        nth: (i) => add('nth', i),
        locator: (css) => add('css', css),
        getByText: (t, o) => add('text', plain(t), o?.exact),
        getByRole: (r, o) => add('role', [r, plain(o?.name)], o?.exact),
        count: () => on('return l.length'),
        isVisible: () => on('return !!e && !!e.getClientRects().length'),
        textContent: () => on('return e.textContent'),
        innerText: () => on('return e.innerText'),
        async focus() {
          await on('e.focus()');
        },
        async press(k) {
          await on('e.focus()');
          await keyboard.press(k);
        },
        inputValue: () => on('return e.value'),
        getAttribute: (k) => on('return e.getAttribute(a.arg)', k),
        boundingBox: box,
        async scrollIntoViewIfNeeded() {
          await box();
        },
        async dispatchEvent(type, init) {
          await box();
          const kind = type.startsWith('pointer') ? 'PointerEvent' : /^(mouse|click|dbl|context)/.test(type) ? 'MouseEvent' : 'Event';
          await on(`e.dispatchEvent(new ${kind}(a.arg.type, { bubbles: true, cancelable: true, ...a.arg.init }))`, { type, init });
        },
        async fill(v) {
          await box();
          await on(
            "e.focus(); e.value = a.arg; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }))",
            v,
          );
        },
        async click() {
          const b = await box();
          await mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        },
      },
      'locator',
    );
  };
  let bar = 0,
    inFrame = false;
  const enter = async () => {
    if (inFrame) await call('POST', base + '/frame', { id: 0 });
  };
  const page = some(
    {
      evaluate,
      waitForFunction,
      waitForTimeout: sleep,
      viewportSize: () => ({ width, height }),
      async goto(url) {
        // The window cannot be made as narrow as a phone, so the app then runs in a frame of the right size.
        const framed = width < 500;
        await call('POST', base + '/window/rect', { width: framed ? 600 : width, height: height + bar });
        await call('POST', base + '/url', { url: framed ? new URL(`/__frame?${width}x${height}`, url).href : url });
        const top = await evaluate(() => innerHeight);
        if (top !== height && !bar) {
          bar = height - top; // the title bar takes part of the window
          return page.goto(url);
        }
        inFrame = framed;
        await enter();
        const now = await evaluate(() => [innerWidth, innerHeight]);
        if (now[0] !== width || now[1] !== height) throw new Error(`WebKit opened at ${now.join(' x ')} instead of ${width} x ${height}.`);
        await listen();
      },
      async reload() {
        await errors();
        await call('POST', base + '/refresh', {});
        await enter();
        await listen();
      },
      async screenshot({ path }) {
        fs.writeFileSync(path, Buffer.from(await call('GET', base + '/screenshot'), 'base64'));
      },
      locator: (css) => locator([['css', css]]),
      getByText: (t, o) => locator([['text', plain(t), o?.exact]]),
      getByLabel: (t, o) => locator([['label', plain(t), o?.exact]]),
      getByRole: (r, o) => locator([['role', [r, plain(o?.name)], o?.exact]]),
      async waitForSelector(css, o) {
        await waitForFunction((q) => !!document.querySelector(q)?.getClientRects().length, css, o);
        return some({}, 'element');
      },
      mouse: some(mouse, 'mouse'),
      keyboard,
    },
    'page',
  );
  return { page, errors, close };
}
