// Loads the game's TypeScript modules in Node, so map checks run without a browser.
import { deflateSync } from 'node:zlib';
import { mkdtempSync, rmSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir, availableParallelism, setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Through a Vite dev server: simplest, for a tool that looks at a map or two.
export async function load(...paths) {
  const { createServer } = await import('vite');
  const server = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
  const mods = [];
  for (const p of paths) mods.push(await server.ssrLoadModule(p));
  return { mods, close: () => server.close() };
}

// One game file and everything it imports, built into a single plain module in a temporary folder (about a
// tenth of a second), so worker threads can each import it at once. A Vite server per worker would cost
// seconds and a few hundred MB each. Call rm() when done.
export async function bundle(entry) {
  const { build } = await import('vite');
  const dir = mkdtempSync(join(tmpdir(), 'ground-rules-'));
  await build({ root: ROOT, configFile: false, logLevel: 'error', publicDir: false, build: { outDir: dir, emptyOutDir: false, minify: false, target: 'esnext', lib: { entry, formats: ['es'], fileName: () => 'mod.mjs' } } });
  return { file: join(dir, 'mod.mjs'), rm: () => rmSync(dir, { recursive: true, force: true }) };
}

// How many worker threads to use: every core but two (other work, and other checks, share the machine), at most 8
// (each map's painting tables take a few hundred MB). WORKERS=n overrides.
export const workerCount = (jobs) => Math.max(1, Math.min(jobs, +process.env.WORKERS || Math.min(8, SEATS)));

// Seats: every heavy check on this computer (sims, stuck-hunts, map sweeps, from any worktree or session) shares one
// set of seats, a core each, leaving two for the person at the keyboard. A job takes a seat before it starts and gives it
// back when done, so two big runs at once take turns instead of each grabbing every core and both crawling (and filling
// memory). Waiting runs queue in the order they asked. A seat is a file holding its owner's process id; one whose owner
// died (Ctrl-C) is taken back. Anything that sits down also lowers its own priority, and the processes it starts
// inherit that, so the browser, the game and the editor stay quick while a batch runs.
const SEATS = +process.env.SEATS || Math.max(1, availableParallelism() - 2), SEAT_DIR = join(tmpdir(), 'ground-rules-seats');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const owner = (f) => { try { return +readFileSync(join(SEAT_DIR, f), 'utf8'); } catch { return 0; } };
const held = new Set(); let tickets = 0, niced = false;
process.on('exit', () => held.forEach((f) => rmSync(f, { force: true })));
export async function seat() {
  if (!niced) { niced = true; try { setPriority(10); } catch {} }
  mkdirSync(SEAT_DIR, { recursive: true });
  const ticket = join(SEAT_DIR, `q-${String(Date.now()).padStart(15, '0')}-${process.pid}-${tickets++}`);
  writeFileSync(ticket, String(process.pid)); held.add(ticket);
  for (;;) {
    const files = readdirSync(SEAT_DIR);
    for (const f of files) if (!alive(owner(f))) rmSync(join(SEAT_DIR, f), { force: true }); // (a file still being written reads as 0, which counts as alive)
    const queue = files.filter((f) => f.startsWith('q-')).sort(), free = SEATS - files.filter((f) => f.startsWith('s-')).length;
    if (queue.indexOf(ticket.slice(SEAT_DIR.length + 1)) < free) {
      for (let k = 0; k < SEATS; k++) {
        const s = join(SEAT_DIR, `s-${k}`);
        try { writeFileSync(s, String(process.pid), { flag: 'wx' }); } catch { continue; }
        rmSync(ticket, { force: true }); held.delete(ticket); held.add(s);
        return () => { rmSync(s, { force: true }); held.delete(s); };
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

// Runs jobs on worker threads: each worker runs `file` with `data` and answers one message (a job) with one message
// (its result). Jobs go to whichever worker is free; results come back in job order. onResult(result, done, total) is
// told as each finishes.
export function pool(file, data, jobs, onResult = () => {}) {
  const n = workerCount(jobs.length), results = new Array(jobs.length);
  let next = 0, done = 0;
  return new Promise((resolve, reject) => {
    if (!jobs.length) return resolve(results);
    const ws = [];
    const give = async (w) => { if (next < jobs.length) { const job = next++; w.up = await seat(); w.job = job; w.postMessage(jobs[job]); } else w.terminate(); };
    for (let k = 0; k < n; k++) {
      const w = new Worker(file, { workerData: data });
      w.on('message', (r) => { w.up(); results[w.job] = r; done++; onResult(r, done, jobs.length); if (done === jobs.length) { ws.forEach((x) => x.terminate()); resolve(results); } else give(w); });
      w.on('error', (e) => { w.up?.(); ws.forEach((x) => x.terminate()); reject(e); });
      ws.push(w); give(w);
    }
  });
}

// An RGB picture as PNG file bytes (for the map tools' pictures)
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
