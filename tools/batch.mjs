// What tools/sim.mjs (whole matches) and tools/drills.mjs (staged battles) share: the game bundled once per batch,
// each game in its own process, several at once, and the scoreboard's maths.
import { spawn, execSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seat } from './load.mjs';

export const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
export const secs = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60000)}m${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}s`);

// The maps a scoreboard plays, in order: the four sim.mjs has always used, then more
export const MAPS = [777, 4242, 1234, 5555, ...Array.from({ length: 196 }, (_, k) => 1000 + k * 37)];

// --vs REF: the computer in that commit, written next to the game so the bundler finds it, its imports pointed at today's game
export function mindOf(ref) {
  const sha = execSync(`git rev-parse --short ${ref}`).toString().trim(), mind = `/tools/out/ai-${sha}.ts`;
  mkdirSync(fileURLToPath(new URL('out', import.meta.url)), { recursive: true });
  writeFileSync(fileURLToPath(new URL('..' + mind, import.meta.url)), execSync(`git show ${sha}:src/ai.ts`).toString().replace(/from '\.\/(\w+)'/g, "from '/src/$1'"));
  return { mind, vs: `${ref} (${sha})` };
}

// The game bundled once for the whole batch (and the other computer with it, for --vs); every game loads that file
export async function bundled(mind) {
  const { bundle } = await import('./headless.mjs'), file = await bundle({ mind });
  process.on('exit', () => rmSync(file, { force: true })); process.on('SIGINT', () => process.exit(130));
  return file;
}

// One game: `node script --one job` in its own process (so several run at once, each gets the map size it asks for, and
// nothing one leaves behind reaches the next). It prints `@n` lines as it goes (the progress readout) and its result as
// the last line, in JSON.
export const progress = new Map(); const running = new Set(); // how far each running game has got; their processes
export async function child(script, job) {
  const up = await seat(); // (one of the seats shared by every batch on the machine, at low priority)
  return new Promise((done) => {
    const p = spawn(process.execPath, [script, '--one', JSON.stringify(job)], { stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(p); p.on('exit', () => running.delete(p));
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; const m = String(d).match(/@(\d+)\n(?![\s\S]*@\d)/); if (m) progress.set(job, Number(m[1])); }); p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => { up(); progress.delete(job); try { done(JSON.parse(out.trim().split('\n').pop())); } catch { done({ ...job, error: (err || out || `exit ${code}`).trim().split('\n').slice(-6).join('\n') }); } });
  });
}

// n at once; each(result) after every game, and once it returns true nothing new starts and the games still playing are stopped
export async function pool(script, jobs, n, each) {
  const results = []; let next = 0, stop = false;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (next < jobs.length && !stop) { const j = jobs[next++]; const r = await child(script, j); if (stop) break; results.push(r); if (each(r)) { stop = true; for (const p of running) p.kill(); } } }));
  return results;
}

// How many at once: a core each, leaving one, and no more than a game per 2.5 GB of memory (a 25-minute match peaks
// near 0.4 GB now the bundler stays out of it, and the rest of the machine needs room: squeezed for memory, every match
// crawls). On Apple chips the slower cores still add games, at about half speed.
export function defaultJobs() {
  return Math.max(1, Math.min(cpus().length - 1, Math.floor(totalmem() / 2 ** 30 / 2.5)));
}

// A match's score in a pair (sim.mjs --vs, --rival, --style; cloud.mjs): this computer's score against the other one. A match's score is this computer's share of all the fighters' worth on
// the field, averaged over every minute played (a win counts as all of it from then on). Each map and run is played from
// both sides and the two averaged, so the edge of the side you start on cancels. Why the average, and not who was ahead at
// the end: a late battle swings on chance, so the end of a match is mostly noise (against a computer with one harvester
// fewer, 32 matches of 25 minutes couldn't tell; the average over 12 minutes could, from a quarter of the play). The
// early minutes are near-certain and the late ones noisy, and the average weighs them as such.
export const share = (r) => { const me = r.old ? 0 : 1, won = r.old ? 'won' : 'lost', end = Math.ceil(r.at / 60); let s = 0;
  for (let m = 1; m <= r.min; m++) { const q = r.rows.find((x) => x.m === m); s += r.end !== 'play' && m >= end ? (r.end === won ? 1 : 0) : (q?.['val' + me] ?? 0) / Math.max(1, (q?.['val' + me] ?? 0) + (q?.['val' + (1 - me)] ?? 0)); }
  return s / r.min; };

// xs: one number a pair in [0, 1], in the order the pairs started (50% is level). The score, its give-or-take (95%), and
// a verdict once one is safe: clear of 50% by 2.6 standard errors (stricter than the usual 2, as it's looked at after
// every pair), or narrower than `close` points either side of 50%. Never before six pairs.
export function verdict(xs, close) {
  const n = xs.length, m = xs.reduce((s, x) => s + x, 0) / n;
  const se = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, n - 1) / n);
  const say = n < 6 ? null : Math.abs(m - 0.5) > 2.6 * se ? (m > 0.5 ? 'BETTER' : 'WORSE') : 2.6 * se < close / 100 ? 'LEVEL' : null;
  return { n, m, err: 1.96 * se, say };
}
export const sayIt = (say, close) => say === 'BETTER' ? 'BETTER: this computer is stronger' : say === 'WORSE' ? 'WORSE: this computer is weaker' : say === 'LEVEL' ? `LEVEL: no difference as big as ${close} points` : 'NO CLEAR ANSWER yet: play more (--pairs), or the difference is small';
