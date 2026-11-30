// A whole map, painted by the game's own map painter and shrunk to fit one picture, with buildings
// outlined (yellow: civilian and capturable; white: town halls) and each starting base ringed in red.
// Add "lines" to trace the road lines in orange on top, so the network reads at a glance.
//   [SIZE=320] node tools/map-view.mjs [seed=7919] [zoom=5] [players=2] [lines]   ->  tools/out/map-<seed>.png
import { load, png } from './load.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';

if (process.env.SIZE) globalThis.localStorage = { getItem: () => process.env.SIZE }; // the map size, as the title screen would store it
// seed=, zoom=, players= (or the same three in that order); a seed past 2^53 stays a string, as check-maps.mjs keeps it (a number lost its low digits and drew another map)
const argv = process.argv.slice(2), opt = Object.fromEntries(argv.filter((a) => a.includes('=')).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)])), pos = argv.filter((a) => !a.includes('=') && a !== 'lines');
const raw = opt.seed ?? pos[0] ?? '7919', seed = Number.isSafeInteger(+raw) ? +raw : raw, z = +(opt.zoom ?? pos[1] ?? 5), players = +(opt.players ?? pos[2] ?? 2);
const { mods: [TER], close } = await load('/src/terrain.ts');
const { toScreen, CELL, SW, SH } = TER;
const t = new TER.Terrain(seed, players); t.prepare();
const W = Math.ceil(SW / z), H = Math.ceil(SH / z), img = Buffer.alloc(W * H * 3, 12);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = t.pixel(x * z, y * z); const k = (y * W + x) * 3; img[k] = (c >> 16) & 255; img[k + 1] = (c >> 8) & 255; img[k + 2] = c & 255; }
const put = (sx, sy, col) => { const x = Math.round(sx / z), y = Math.round(sy / z); if (x < 0 || y < 0 || x >= W || y >= H) return; const k = (y * W + x) * 3; img[k] = col[0]; img[k + 1] = col[1]; img[k + 2] = col[2]; };
const line = (a, b, col) => { const [ax, ay] = toScreen(a[0] * CELL, a[1] * CELL), [bx, by] = toScreen(b[0] * CELL, b[1] * CELL), m = Math.ceil(Math.hypot(bx - ax, by - ay) / z) + 1; for (let i = 0; i <= m; i++) put(ax + ((bx - ax) * i) / m, ay + ((by - ay) * i) / m, col); };
const box = (x, y, w, h, col) => { line([x, y], [x + w, y], col); line([x + w, y], [x + w, y + h], col); line([x + w, y + h], [x, y + h], col); line([x, y + h], [x, y], col); };
if (process.argv[5] === 'lines') for (const l of t.roadLines) for (let k = 1; k < l.length; k++) line(l[k - 1], l[k], [255, 140, 30]);
for (const s of t.sites) box(s.cx, s.cy, s.w, s.h, s.kind === 'townHall' ? [255, 255, 255] : [255, 220, 60]);
for (const [bx, by] of t.bases) for (const r of [9, 9.5]) for (let a = 0; a < 64; a++) line([bx + Math.cos(a / 64 * 6.283) * r, by + Math.sin(a / 64 * 6.283) * r], [bx + Math.cos((a + 1) / 64 * 6.283) * r, by + Math.sin((a + 1) / 64 * 6.283) * r], [230, 40, 40]);
mkdirSync('tools/out', { recursive: true });
writeFileSync(`tools/out/map-${seed}.png`, png(W, H, img));
console.log(`tools/out/map-${seed}.png ${W}x${H}, ${t.villages.length} villages, ${t.roadLines.length} road lines`);
await close();
