// Cloud scoreboards: the same paired matches as tools/sim.mjs (--rival, --style), played on many Vercel Sandboxes at once
// instead of this computer's cores, several experiments side by side. One sandbox (8 cores) plays four maps from both
// sides in about a minute and a half, so 10 experiments on 16 maps take about three minutes instead of an hour here.
// It costs money (Vercel's Active CPU and memory: roughly 3 cents a sandbox), so it says how many it starts first.
//
//   node tools/cloud.mjs setup                  once (and after the dependencies change): a sandbox with the game and its
//                                               packages installed, saved as a snapshot that every run starts from
//   node tools/cloud.mjs --maps 16 "--level brutal --rival normal" "--level hard --rival normal --min 20"
//                                               each quoted argument is one experiment: sim.mjs options (not --vs: no git there)
//   node tools/cloud.mjs clean                  remove any sandboxes a stopped run left behind
//
// Options: --maps 16 (maps per experiment, played from both sides)  --from 0 (skip that many maps: a fresh set)  --per 4 (maps per sandbox)  --at-once 30 (sandboxes
// running at once)  --out path (every match as JSON). The code sent is this checkout as it is now, edits included.
// Prints one line per experiment: its share against the other side and the verdict (as sim.mjs's scoreboard).
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, opt, secs, MAPS, share, verdict, sayIt } from './batch.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), SNAP = join(ROOT, 'tools/out/cloud-snapshot');
const SCOPE = [...(process.env.SBX_SCOPE ? ['--scope', process.env.SBX_SCOPE] : []), '--project', process.env.SBX_PROJECT ?? 'vercel-sandbox-default-project']; // (the team: your default one, or SBX_SCOPE)
const sh = (file, argv, input) => new Promise((done, fail) => { const p = execFile(file, argv, { maxBuffer: 1 << 28, cwd: ROOT }, (e, out, err) => (e ? fail(new Error(`${argv.slice(0, 3).join(' ')}: ${(err || e.message).trim().split('\n').slice(-3).join(' ')}`)) : done(out))); if (input) p.stdin.end(input); });
const sbx = (sub, name, ...rest) => sh('vercel', ['sandbox', sub, ...(name ? [name] : []), ...SCOPE, ...rest]);
const run = async (name, script) => { const out = await sbx('exec', name, '--', 'bash', '-c', `${script}; echo __exit=$?`); const code = Number(out.match(/__exit=(\d+)\s*$/)?.[1] ?? 1); if (code) throw new Error(`${name}: exit ${code}\n${out.trim().split('\n').slice(-6).join('\n')}`); return out; };

// this checkout's files (tracked, and new ones not ignored), packed once per run
async function pack() {
  const file = join(mkdtempSync(join(tmpdir(), 'gr-cloud-')), 'src.tgz');
  await new Promise((done, fail) => { const ls = spawn('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT }), tar = spawn('tar', ['-czf', file, '--null', '-T', '-'], { cwd: ROOT, env: { ...process.env, COPYFILE_DISABLE: '1' } }); ls.stdout.pipe(tar.stdin); tar.on('close', (c) => (c ? fail(new Error('tar failed')) : done())); });
  return file;
}
// a fresh sandbox from the snapshot with this code in it; removed by the caller
async function boot(name, src, mins) {
  await sbx('create', null, '--name', name, '--non-persistent', '--snapshot', readFileSync(SNAP, 'utf8').trim(), '--vcpus', '8', '--timeout', `${mins}m`, '--tag', 'app=ground-rules', '--silent');
  await sbx('copy', null, src, `${name}:/vercel/sandbox/src.tgz`);
  await run(name, 'cd /vercel/sandbox/gr && tar -xzf ../src.tgz 2>/dev/null');
}

async function setup() {
  const name = `gr-setup-${Date.now() % 1e6}`, src = await pack();
  console.log('Making the base sandbox (a minute or two) …');
  await sbx('create', null, '--name', name, '--non-persistent', '--vcpus', '8', '--timeout', '20m', '--tag', 'app=ground-rules', '--silent');
  try {
    await sbx('copy', null, src, `${name}:/vercel/sandbox/src.tgz`);
    await run(name, 'mkdir -p /vercel/sandbox/gr && cd /vercel/sandbox/gr && tar -xzf ../src.tgz 2>/dev/null && npm ci --no-audit --no-fund');
    const out = await sh('vercel', ['sandbox', 'snapshot', name, ...SCOPE, '--stop', '--expiration', '30d']).catch((e) => e.message);
    const id = String(out).match(/snap_[A-Za-z0-9_-]+/)?.[0]; if (!id) throw new Error('no snapshot id: ' + out);
    mkdirSync(join(ROOT, 'tools/out'), { recursive: true }); writeFileSync(SNAP, id);
    console.log(`Snapshot ${id} saved (kept 30 days; run setup again after that, or when package.json changes).`);
  } finally { await sbx('remove', name).catch(() => {}); }
}

async function clean() {
  const out = await sbx('list', null, '--all', '--tag', 'app=ground-rules'), names = out.split('\n').slice(1).map((l) => l.trim().split(/\s+/)[0]).filter((n) => n?.startsWith('gr-'));
  if (names.length) await sbx('remove', null, ...names);
  console.log(`Removed ${names.length} sandboxes.`);
}

// --remote job.json: inside a sandbox, play its share of one experiment with sim.mjs (no shell quoting on the way)
async function remote(file) {
  const job = JSON.parse(readFileSync(file, 'utf8'));
  await new Promise((done) => spawn(process.execPath, ['tools/sim.mjs', ...job.args, '--maps', job.maps.join(','), '--runs', '1', '--all', '--jobs', '8', '--out', '/tmp/r.json'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, SEATS: '8' } }).on('close', done));
}

async function main() {
  const words = (s) => s.match(/'[^']*'|\S+/g).map((w) => w.replace(/^'|'$/g, '')); // (a --tweak's JSON goes in single quotes)
  const exps = args.filter((a) => a.includes(' ')).map((s) => ({ s, args: words(s) }));
  if (!exps.length || !existsSync(SNAP)) { console.log(existsSync(SNAP) ? 'Name at least one experiment: see the top of tools/cloud.mjs' : 'No snapshot yet: run node tools/cloud.mjs setup'); process.exit(1); }
  const nMaps = Number(opt('maps', 16)), per = Number(opt('per', 4)), atOnce = Number(opt('at-once', 30)), maps = MAPS.slice(Number(opt('from', 0)), Number(opt('from', 0)) + nMaps); // (--from 40: maps it hasn't been tuned on)
  const jobs = exps.flatMap((e, x) => Array.from({ length: Math.ceil(nMaps / per) }, (_, k) => ({ x, k, args: e.args, maps: maps.slice(k * per, k * per + per) })));
  const mins = Math.max(...exps.map((e) => Number(e.args[e.args.indexOf('--min') + 1]) || 12));
  console.log(`${exps.length} experiments × ${nMaps} maps from both sides: ${jobs.length} sandboxes, ${atOnce} at once (about ${Math.round(jobs.length * 3 * mins / 12)} cents)`);
  const src = await pack(), t0 = Date.now(), results = exps.map(() => []), stamp = Date.now() % 1e6;
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, jobs.length) }, async () => {
    while (next < jobs.length) {
      const j = jobs[next++], name = `gr-${stamp}-${j.x}-${j.k}`;
      for (let tries = 0, busy = 0; tries < 3 && busy < 20; ) { // (busy: Vercel turned the start away for now (429); it waits and asks again)
        try {
          await boot(name, src, Math.ceil(mins * 1.5 + 8));
          const jf = join(tmpdir(), `${name}.json`); writeFileSync(jf, JSON.stringify(j)); await sbx('copy', null, jf, `${name}:/vercel/sandbox/job.json`);
          await run(name, 'cd /vercel/sandbox/gr && node tools/cloud.mjs --remote /vercel/sandbox/job.json > /tmp/log 2>&1');
          results[j.x].push(...JSON.parse(await sbx('read', name, '/tmp/r.json')).filter((r) => !r.error));
          break;
        } catch (e) { if (/429/.test(e.message)) busy++; else console.log(`  ${name}: ${e.message.split('\n')[0]}${++tries < 3 ? ' (trying again)' : ' (gave up)'}`); await new Promise((r) => setTimeout(r, 5000 + Math.random() * 20000)); }
        finally { await sbx('remove', name).catch(() => {}); }
      }
      console.log(`  … ${++done} of ${jobs.length} sandboxes done, ${secs(Date.now() - t0)}`);
    }
  }));
  console.log('');
  for (const [x, e] of exps.entries()) {
    const rs = results[x], pairs = maps.map((m) => rs.filter((r) => r.map === m)).filter((p) => p.length === 2);
    if (!pairs.length) { console.log(`${e.s}\n  no results`); continue; }
    const v = verdict(pairs.map(([a, b]) => (share(a) + share(b)) / 2), Number(opt('close', 2)));
    console.log(`${e.s}\n  ${(v.m * 100).toFixed(1)}% (give or take ${(v.err * 100).toFixed(1)}) over ${v.n} maps: ${sayIt(v.say, 2)}`);
  }
  console.log(`\nTook ${secs(Date.now() - t0)}.`);
  const out = opt('out', join(ROOT, `tools/out/cloud-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`));
  writeFileSync(out, JSON.stringify(exps.map((e, x) => ({ experiment: e.s, matches: results[x] })), null, 1)); console.log(`All the numbers: ${out}`);
}

if (args[0] === 'setup') await setup();
else if (args[0] === 'clean') await clean();
else if (args[0] === '--remote') await remote(args[1]);
else await main();
