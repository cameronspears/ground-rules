// Loads the game's TypeScript modules in Node, so map checks run without a browser.
import { deflateSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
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
export const workerCount = (jobs) => Math.max(1, Math.min(jobs, +process.env.WORKERS || Math.min(8, availableParallelism() - 2)));

// Runs jobs on worker threads: each worker runs `file` with `data` and answers one message (a job) with one message
// (its result). Jobs go to whichever worker is free; results come back in job order. onResult(result, done, total) is
// told as each finishes.
export function pool(file, data, jobs, onResult = () => {}) {
  const n = workerCount(jobs.length), results = new Array(jobs.length);
  let next = 0, done = 0;
  return new Promise((resolve, reject) => {
    if (!jobs.length) return resolve(results);
    const ws = [];
    const give = (w) => { if (next < jobs.length) { w.job = next++; w.postMessage(jobs[w.job]); } else w.terminate(); };
    for (let k = 0; k < n; k++) {
      const w = new Worker(file, { workerData: data });
      w.on('message', (r) => { results[w.job] = r; done++; onResult(r, done, jobs.length); if (done === jobs.length) { ws.forEach((x) => x.terminate()); resolve(results); } else give(w); });
      w.on('error', (e) => { ws.forEach((x) => x.terminate()); reject(e); });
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
