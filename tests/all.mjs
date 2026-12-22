// Runs every test script, in Chrome and in Safari's engine, on a desktop and a phone size.
//   node tests/all.mjs                        everything
//   node tests/all.mjs smoke storage          only these scripts
//   ENGINE=chrome SIZE=phone node tests/all.mjs
// Prints a line per run and the reasons for any failure. Full output goes to tests/out/<run>.log.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const want = process.argv.slice(2).map((s) => path.basename(s, '.js'));
const names = fs
  .readdirSync(here)
  .filter((f) => f.endsWith('.js') && f !== 'pre.js')
  .map((f) => f.slice(0, -3))
  .filter((n) => (want.length ? want.includes(n) : n !== 'raw' || process.env.RAW)); // raw.js needs a file to open
const only = (v, all) => (v ? all.filter((x) => x === v) : all);
const engines = only(process.env.ENGINE, ['chrome', 'webkit']);
const sizes = only(process.env.SIZE, ['desktop', 'phone']);
if (!names.length || !engines.length || !sizes.length) {
  console.error('Nothing to run. ENGINE is chrome or webkit, SIZE is desktop or phone, and names come from tests/*.js.');
  process.exit(1);
}
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
const run = (name, engine, size) =>
  new Promise((ok) => {
    const p = spawn(
      process.execPath,
      [path.join(here, 'run.mjs'), path.join(here, name + '.js'), ...(size === 'phone' ? ['390', '800'] : [])],
      {
        env: { ...process.env, ENGINE: engine },
        detached: true,
      },
    );
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    const t = setTimeout(() => {
      text += '\nFAIL took longer than 5 minutes';
      process.kill(-p.pid, 'SIGTERM');
    }, 3e5);
    p.on('close', (code) => {
      clearTimeout(t);
      fs.writeFileSync(path.join(here, 'out', `${name}-${engine}-${size}.log`), text);
      ok({ code, text });
    });
  });
let bad = 0;
for (const engine of engines)
  for (const size of sizes)
    for (const name of names) {
      const at = Date.now(),
        { code, text } = await run(name, engine, size),
        lines = text.split('\n'),
        n = lines.filter((l) => l.startsWith('PASS')).length,
        skip = lines.find((l) => l.startsWith('SKIP'));
      if (code) bad++;
      console.log(
        `${code ? 'FAIL' : 'ok  '} ${engine} ${size} ${name}: ${n} passed${skip ? ', rest skipped' : ''} (${Math.round((Date.now() - at) / 1000)} s)`,
      );
      if (code)
        for (const l of lines.filter((l) => /^(FAIL|Error|\w*Error:)/.test(l)).slice(0, 8)) console.log('       ' + l.slice(0, 300));
    }
console.log(bad ? `${bad} of the runs failed.` : 'All runs passed.');
process.exit(bad ? 1 : 0);
