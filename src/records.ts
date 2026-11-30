// The SERVICE RECORD screen, and the pieces of it other screens show (medals, rank badges, a battle's chart, the medal
// toast): drawn as pixel art straight into the interface layer, like the rest of the menus. What it shows comes from
// career.ts; where things are clickable it tells the game through Host.rect, and the game says what was clicked.
import { C, panel, rivets, inset } from './ui';
import type { Backup } from './save';
import { text, textWidth, TOUCH } from './font';
import type { Stats } from './game';
import { CHALLENGES, RIVALS, CHALLENGE, type Challenge } from './challenges';
import { type Career, type Battle, type Medal, MEDALS, MEDAL, GROUPS, RANKS, rankOf, rankXp, PAINTS, TRIMS, ROSTER, LEVELS, unlocked, rewardHow, rewardsOf, ORDERS, weekOrders, weekEnds, weekNo, challengeOpen } from './career';

export interface Host {
  ctx: CanvasRenderingContext2D; FW: number; FH: number; time: number; mouse: { hx: number; hy: number }; blank: Stats; // blank: a battle with nothing in it (medal progress between battles)
  rect(id: string, x: number, y: number, w: number, h: number): void; // somewhere clickable
  icon(key: string, x: number, y: number, w: number, h: number): void; // a unit's picture, centred in the box
  unitName(key: string): string; modeName(key: string): string;
  paintArt(id: string, big: boolean): HTMLCanvasElement | null; // your army in a paint, for the armoury
}
export type Tab = 'overview' | 'battles' | 'medals' | 'rivals' | 'challenges' | 'armoury';
export const TABS: [Tab, string][] = [['overview', 'OVERVIEW'], ['battles', 'BATTLES'], ['medals', 'MEDALS'], ['rivals', 'RIVALS'], ['challenges', 'CHALLENGES'], ['armoury', 'ARMOURY']];
export interface View { tab: Tab; sel: number; keep?: Keep } // sel: the battle picked on BATTLES; keep: where backing up or restoring stands
// Backing up and restoring, on OVERVIEW's bottom line: a restore waits on a yes (it replaces this record); either ends with a word for a few seconds
export type Keep = { step: 'ask'; from: Career; at: number; data: Backup } | { step: 'said'; text: string; t: number }; // from, at: the backup's record and when it was made

export const clock = (s: number) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`; };
export const num = (n: number) => Math.round(n).toLocaleString('en-US');
const hours = (s: number) => (s < 3600 ? `${Math.floor(s / 60)}M` : `${Math.floor(s / 3600)}H ${Math.floor((s % 3600) / 60)}M`);
const ago = (at: number) => { const d = (Date.now() - at) / 1000; return d < 3600 ? `${Math.max(1, Math.floor(d / 60))} MIN AGO` : d < 86400 ? `${Math.floor(d / 3600)} HR AGO` : `${Math.floor(d / 86400)} DAY${d >= 172800 ? 'S' : ''} AGO`; };
const pct = (w: number, l: number) => (w + l ? `${Math.round((w / (w + l)) * 100)}%` : '-');
const centre = (ctx: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, c: string, sc = 1) => text(ctx, s, Math.round(x + (w - textWidth(s, sc)) / 2), y, c, sc, C.ink);
const right = (ctx: CanvasRenderingContext2D, s: string, x: number, y: number, c: string, sc = 1) => text(ctx, s, x - textWidth(s, sc), y, c, sc, C.ink);
const over = (H: Host, x: number, y: number, w: number, h: number) => H.mouse.hx >= x && H.mouse.hx < x + w && H.mouse.hy >= y && H.mouse.hy < y + h;
function wrap(s: string, w: number) { const out: string[] = []; let line = ''; for (const word of s.split(' ')) { const t = line ? line + ' ' + word : word; if (textWidth(t) > w && line) { out.push(line); line = word; } else line = t; } if (line) out.push(line); return out; }
function head(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, w: number) { text(ctx, s, x, y, C.gold, 1, C.ink); ctx.fillStyle = C.goldD; ctx.fillRect(x + textWidth(s) + 4, y + 3, Math.max(0, w - textWidth(s) - 4), 1); }

// ---- medals: a ribbon in its group's colours and a disc in its grade's metal, with its group's mark ----
const RIBBON: Record<string, [string, string]> = { VICTORY: ['#b8281c', '#f0c030'], COMBAT: ['#34343a', '#b8281c'], 'BIG MOMENTS': ['#2c4c8a', '#f0c030'], EMPIRE: ['#527c40', '#e8dcc0'], MODES: ['#6e4c80', '#e8dcc0'], SERVICE: ['#4a6c94', '#e8dcc0'] };
const METAL = [[], ['#c07a3a', '#7a4a20', '#eaa868'], ['#c4c8d0', '#767c88', '#f4f6fa'], ['#f0c030', '#9a7418', '#fff0a0']];
export const GRADE = ['', 'BRONZE', 'SILVER', 'GOLD'];
const MARK: Record<string, string[]> = { // each group's mark, 5 by 5
  VICTORY: ['..#..', '.###.', '#####', '.#.#.', '#...#'], COMBAT: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'], 'BIG MOMENTS': ['...#.', '..#..', '.###.', '..#..', '.#...'],
  EMPIRE: ['####.', '#####', '####.', '#....', '#....'], MODES: ['..#..', '.#.#.', '#...#', '.#.#.', '..#..'], SERVICE: ['#...#', '##.##', '.###.', '..#..', '.....'],
};
export const MEDAL_W = 18, MEDAL_H = 26;
export function medalIcon(ctx: CanvasRenderingContext2D, m: Medal, x: number, y: number, earned: boolean, t: number, progress = 0) {
  x = Math.round(x); y = Math.round(y);
  const [r0, r1] = earned ? RIBBON[m.group] : ['#34363c', '#44474e'], [mc, md, ml] = earned ? METAL[m.grade] : ['#2a2c32', '#1c1d22', '#3a3d45'];
  ctx.fillStyle = C.ink; ctx.fillRect(x + 3, y, 12, 11);
  for (let i = 0; i < 10; i++) { ctx.fillStyle = i === 2 || i === 7 ? r1 : r0; ctx.fillRect(x + 4 + i, y + 1, 1, 9); }
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x + 4, y + 8, 10, 2);
  ctx.fillStyle = C.ink; ctx.fillRect(x + 8, y + 10, 2, 2); // the ring it hangs from
  const cx = x + 9, cy = y + 18, R = 7;
  for (let j = -R - 1; j <= R + 1; j++) { const w = Math.round(Math.sqrt(Math.max(0, (R + 1) * (R + 1) - j * j))); ctx.fillStyle = C.ink; ctx.fillRect(cx - w, cy + j, w * 2, 1); }
  for (let j = -R; j <= R; j++) { const w = Math.round(Math.sqrt(R * R - j * j)); ctx.fillStyle = j < -2 ? ml : j > 3 ? md : mc; ctx.fillRect(cx - w, cy + j, w * 2, 1); }
  const mk = MARK[m.group]; ctx.fillStyle = earned ? md : '#4a4e58';
  mk.forEach((row, j) => { for (let i = 0; i < 5; i++) if (row[i] === '#') ctx.fillRect(cx - 3 + i, cy - 2 + j, 1, 1); });
  if (earned && m.grade === 3 && Math.floor(t * 1.5 + x * 0.13) % 5 === 0) { ctx.fillStyle = '#ffffff'; ctx.fillRect(cx - 4, cy - 4, 1, 1); ctx.fillRect(cx - 5, cy - 4, 3, 1); ctx.fillRect(cx - 4, cy - 5, 1, 3); } // gold glints now and then
  if (!earned && progress > 0) { ctx.fillStyle = C.ink; ctx.fillRect(x + 1, y + MEDAL_H - 1, MEDAL_W - 2, 2); ctx.fillStyle = C.goldD; ctx.fillRect(x + 1, y + MEDAL_H - 1, Math.max(1, Math.round((MEDAL_W - 2) * progress)), 2); } // how close
}

// ---- rank badges: chevrons, bars, leaves, an eagle, stars ----
const STAR = ['..#..', '.###.', '#####', '.###.', '#...#'];
export function insignia(ctx: CanvasRenderingContext2D, rank: number, x: number, y: number, s = 1) { // a 22 by 18 badge (times s)
  const px = (dx: number, dy: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(x + dx * s, y + dy * s, s, s); };
  const gold = [C.gold, C.goldD], silver = ['#e4e8ee', '#8a909a'];
  const blit = (rows: string[], ox: number, oy: number, [c, d]: string[]) => { rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === '#') { px(ox + i + 1, oy + j + 1, C.ink); } }); rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === '#') px(ox + i, oy + j, j > rows.length / 2 ? d : c); }); };
  const chevron = (oy: number, c: string[]) => { for (let dx = -6; dx <= 6; dx++) { const dy = Math.abs(dx) >> 1; for (const k of [0, 1]) { px(11 + dx + 1, oy + dy + k + 1, C.ink); } } for (let dx = -6; dx <= 6; dx++) { const dy = Math.abs(dx) >> 1; px(11 + dx, oy + dy, c[0]); px(11 + dx, oy + dy + 1, c[1]); } };
  const rocker = (oy: number) => { for (let dx = -6; dx <= 6; dx++) { const dy = 3 - (Math.abs(dx) >> 1); px(11 + dx + 1, oy + dy + 1, C.ink); px(11 + dx, oy + dy, gold[0]); px(11 + dx, oy + dy + 1, gold[1]); } };
  const bar = (ox: number, c: string[]) => { for (let j = 0; j < 12; j++) for (let i = 0; i < 3; i++) px(ox + i + 1, 3 + j + 1, C.ink); for (let j = 0; j < 12; j++) for (let i = 0; i < 3; i++) px(ox + i, 3 + j, i === 0 ? c[0] : c[1]); };
  const LEAF = ['....#....', '...###...', '.#.###.#.', '#########', '.#######.', '..#####..', '.#######.', '#.#.#.#.#', '....#....', '....#....', '...###...'];
  const EAGLE = ['.#..........#.', '##....##....##', '###..####..###', '.############.', '..##########..', '....######....', '.....####.....', '....##..##....', '...##....##...'];
  if (rank === 0) { blit(['#########', '#.......#', '#.......#', '#.......#', '.#.....#.', '..#...#..', '...###...'], 7, 5, gold); return; } // RECRUIT: an empty shield
  if (rank <= 5) { const n = Math.min(3, rank); for (let k = 0; k < n; k++) chevron(2 + k * 4, gold); if (rank >= 4) rocker(13); if (rank >= 5) { rocker(10); blit(STAR, 9, 9, silver); } return; }
  if (rank === 6) { bar(10, silver); return; }
  if (rank === 7) { bar(7, silver); bar(13, silver); return; }
  if (rank === 8 || rank === 9) { blit(LEAF, 7, 3, rank === 8 ? gold : silver); return; }
  if (rank === 10) { blit(EAGLE, 4, 4, silver); return; }
  const n = rank - 10, w = n * 6 - 1; // BRIGADIER and up: a star each (FIELD MARSHAL: five gold, and a wreath)
  if (rank === 15) { for (const [ox, oy] of [[9, 1], [3, 5], [15, 5], [5, 11], [13, 11]]) blit(STAR, ox, oy, gold); for (let a = 0; a < 18; a++) { const ang = Math.PI * (0.15 + 0.7 * (a / 17)); px(Math.round(11 - Math.cos(ang) * 10), Math.round(9 + Math.sin(ang) * 8), a & 1 ? '#7ea040' : '#527c40'); px(Math.round(11 + Math.cos(ang) * 10), Math.round(9 + Math.sin(ang) * 8), a & 1 ? '#7ea040' : '#527c40'); } return; }
  for (let k = 0; k < n; k++) blit(STAR, Math.round(11 - w / 2) + k * 6, 6, silver);
}

// ---- a battle's chart: both armies' worth over time, and the land each held ----
export function chart(ctx: CanvasRenderingContext2D, pts: number[][], x: number, y: number, w: number, h: number, you = '#7aa6e8') {
  inset(ctx, x, y, w, h);
  if (pts.length < 2) { centre(ctx, 'TOO SHORT TO CHART', x, y + h / 2 - 3, w, C.muted); return; }
  const lh = Math.round(h * 0.32), ah = h - lh - 24, ax = x + 4, aw = w - 8, end = pts[pts.length - 1][0] || 1;
  const top = Math.max(1000, ...pts.map((p) => Math.max(p[1], p[2]))), ltop = Math.max(10, ...pts.map((p) => Math.max(p[3], p[4])));
  const X = (t: number) => ax + Math.round((t / end) * (aw - 1));
  // the grid: a line every 5 or 10 minutes
  const step = end > 2400 ? 600 : end > 900 ? 300 : 120;
  for (let t = step; t < end; t += step) { ctx.fillStyle = 'rgba(232,220,192,0.07)'; ctx.fillRect(X(t), y + 2, 1, h - 4); }
  const line = (k: number, base: number, hh: number, max: number, c: string, fill: boolean) => {
    const Y = (v: number) => base + hh - Math.round((v / max) * (hh - 1));
    if (fill) { ctx.fillStyle = c; ctx.globalAlpha = 0.18; for (let i = 1; i < pts.length; i++) { const x0 = X(pts[i - 1][0]), x1 = X(pts[i][0]); for (let xx = x0; xx < x1; xx++) { const f = (xx - x0) / Math.max(1, x1 - x0), v = pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * f, yy = Y(v); ctx.fillRect(xx, yy, 1, base + hh - yy); } } ctx.globalAlpha = 1; }
    ctx.fillStyle = c;
    for (let i = 1; i < pts.length; i++) { const x0 = X(pts[i - 1][0]), x1 = X(pts[i][0]), y0 = Y(pts[i - 1][k]), y1 = Y(pts[i][k]), n = Math.max(1, x1 - x0, Math.abs(y1 - y0)); for (let j = 0; j <= n; j++) ctx.fillRect(Math.round(x0 + ((x1 - x0) * j) / n), Math.round(y0 + ((y1 - y0) * j) / n), 1, 2); }
  };
  text(ctx, 'ARMY WORTH', ax, y + 3, C.muted); right(ctx, '$' + (top >= 10000 ? Math.round(top / 1000) + 'K' : num(top)), x + w - 4, y + 3, C.muted);
  line(2, y + 12, ah, top, C.bad, true); line(1, y + 12, ah, top, you, true);
  const ly = y + 12 + ah + 2; ctx.fillStyle = 'rgba(232,220,192,0.12)'; ctx.fillRect(x + 2, ly - 1, w - 4, 1);
  text(ctx, 'LAND HELD', ax, ly + 2, C.muted); right(ctx, `${Math.round(ltop)}%`, x + w - 4, ly + 2, C.muted);
  line(4, ly + 11, lh - 2, ltop, C.bad, false); line(3, ly + 11, lh - 2, ltop, you, false);
  for (let t = step; t < end; t += step) if (X(t) + 14 < x + w) text(ctx, `${t / 60}M`, X(t) + 2, y + h - 9, 'rgba(232,220,192,0.35)');
}

// ---- the medal toast: a medal earned mid-battle slides in, holds, and slides away ----
export interface Toast { id: string; t: number; order?: boolean } // t: when it was earned (game.time); order: a weekly order, not a medal
export function toastWords(q: Toast): [string, string] { // a phone says a toast in its one news line: what it is, and its name
  const o = q.order ? ORDERS.find((r) => r.id === q.id) : undefined;
  return o ? [`WEEKLY ORDER +${num(o.xp)} XP`, o.text] : [`${GRADE[MEDAL[q.id].grade]} MEDAL`, MEDAL[q.id].name];
}
export function drawToasts(H: Host, toasts: Toast[], x: number, y: number) { // x: their right-hand edge
  const ctx = H.ctx;
  toasts.slice(0, 3).forEach((q, i) => {
    const o = q.order ? ORDERS.find((r) => r.id === q.id) : undefined, m = o ? MEDALS[0] : MEDAL[q.id], name = o ? o.text : m.name, age = H.time - q.t, life = 6, slide = Math.min(1, age / 0.25, (life - age) / 0.4), w = Math.max(150, textWidth(name) + 46), xx = Math.round(x - w + (1 - Math.max(0, slide)) * (w + 10)), yy = y + i * 34;
    if (slide <= 0) return;
    panel(ctx, xx, yy, w, 30); ctx.fillStyle = o ? C.ok : METAL[m.grade][0]; ctx.fillRect(xx + 1, yy + 1, 2, 28);
    if (o) orderMark(ctx, xx + 8, yy + 6, true); else medalIcon(ctx, m, xx + 6, yy + 2, true, H.time);
    text(ctx, o ? `WEEKLY ORDER COMPLETE  +${num(o.xp)} XP` : `${GRADE[m.grade]} MEDAL EARNED`, xx + 28, yy + 6, C.muted, 1, C.ink);
    text(ctx, name, xx + 28, yy + 16, C.gold, 1, C.ink);
  });
}

// ---- the commander strip: badge, rank, experience to the next ----
export function commander(H: Host, c: Career, x: number, y: number, w: number, gain = 0, f = 1) { // gain: experience just earned, filling in as f goes 0 to 1
  const ctx = H.ctx, xp = c.xp - gain * (1 - f), r = rankOf(xp), next = r + 1 < RANKS.length ? rankXp(r + 1) : rankXp(r), lo = rankXp(r);
  inset(ctx, x, y, 30, 26, '#1a1c22'); insignia(ctx, r, x + 4, y + 4);
  text(ctx, RANKS[r], x + 36, y + 2, C.gold, 2, C.ink);
  const bw = w - 36, by = y + 19, fr = r + 1 < RANKS.length ? (xp - lo) / (next - lo) : 1;
  ctx.fillStyle = C.ink; ctx.fillRect(x + 36, by, bw, 5); ctx.fillStyle = '#2a2c32'; ctx.fillRect(x + 37, by + 1, bw - 2, 3);
  ctx.fillStyle = C.goldD; ctx.fillRect(x + 37, by + 1, Math.round((bw - 2) * Math.max(0, Math.min(1, fr))), 3); ctx.fillStyle = C.gold; ctx.fillRect(x + 37, by + 1, Math.round((bw - 2) * Math.max(0, Math.min(1, fr))), 1);
  const note = r + 1 < RANKS.length ? `${num(xp)} / ${num(next)} XP  NEXT: ${RANKS[r + 1]}` : `${num(xp)} XP  THE TOP OF THE LADDER`;
  if (36 + textWidth(RANKS[r], 2) + 12 + textWidth(note) <= w) { right(ctx, note, x + w, y + 7, C.cream); return 26; }
  text(ctx, `${num(xp)} / ${num(next)} XP`, x + 36, y + 27, C.cream, 1, C.ink); return 35; // (no room beside the rank: under the bar) // returns how tall it came out
}

// ---- the screen ----
export function drawRecords(H: Host, c: Career, v: View) {
  const ctx = H.ctx, W = Math.min(H.FW - 12, 780), x0 = Math.round((H.FW - W) / 2), t = H.time;
  ctx.fillStyle = 'rgba(8,8,10,0.86)'; ctx.fillRect(0, 0, H.FW, H.FH);
  const tall = Math.min(H.FH - 12, 500); let y = Math.round((H.FH - tall) / 2) + 1; // (as tall as the screen allows, up to 500: the tabs fill what they're given)
  // title and tabs
  text(ctx, 'SERVICE RECORD', x0, y, C.gold, 2, C.ink);
  let tx = x0 + W;
  const back = 'BACK', bw = textWidth(back) + 16; tx -= bw;
  button(H, 'rec:back', back, tx, y - 1, bw, 15, false);
  for (const [k, label] of TABS.filter(([k]) => !TOUCH || (k !== 'rivals' && k !== 'challenges')).reverse()) { // (a touch screen plays only AUTOPILOT: rivals and challenges are Standard battles)
    const newMedals = k === 'medals' ? Object.keys(c.medals).length - c.seen : 0, l = newMedals > 0 ? `${label} +${newMedals}` : label, w = textWidth(l) + 14;
    tx -= w + 3; button(H, 'rec:tab:' + k, l, tx, y - 1, w, 15, v.tab === k, newMedals > 0);
  }
  y += 20;
  // the commander, and the medal count
  const medals = Object.keys(c.medals).length;
  commander(H, c, x0, y, Math.round(W * 0.62));
  const mx = x0 + Math.round(W * 0.62) + 14;
  const count = `${medals}/${MEDALS.length}`, cw = Math.max(textWidth('MEDALS'), textWidth(count, 2)) + 8;
  text(ctx, 'MEDALS', mx, y + 2, C.muted, 1, C.ink); text(ctx, count, mx, y + 12, C.gold, 2, C.ink);
  const best = MEDALS.filter((m) => c.medals[m.id]).sort((a, b) => b.grade - a.grade || c.medals[b.id] - c.medals[a.id]).slice(0, Math.max(0, Math.floor((x0 + W - mx - cw) / 19))); // (your finest, gold first)
  best.forEach((m, i) => medalIcon(ctx, m, mx + cw + i * 19, y, true, t));
  y += 34;
  const ctxArea = { x: x0, y, w: W, h: Math.round((H.FH - tall) / 2) + tall - y };
  if (v.tab === 'overview') { overview(H, c, { ...ctxArea, h: ctxArea.h - 20 }); keepLine(H, c, v, ctxArea.x, ctxArea.y + ctxArea.h - 16, ctxArea.w); }
  if (v.tab === 'battles') battles(H, c, v, ctxArea);
  if (v.tab === 'medals') medalsTab(H, c, ctxArea);
  if (v.tab === 'armoury') armoury(H, c, ctxArea);
  if (v.tab === 'challenges') challengesTab(H, c, ctxArea);
  if (v.tab === 'rivals') rivalsTab(H, c, ctxArea);
}
// The bottom line: this record lives in this browser only, so offer a file to keep it safe or move it (and, restoring, ask first)
const summary = (c: Career) => `${RANKS[rankOf(c.xp)]}, ${num(c.battles)} BATTLE${c.battles === 1 ? '' : 'S'}, ${Object.keys(c.medals).length} MEDAL${Object.keys(c.medals).length === 1 ? '' : 'S'}`;
function keepLine(H: Host, c: Career, v: View, x: number, y: number, w: number) {
  const k = v.keep, ctx = H.ctx, said = k?.step === 'said' && H.time - k.t < 6 ? k.text : '';
  const pair = k?.step === 'ask' ? [['rec:replace', 'REPLACE'], ['rec:cancel', 'CANCEL']] : [['rec:backup', 'BACK UP'], ['rec:restore', 'RESTORE']];
  let bx = x + w; for (const [id, label] of [...pair].reverse()) { const bw = textWidth(label) + 16; bx -= bw; button(H, id, label, bx, y, bw, 15, false, id === 'rec:replace'); bx -= 4; }
  const words = k?.step === 'ask' ? `REPLACE THIS RECORD (${summary(c)}) WITH THE BACKUP FROM ${ago(k.at)} (${summary(k.from)})?` : said || 'YOUR RECORD AND SAVES LIVE IN THIS BROWSER ONLY. BACK UP TO KEEP THEM SAFE OR MOVE DEVICES.';
  const lines = wrap(words, bx - x - 6).slice(0, 2);
  lines.forEach((l, i) => text(ctx, l, x, y + (lines.length === 1 ? 4 : i * 9), k?.step === 'ask' || said ? C.gold : C.muted, 1, C.ink));
}
function button(H: Host, id: string, label: string, x: number, y: number, w: number, h: number, on: boolean, glow = false) {
  if (TOUCH && h < 19) { y -= Math.floor((19 - h) / 2); h = 19; } // (a finger: a little taller, and it answers a thumb's width round it, see below)
  const ctx = H.ctx, hot = over(H, x, y, w, h), pad = TOUCH ? Math.max(0, Math.ceil((34 - h) / 2)) : 0;
  H.rect(id, x, y - pad, w, h + 2 * pad);
  ctx.fillStyle = C.ink; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = on ? C.red : hot ? '#3a3e48' : C.metal; ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = on ? '#e04a34' : C.metalL; ctx.fillRect(x + 1, y + 1, w - 2, 1);
  if (glow && !on && Math.floor(H.time * 2) % 2) { ctx.fillStyle = 'rgba(240,192,48,0.18)'; ctx.fillRect(x + 1, y + 1, w - 2, h - 2); }
  centre(ctx, label, x, y + Math.round((h - 7) / 2), w, on || hot ? C.gold : C.cream);
}

type Area = { x: number; y: number; w: number; h: number };
function overview(H: Host, c: Career, a: Area) {
  const ctx = H.ctx; let y = a.y;
  if (!c.battles && !c.history.length) {
    panel(ctx, a.x, y, a.w, 60); rivets(ctx, a.x, y, a.w, 60);
    centre(ctx, 'NO BATTLES ON RECORD YET', a.x, y + 14, a.w, C.gold, 2);
    centre(ctx, 'FINISH A BATTLE AND IT LANDS HERE: YOUR NUMBERS, YOUR BEST UNITS, AND MEDALS THAT UNLOCK NEW PAINT AND A NEW CONSOLE.', a.x, y + 38, a.w, C.cream);
    y += 68;
  }
  // the headline numbers
  const tiles: [string, string, string?][] = [['BATTLES', num(c.battles)], ['VICTORIES', num(c.wins), pct(c.wins, c.battles - c.wins)], ['IN COMMAND', hours(c.time)], ['ENEMIES DESTROYED', num(c.tot.kills ?? 0)], ['BUILDINGS RAZED', num(c.tot.razed ?? 0)], ['WIN STREAK', String(c.streak), `BEST ${c.bestStreak}`]];
  const gap = 5, tw = Math.floor((a.w - gap * (tiles.length - 1)) / tiles.length), th = 42;
  tiles.forEach(([k, val, sub], i) => {
    const x = a.x + i * (tw + gap); panel(ctx, x, y, tw, th);
    centre(ctx, k, x, y + 4, tw, C.muted); centre(ctx, val, x, y + 14, tw, C.gold, 2);
    if (sub) centre(ctx, sub, x, y + 31, tw, C.cream);
  });
  y += th + 6;
  // against each enemy and in each mode (left); the records (right)
  const lw = Math.round(a.w * 0.5) - 4, rx = a.x + lw + 8, rw = a.w - lw - 8;
  panel(ctx, a.x, y, lw, 136); panel(ctx, rx, y, rw, 136);
  head(ctx, 'AGAINST EACH ENEMY', a.x + 6, y + 5, lw - 12);
  const wl = (k: string, label: string, yy: number, col: string) => {
    const [w, l] = c.by[k] ?? [0, 0], bx = a.x + 70, bw = lw - 70 - 66;
    text(ctx, label, a.x + 8, yy, w + l ? C.cream : C.muted, 1, C.ink);
    ctx.fillStyle = C.ink; ctx.fillRect(bx, yy, bw, 7); ctx.fillStyle = '#24262c'; ctx.fillRect(bx + 1, yy + 1, bw - 2, 5);
    if (w + l) { const ww = Math.round(((bw - 2) * w) / (w + l)); ctx.fillStyle = col; ctx.fillRect(bx + 1, yy + 1, ww, 5); ctx.fillStyle = '#7a2a20'; ctx.fillRect(bx + 1 + ww, yy + 1, bw - 2 - ww, 5); }
    right(ctx, w + l ? `${w}-${l}  ${pct(w, l)}` : '-', a.x + lw - 8, yy, w + l ? C.gold : C.muted);
  };
  LEVELS.forEach((lv, i) => wl('level:' + lv, lv.toUpperCase(), y + 17 + i * 10, C.ok));
  head(ctx, 'IN EACH MODE', a.x + 6, y + 60, lw - 12);
  ['standard', 'blitz', 'autopilot', 'west', 'nightmare'].forEach((m, i) => wl('mode:' + m, H.modeName(m), y + 72 + i * 10, C.gold)); // (Sandbox isn't counted)
  head(ctx, 'RECORDS', rx + 6, y + 5, rw - 12);
  const recs: [string, string][] = [
    ['FASTEST VICTORY', c.rec.fastestWin ? clock(c.rec.fastestWin) : '-'], ['LONGEST BATTLE', c.rec.longest ? clock(c.rec.longest) : '-'],
    ['MOST DESTROYED IN A BATTLE', num(c.rec.mostKills ?? 0)], ['BIGGEST ARMY', num(c.rec.peakArmy ?? 0)], ['MOST OF THE MAP', `${c.rec.peakLand ?? 0}%`],
    ['MOST EARNED IN A BATTLE', '$' + num(c.rec.earned ?? 0)], ['BEST UNIT (KILLS IN A BATTLE)', num(c.rec.ace ?? 0)], ['NIGHTMARE: LONGEST SURVIVED', c.rec.nightmare ? clock(c.rec.nightmare) : '-'],
    ['SITES CAPTURED', num(c.tot.caps ?? 0)], ['MONEY EARNED IN ALL', '$' + num(c.tot.earned ?? 0)],
  ];
  recs.forEach(([k, val], i) => { const yy = y + 17 + i * 11; text(ctx, k, rx + 8, yy, C.cream, 1, C.ink); right(ctx, val, rx + rw - 8, yy, C.gold); if (i & 1) { ctx.fillStyle = 'rgba(255,255,255,0.03)'; ctx.fillRect(rx + 4, yy - 2, rw - 8, 11); } });
  y += 142;
  // recent form: the last battles, oldest first, a block each (a click opens its report)
  if (a.y + a.h - y >= 50 + 40 && c.history.length) {
    panel(ctx, a.x, y, a.w, 34);
    const recent = c.history.slice(0, 20).reverse(), w10 = c.history.slice(0, 10), won10 = w10.filter((b) => b.won).length;
    head(ctx, `RECENT FORM  LAST ${w10.length}: ${won10} WON, ${w10.length - won10} LOST`, a.x + 6, y + 5, a.w - 12);
    const bw = Math.min(34, Math.floor((a.w - 12) / 20));
    recent.forEach((b, j) => {
      const x = a.x + 6 + j * bw, yy = y + 15, hot = over(H, x, yy, bw - 2, 15), i = c.history.indexOf(b);
      H.rect('rec:form:' + i, x, yy - (TOUCH ? 8 : 0), bw - 2, 15 + (TOUCH ? 16 : 0)); // (a finger: a thumb's height round it)
      ctx.fillStyle = C.ink; ctx.fillRect(x, yy, bw - 2, 15); ctx.fillStyle = b.won ? (hot ? '#9ef0a8' : '#3e8a48') : hot ? '#ff7a60' : '#8a2a1c'; ctx.fillRect(x + 1, yy + 1, bw - 4, 13);
      centre(ctx, b.level[0].toUpperCase(), x, yy + 4, bw - 2, C.ink);
      if (hot) note(H, `${b.won ? 'VICTORY' : 'DEFEAT'}: ${H.modeName(b.rules)}, ${b.level.toUpperCase()}`, `${clock(b.time)} LONG, ${ago(b.at)}. ${num(b.kills)} DESTROYED, ${num(b.lost)} LOST. CLICK FOR ITS FULL REPORT.`, x + bw / 2, yy);
    });
    right(ctx, 'E N H B: THE ENEMY', a.x + a.w - 8, y + 20, C.muted);
    y += 40;
  }
  // your army: each kind's tally
  const left = a.y + a.h - y; if (left < 50) return;
  const rh = Math.min(left, 140), cw = Math.floor((a.w - 12) / ROSTER.length);
  panel(ctx, a.x, y, a.w, rh); head(ctx, 'YOUR ARMY', a.x + 6, y + 5, a.w - 12 - (cw > 40 ? textWidth('TRAINED  DESTROYED  LOST') + 6 : 0));
  const deadliest = ROSTER.reduce((b, k) => ((c.units[k]?.[1] ?? 0) > (c.units[b]?.[1] ?? 0) ? k : b), ROSTER[2]), favourite = ROSTER.reduce((b, k) => ((c.units[k]?.[0] ?? 0) > (c.units[b]?.[0] ?? 0) ? k : b), ROSTER[2]);
  ROSTER.forEach((k, i) => {
    const [made, kills, fell] = c.units[k] ?? [0, 0, 0], ch = rh - 19, x = a.x + 6 + i * cw, yy = y + 15, hot = over(H, x, yy, cw - 2, ch), ih = ch - 36;
    ctx.fillStyle = hot ? 'rgba(240,192,48,0.08)' : 'rgba(0,0,0,0.18)'; ctx.fillRect(x, yy, cw - 2, ch);
    if (made) H.icon(k, x, yy + 1, cw - 2, ih); else { ctx.globalAlpha = 0.25; H.icon(k, x, yy + 1, cw - 2, ih); ctx.globalAlpha = 1; }
    const kd = fell ? kills / fell : kills;
    if (made || kills) {
      centre(ctx, num(made), x, yy + ih + 1, cw - 2, C.cream); centre(ctx, num(kills), x, yy + ih + 10, cw - 2, C.ok); centre(ctx, num(fell), x, yy + ih + 19, cw - 2, C.bad);
      const bw = cw - 8, f = kills + fell ? kills / (kills + fell) : 0; ctx.fillStyle = C.ink; ctx.fillRect(x + 2, yy + ch - 6, bw + 2, 4); ctx.fillStyle = '#8a2a1c'; ctx.fillRect(x + 3, yy + ch - 5, bw, 2); ctx.fillStyle = C.ok; ctx.fillRect(x + 3, yy + ch - 5, Math.round(bw * f), 2); // destroyed against lost
    } else centre(ctx, '-', x, yy + ih + 10, cw - 2, C.muted);
    const tag = k === deadliest && kills ? 'DEADLIEST' : k === favourite && made ? 'FAVOURITE' : '';
    if (tag) { ctx.fillStyle = C.gold; ctx.fillRect(x, yy, cw - 2, 1); }
    if (hot) note(H, `${H.unitName(k).toUpperCase()}${tag ? ' (' + tag + ')' : ''}`, `TRAINED ${num(made)}. DESTROYED ${num(kills)} ENEMIES. LOST ${num(fell)}.${made ? ` ${kd.toFixed(1)} KILLS FOR EACH ONE LOST.` : ''}`, x + cw / 2, yy);
  });
  if (cw > 40) { text(ctx, 'TRAINED', a.x + a.w - 6 - textWidth('TRAINED  DESTROYED  LOST') , y + 5, C.cream); text(ctx, 'DESTROYED', a.x + a.w - 6 - textWidth('DESTROYED  LOST'), y + 5, C.ok); right(ctx, 'LOST', a.x + a.w - 6, y + 5, C.bad); }
}

// A small card above (or below) a point: what you're pointing at
function note(H: Host, title: string, body: string, px: number, py: number) {
  const ctx = H.ctx, w = Math.min(240, Math.max(textWidth(title) + 16, 160)), lines = wrap(body, w - 12), h = 18 + lines.length * 10;
  const x = Math.round(Math.max(4, Math.min(H.FW - w - 4, px - w / 2))), y = py - h - 4 > 4 ? py - h - 4 : py + 30;
  pending = () => { panel(ctx, x, y, w, h); text(ctx, title, x + 6, y + 5, C.gold, 1, C.ink); lines.forEach((l, i) => text(ctx, l, x + 6, y + 16 + i * 10, C.cream, 1, C.ink)); };
}
let pending: (() => void) | null = null; // the note is drawn last, over everything
export function drawNote() { pending?.(); pending = null; }

function battles(H: Host, c: Career, v: View, a: Area) {
  const ctx = H.ctx;
  if (!c.history.length) { panel(ctx, a.x, a.y, a.w, 40); centre(ctx, 'NO BATTLES YET: FINISH ONE AND ITS FULL REPORT LANDS HERE.', a.x, a.y + 16, a.w, C.cream); return; }
  const lw = Math.min(230, Math.round(a.w * 0.34)), rows = Math.max(1, Math.floor((a.h - 16) / 21));
  panel(ctx, a.x, a.y, lw, a.h); head(ctx, `LAST ${c.history.length} BATTLE${c.history.length > 1 ? 'S' : ''}`, a.x + 6, a.y + 5, lw - 12);
  const sel = Math.min(v.sel, c.history.length - 1), first = Math.max(0, Math.min(sel - Math.floor(rows / 2), c.history.length - rows));
  c.history.slice(first, first + rows).forEach((b, j) => {
    const i = first + j, y = a.y + 16 + j * 21, on = i === sel, hot = over(H, a.x + 3, y, lw - 6, 20);
    H.rect('rec:battle:' + i, a.x + 3, y, lw - 6, 20);
    ctx.fillStyle = on ? 'rgba(184,40,28,0.5)' : hot ? 'rgba(240,192,48,0.08)' : j & 1 ? 'rgba(255,255,255,0.02)' : 'transparent'; ctx.fillRect(a.x + 3, y, lw - 6, 20);
    if (on) { ctx.fillStyle = C.gold; ctx.fillRect(a.x + 3, y, 2, 20); }
    text(ctx, b.won ? 'WON' : 'LOST', a.x + 8, y + 3, b.won ? C.ok : C.bad, 1, C.ink);
    text(ctx, `${H.modeName(b.rules)} ${b.level.toUpperCase()}`, a.x + 34, y + 3, on ? C.gold : C.cream, 1, C.ink);
    right(ctx, clock(b.time), a.x + lw - 8, y + 3, C.cream);
    text(ctx, ago(b.at), a.x + 34, y + 12, C.muted, 1, C.ink);
    b.medals.slice(0, 5).forEach((id, k) => { const m = MEDAL[id]; if (m) { ctx.fillStyle = METAL[m.grade][0]; ctx.fillRect(a.x + lw - 10 - k * 5, y + 13, 3, 3); } });
  });
  report(H, c.history[sel], { x: a.x + lw + 6, y: a.y, w: a.w - lw - 6, h: a.h });
}
// One battle's full report: how it went, its chart, its numbers, its best unit and medals
export function report(H: Host, b: Battle, a: Area) {
  const ctx = H.ctx;
  panel(ctx, a.x, a.y, a.w, a.h); rivets(ctx, a.x, a.y, a.w, a.h);
  text(ctx, b.won ? 'VICTORY' : 'DEFEAT', a.x + 8, a.y + 6, b.won ? C.gold : C.bad, 2, C.ink);
  const sub = `${CHALLENGE[b.challenge ?? ''] ? CHALLENGE[b.challenge!].name : H.modeName(b.rules)}  ${b.level.toUpperCase()} ENEMY  ${b.players - 1} OPPONENT${b.players > 2 ? 'S' : ''}  ${clock(b.time)}`;
  right(ctx, sub, a.x + a.w - 8, a.y + 6, C.cream); right(ctx, b.xp ? `+${num(b.xp)} XP` : 'SANDBOX: NO XP', a.x + a.w - 8, a.y + 16, C.gold);
  const ch = Math.max(70, Math.min(260, a.h - 128));
  chart(ctx, b.chart, a.x + 6, a.y + 28, a.w - 12, ch);
  text(ctx, 'YOU', a.x + 10, a.y + 28 + ch + 3, '#7aa6e8', 1, C.ink); text(ctx, 'STRONGEST ENEMY', a.x + 34, a.y + 28 + ch + 3, C.bad, 1, C.ink);
  let y = a.y + 28 + ch + 14;
  const cells: [string, string][] = [['DESTROYED', num(b.kills)], ['LOST', num(b.lost)], ['TRAINED', num(b.built)], ['RAZED', num(b.razed)], ['CAPTURED', num(b.caps)], ['EARNED', '$' + num(b.earned)], ['BIGGEST ARMY', num(b.peakArmy)], ['MOST LAND', `${b.peakLand}%`]];
  const per = a.w > 380 ? 4 : 2, cw = Math.floor((a.w - 12) / per);
  cells.forEach(([k, v], i) => { const x = a.x + 6 + (i % per) * cw, yy = y + Math.floor(i / per) * 11; text(ctx, k, x + 2, yy, C.muted, 1, C.ink); right(ctx, v, x + cw - 6, yy, C.gold); });
  y += Math.ceil(cells.length / per) * 11 + 4;
  if (y + 30 > a.y + a.h) return;
  const half = Math.round((a.w - 12) / 2);
  head(ctx, 'BEST UNIT', a.x + 6, y, half - 8);
  if (b.mvp.type) { H.icon(b.mvp.type, a.x + 6, y + 9, 26, 20); text(ctx, H.unitName(b.mvp.type).toUpperCase(), a.x + 36, y + 11, C.cream, 1, C.ink); text(ctx, `${b.mvp.kills} KILLS  ${['', 'VETERAN', 'VETERAN', 'ELITE'][b.mvp.rank] ?? ''}`, a.x + 36, y + 21, C.gold, 1, C.ink); }
  else text(ctx, 'NONE THIS TIME', a.x + 8, y + 12, C.muted, 1, C.ink);
  head(ctx, 'MEDALS', a.x + 6 + half, y, half);
  if (!b.medals.length) text(ctx, 'NONE THIS TIME', a.x + 8 + half, y + 12, C.muted, 1, C.ink);
  b.medals.forEach((id, i) => { const m = MEDAL[id]; if (!m) return; const x = a.x + 6 + half + i * 20; if (x + 18 > a.x + a.w) return; medalIcon(ctx, m, x, y + 8, true, H.time); if (over(H, x, y + 8, 18, 26)) note(H, m.name, m.how, x + 9, y + 8); });
}

function medalsTab(H: Host, c: Career, a: Area) {
  const ctx = H.ctx, k = { st: H.blank, info: { rules: '', level: 'easy', side: '', players: 2, lesson: false }, c, end: null, real: 0 };
  // the medal case: a row for each group, its medals as large as the screen allows
  const most = Math.max(...GROUPS.map((g) => MEDALS.filter((m) => m.group === g).length)), lab = 96, detail = 64;
  const sc = a.w - lab - 12 >= most * (MEDAL_W * 2 + 6) && a.h - detail - 6 >= GROUPS.length * (MEDAL_H * 2 + 10) ? 2 : 1, step = MEDAL_W * sc + (sc === 2 ? 6 : 4), rowH = Math.min(MEDAL_H * sc + (sc === 2 ? 14 : 8), Math.floor((a.h - detail - 6) / GROUPS.length));
  let hotM: Medal | null = null, y = a.y;
  GROUPS.forEach((g) => {
    const list = MEDALS.filter((m) => m.group === g), got = list.filter((m) => c.medals[m.id]).length;
    panel(ctx, a.x, y, a.w, rowH - 3);
    const [r0, r1] = RIBBON[g]; ctx.fillStyle = r0; ctx.fillRect(a.x + 1, y + 1, 3, rowH - 5); ctx.fillStyle = r1; ctx.fillRect(a.x + 2, y + 1, 1, rowH - 5);
    text(ctx, g, a.x + 10, y + Math.round(rowH / 2) - 9, C.gold, 1, C.ink); text(ctx, `${got} / ${list.length}`, a.x + 10, y + Math.round(rowH / 2) + 1, got === list.length ? C.ok : C.muted, 1, C.ink);
    list.forEach((m, i) => {
      const mx = a.x + lab + i * step, my = y + Math.round((rowH - 3 - MEDAL_H * sc) / 2), earned = !!c.medals[m.id], [have, need] = m.test(k), hot = over(H, mx, my, MEDAL_W * sc, MEDAL_H * sc);
      if (hot) { hotM = m; ctx.fillStyle = 'rgba(240,192,48,0.12)'; ctx.fillRect(mx - 2, my - 1, MEDAL_W * sc + 4, MEDAL_H * sc + 2); }
      ctx.save(); ctx.translate(mx, my); ctx.scale(sc, sc); medalIcon(ctx, m, 0, 0, earned, H.time + i * 0.7, earned ? 0 : have / need); ctx.restore();
    });
    y += rowH;
  });
  // the one pointed at (or the newest), with how to earn it, how close you are and what it unlocks
  const newest = MEDALS.filter((m) => c.medals[m.id]).sort((p, q) => c.medals[q.id] - c.medals[p.id])[0];
  const m: Medal = hotM ?? newest ?? MEDALS[0], earned = !!c.medals[m.id], h = Math.min(detail, a.y + a.h - y);
  if (h < 40) return;
  panel(ctx, a.x, y, a.w, h); rivets(ctx, a.x, y, a.w, h);
  ctx.save(); ctx.translate(a.x + 8, y + 6); ctx.scale(2, 2); medalIcon(ctx, m, 0, 0, earned, H.time); ctx.restore();
  text(ctx, m.name, a.x + 52, y + 8, earned ? C.gold : C.cream, 2, C.ink);
  text(ctx, `${GRADE[m.grade]}  ${m.group}${hotM ? '' : earned ? '  (YOUR NEWEST)' : ''}`, a.x + 52 + textWidth(m.name, 2) + 8, y + 12, earned ? METAL[m.grade][2] : C.muted, 1, C.ink);
  text(ctx, m.how, a.x + 52, y + 26, C.cream, 1, C.ink);
  let status = '';
  if (earned) status = `EARNED ${new Date(c.medals[m.id]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase()}`;
  else { const [have, need] = m.test(k); status = need > 1 ? `${num(have)} / ${num(need)}` : 'NOT YET'; if (need > 1) { const bw = 120, bx = a.x + 52 + textWidth(status) + 8; ctx.fillStyle = C.ink; ctx.fillRect(bx, y + 37, bw, 5); ctx.fillStyle = C.goldD; ctx.fillRect(bx + 1, y + 38, Math.round((bw - 2) * (have / need)), 3); } }
  text(ctx, status, a.x + 52, y + 36, earned ? C.ok : C.gold, 1, C.ink);
  const rw = rewardsOf(m.id);
  text(ctx, `+${[0, 100, 300, 750][m.grade]} XP${rw.length ? `   UNLOCKS: ${rw.map((r) => r.name + (PAINTS.includes(r as never) ? ' ARMY PAINT' : ' CONSOLE')).join(', ')}` : ''}`, a.x + 52, y + 48, rw.length ? C.ok : C.muted, 1, C.ink);
}

function armoury(H: Host, c: Career, a: Area) {
  const ctx = H.ctx; let y = a.y;
  let tip: [string, string, number, number] | null = null;
  // paint
  const per = Math.ceil(PAINTS.length / 2), big = a.h >= 380, pw = Math.floor((a.w - (per - 1) * 5) / per), ph = big ? 104 : 72, pic = ph - 30; // (two rows: room to see each pattern)
  head(ctx, 'ARMY PAINT', a.x, y, a.w); y += 11;
  PAINTS.forEach((p, i) => {
    const x = a.x + (i % per) * (pw + 5), py = y + Math.floor(i / per) * (ph + 5), open = unlocked(p, c), on = c.paint === p.id, hot = over(H, x, py, pw, ph);
    if (open) H.rect('rec:paint:' + p.id, x, py, pw, ph);
    panel(ctx, x, py, pw, ph); inset(ctx, x + 3, py + 3, pw - 6, pic, '#3a4436');
    ctx.fillStyle = '#4a5440'; ctx.fillRect(x + 4, py + 4 + Math.round(pic * 0.45), pw - 8, pic - 2 - Math.round(pic * 0.45)); // (a strip of ground to stand on)
    const art = H.paintArt(p.id, big);
    if (art) { ctx.save(); ctx.beginPath(); ctx.rect(x + 4, py + 4, pw - 8, pic - 2); ctx.clip(); if (!open) ctx.globalAlpha = 0.18; ctx.drawImage(art, Math.round(x + pw / 2 - art.width / 2), Math.round(py + pic - 1 - art.height)); ctx.restore(); ctx.globalAlpha = 1; }
    ctx.fillStyle = '#' + p.team[0].toString(16).padStart(6, '0'); ctx.fillRect(x + 3, py + pic + 4, pw - 6, 3); ctx.fillStyle = '#' + p.team[2].toString(16).padStart(6, '0'); ctx.fillRect(x + 3, py + pic + 4, pw - 6, 1);
    centre(ctx, p.name, x, py + pic + 10, pw, open ? (on ? C.gold : C.cream) : C.muted);
    centre(ctx, on ? 'IN USE' : open ? (hot ? 'CLICK TO USE' : '') : 'LOCKED', x, py + pic + 20, pw, on ? C.ok : open ? C.gold : C.muted);
    if (!open) lock(ctx, x + pw / 2, py + pic / 2);
    if (on) { ctx.fillStyle = C.gold; for (const [qx, qy] of [[x, py], [x + pw - 3, py], [x, py + ph - 3], [x + pw - 3, py + ph - 3]]) ctx.fillRect(qx, qy, 3, 3); }
    if (hot) tip = [p.name + ' PAINT', `${p.note} ${open ? (on ? 'YOUR ARMY WEARS IT.' : 'CLICK TO PAINT YOUR ARMY.') : 'TO UNLOCK: ' + rewardHow(p)}`, x + pw / 2, py];
  });
  y += Math.ceil(PAINTS.length / per) * (ph + 5) + 3;
  // the console
  head(ctx, 'CONSOLE COLOUR', a.x, y, a.w); y += 11;
  const tper = Math.ceil(TRIMS.length / (a.w >= TRIMS.length * 90 ? 1 : 2)), tw = Math.floor((a.w - (tper - 1) * 5) / tper), th = 30; // (one row if they fit, else two)
  TRIMS.forEach((tr, i) => {
    const x = a.x + (i % tper) * (tw + 5), ty = y + Math.floor(i / tper) * (th + 4), open = unlocked(tr, c), on = c.trim === tr.id, hot = over(H, x, ty, tw, th);
    if (open) H.rect('rec:trim:' + tr.id, x, ty, tw, th);
    panel(ctx, x, ty, tw, th);
    ctx.fillStyle = open ? tr.c[1] : '#2a2c32'; ctx.fillRect(x + 4, ty + 4, tw - 8, 13); ctx.fillStyle = open ? tr.c[0] : '#34363c'; ctx.fillRect(x + 4, ty + 4, tw - 8, 11); ctx.fillStyle = open ? tr.c[2] : '#3a3d45'; ctx.fillRect(x + 4, ty + 4, tw - 8, 1);
    if (open) { ctx.fillStyle = C.gold; for (let k = x + 8; k < x + tw - 8; k += 12) ctx.fillRect(k, ty + 5, 2, 2); }
    centre(ctx, tr.name, x, ty + 21, tw, open ? (on ? C.gold : C.cream) : C.muted);
    if (!open) lock(ctx, x + tw / 2, ty + 8);
    if (on) { ctx.fillStyle = C.gold; for (const [qx, qy] of [[x, ty], [x + tw - 3, ty], [x, ty + th - 3], [x + tw - 3, ty + th - 3]]) ctx.fillRect(qx, qy, 3, 3); }
    if (hot) tip = [tr.name + ' CONSOLE', `${tr.note} ${open ? (on ? 'YOUR CONSOLE WEARS IT.' : 'CLICK TO USE IT: THE TRIM AND BUTTONS OF THE WHOLE GAME.') : 'TO UNLOCK: ' + rewardHow(tr)}`, x + tw / 2, ty];
  });
  y += Math.ceil(TRIMS.length / tper) * (th + 4) + 4;
  // the ranks: the ladder, and what each step brings
  if (y + 48 <= a.y + a.h) {
    head(ctx, 'THE RANKS', a.x, y, a.w); y += 11;
    const r = rankOf(c.xp), rw = Math.floor(a.w / RANKS.length);
    RANKS.forEach((name, i) => {
      const x = a.x + i * rw, reached = i <= r, hot = over(H, x, y, rw, 34), gifts = rewardsOf(undefined, i);
      ctx.fillStyle = i === r ? 'rgba(240,192,48,0.14)' : hot ? 'rgba(240,192,48,0.07)' : 'rgba(0,0,0,0.2)'; ctx.fillRect(x + 1, y, rw - 2, 34);
      if (!reached) ctx.globalAlpha = 0.3; insignia(ctx, i, Math.round(x + rw / 2 - 11), y + 3); ctx.globalAlpha = 1;
      if (gifts.length) { ctx.fillStyle = reached ? C.ok : C.goldD; ctx.fillRect(x + rw / 2 - 1, y + 25, 3, 3); }
      centre(ctx, SHORT_RANK[i], x, y + 26, rw, i === r ? C.gold : reached ? C.cream : C.muted);
      if (hot) tip = [name, `${num(rankXp(i))} XP.${gifts.length ? ' UNLOCKS: ' + gifts.map((g) => g.name).join(', ') + '.' : ''} ${i <= r ? 'REACHED.' : `${num(rankXp(i) - c.xp)} XP TO GO.`}`, x + rw / 2, y];
    });
    y += 38;
    if (y + 10 <= a.y + a.h) centre(ctx, 'XP: EVERY BATTLE (MORE FOR WINS AND HARDER ENEMIES), EVERY MEDAL (BRONZE 100, SILVER 300, GOLD 750).', a.x, y, a.w, C.muted);
  }
  if (tip) { const [ti, b, px, py] = tip; note(H, ti, b, px, py); }
}
const SHORT_RANK = ['RCT', 'PVT', 'CPL', 'SGT', 'SSG', 'SGM', 'LT', 'CPT', 'MAJ', 'LTC', 'COL', 'BRIG', 'MG', 'LTG', 'GEN', 'FM']; // (the ranks' usual short forms: pointing at one says it in full)
function lock(ctx: CanvasRenderingContext2D, x: number, y: number) {
  x = Math.round(x) - 4; y = Math.round(y) - 4;
  ctx.fillStyle = C.ink; ctx.fillRect(x - 1, y + 3, 11, 9); ctx.fillRect(x + 1, y - 2, 7, 6);
  ctx.fillStyle = '#8a8e96'; ctx.fillRect(x + 2, y - 1, 5, 1); ctx.fillRect(x + 2, y - 1, 1, 4); ctx.fillRect(x + 6, y - 1, 1, 4);
  ctx.fillStyle = '#c4c8d0'; ctx.fillRect(x, y + 4, 9, 7); ctx.fillStyle = '#767c88'; ctx.fillRect(x, y + 9, 9, 2); ctx.fillStyle = C.ink; ctx.fillRect(x + 4, y + 6, 1, 3);
}

// ---- weekly orders, challenges and rivals ----
export function orderMark(ctx: CanvasRenderingContext2D, x: number, y: number, done: boolean) { // a stamped order: a sheet with a tick when done
  ctx.fillStyle = C.ink; ctx.fillRect(x - 1, y - 1, 14, 18); ctx.fillStyle = done ? '#e8dcc0' : '#6a665a'; ctx.fillRect(x, y, 12, 16);
  ctx.fillStyle = done ? '#8a8270' : '#4a473f'; for (let j = 3; j < 14; j += 3) ctx.fillRect(x + 2, y + j, 8, 1);
  if (done) { ctx.fillStyle = '#2e7a3a'; for (const [dx, dy] of [[2, 9], [3, 10], [4, 11], [5, 10], [6, 9], [7, 8], [8, 7], [9, 6], [10, 5]]) ctx.fillRect(x + dx, y + dy, 2, 2); }
}
const pips = (ctx: CanvasRenderingContext2D, grade: number, x: number, y: number) => { for (let i = 1; i <= 3; i++) { const [c, d] = METAL[i]; ctx.fillStyle = C.ink; ctx.fillRect(x + (i - 1) * 11 - 1, y - 1, 10, 10); ctx.fillStyle = grade >= i ? c : '#2a2c32'; ctx.fillRect(x + (i - 1) * 11, y, 8, 8); ctx.fillStyle = grade >= i ? d : '#22242a'; ctx.fillRect(x + (i - 1) * 11, y + 6, 8, 2); } };
function needs(ch: Challenge) { // the grades, in words
  const g = ch.grades;
  if (ch.goal === 'survive') return `BRONZE: LAST ${clock(g[0])}. SILVER: ${clock(g[1])}. GOLD: ALL ${clock(g[2])}.`;
  return `${ch.goal === 'hold' ? 'HOLD IT 5 MINUTES' : 'WIN'}. BRONZE: WITHIN ${clock(g[0])}. SILVER: ${clock(g[1])}. GOLD: ${clock(g[2])}.`;
}
const unlockWords = (u: string) => (MEDAL[u] ? `EARN ${MEDAL[u].name}: ${MEDAL[u].how}` : `BEAT ${CHALLENGE[u]?.name ?? u} FIRST.`);
function challengesTab(H: Host, c: Career, a: Area) {
  const ctx = H.ctx; let y = a.y;
  // this week's orders
  const wk = weekOrders(), done = c.orders.week === weekNo() ? c.orders.done : [], left = Math.max(0, weekEnds() - Date.now()) / 1000;
  panel(ctx, a.x, y, a.w, 50); rivets(ctx, a.x, y, a.w, 50);
  const renew = `NEW ORDERS IN ${left > 86400 ? `${Math.floor(left / 86400)} DAY${left >= 172800 ? 'S' : ''} ` : ''}${Math.floor((left % 86400) / 3600)} HR`;
  head(ctx, `WEEKLY ORDERS  ${done.length}/3 DONE`, a.x + 6, y + 5, a.w - 20 - textWidth(renew)); right(ctx, renew, a.x + a.w - 8, y + 5, C.cream);
  const ow = Math.floor((a.w - 12) / 3);
  wk.forEach((o, i) => {
    const x = a.x + 6 + i * ow, ok = done.includes(o.id);
    orderMark(ctx, x + 2, y + 17, ok);
    wrap(o.text, ow - 26).slice(0, 2).forEach((l, j) => text(ctx, l, x + 20, y + 16 + j * 10, ok ? C.muted : C.cream, 1, C.ink));
    text(ctx, ok ? 'DONE' : `+${num(o.xp)} XP`, x + 20, y + 37, ok ? C.ok : C.gold, 1, C.ink);
  });
  y += 56;
  // the challenges
  const cols = 4, rows = Math.ceil(CHALLENGES.length / cols), gap = 5, cw = Math.floor((a.w - gap * (cols - 1)) / cols), ch0 = Math.floor((a.y + a.h - y - gap * (rows - 1)) / rows), chH = Math.min(150, ch0);
  let tip: [string, string, number, number] | null = null;
  CHALLENGES.forEach((ch, i) => {
    const x = a.x + (i % cols) * (cw + gap), yy = y + Math.floor(i / cols) * (chH + gap), open = challengeOpen(ch.id, c), best = c.chal[ch.id], hot = over(H, x, yy, cw, chH);
    panel(ctx, x, yy, cw, chH);
    if (best?.grade === 3) { ctx.fillStyle = C.gold; ctx.fillRect(x, yy, cw, 2); }
    text(ctx, ch.name, x + 6, yy + 5, open ? C.gold : C.muted, 1, C.ink);
    text(ctx, `${ch.level.toUpperCase()} ENEMY${ch.plan !== 'random' ? ', ' + ch.plan.toUpperCase() : ''}`, x + 6, yy + 15, C.muted, 1, C.ink);
    const lines = wrap(open ? ch.brief : unlockWords(ch.unlock), cw - 12), room = Math.max(1, Math.floor((chH - 58) / 9));
    lines.slice(0, room).forEach((l, j) => text(ctx, l, x + 6, yy + 27 + j * 9, open ? C.cream : '#8a8a7a', 1, C.ink));
    const by = yy + chH - 18;
    pips(ctx, best?.grade ?? 0, x + 7, by + 3);
    text(ctx, best ? (ch.goal === 'survive' ? `BEST ${clock(best.score)}` : `BEST ${clock(best.score)}`) : open ? 'NOT YET DONE' : '', x + 42, by + 4, best ? C.gold : C.muted, 1, C.ink);
    if (open) { const bw = 40; button(H, 'challenge:' + ch.id, 'START', x + cw - bw - 5, by, bw, 13, false); }
    else lock(ctx, x + cw - 14, by + 6);
    if (hot) tip = [ch.name, open ? `${ch.brief} ${needs(ch)}` : `LOCKED. TO OPEN IT: ${unlockWords(ch.unlock)}`, x + cw / 2, yy];
  });
  if (tip) { const [t, b, px, py] = tip; note(H, t, b, px, py); }
}
// A rival's picture: head and shoulders under a peaked cap, in the enemy's red, with their rank on the collar
const RIVAL_RANK = [7, 8, 10, 11, 12, 13, 14, 15];
function bust(ctx: CanvasRenderingContext2D, i: number, x0: number, y0: number, w0: number, h0: number, state: 'beaten' | 'next' | 'locked', t: number) {
  ctx.fillStyle = state === 'locked' ? '#1c1d22' : '#3a1a16'; ctx.fillRect(x0, y0, w0, h0);
  const z = Math.max(1, Math.min(3, Math.floor(Math.min(w0 / 36, h0 / 38)))); ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, w0, h0); ctx.clip(); ctx.translate(x0, y0); ctx.scale(z, z); // (as big as the frame allows, in whole pixels)
  const x = 0, y = 0, w = w0 / z, h = h0 / z;
  const cx = Math.round(x + w / 2), skin = state === 'locked' ? '#2a2c32' : ['#d8a880', '#c89870', '#b88860', '#e0b890', '#a87850', '#d0a078', '#c09068', '#e8c0a0'][i], coat = state === 'locked' ? '#24262c' : '#8a2e22', capC = state === 'locked' ? '#2a2c32' : ['#7a2a20', '#6a2a24', '#5a221c', '#7a3a2a', '#4a1c18', '#6a2420', '#30141a', '#1a0c0e'][i];
  const fy = y + h - 4; // shoulders, neck, head, cap
  ctx.fillStyle = C.ink; ctx.fillRect(cx - 17, fy - 13, 34, 14); ctx.fillStyle = coat; ctx.fillRect(cx - 16, fy - 12, 32, 12);
  ctx.fillStyle = skin; ctx.fillRect(cx - 3, fy - 16, 6, 4);
  ctx.fillStyle = C.ink; ctx.fillRect(cx - 7, fy - 29, 14, 15); ctx.fillStyle = skin; ctx.fillRect(cx - 6, fy - 28, 12, 13);
  if (state !== 'locked') { ctx.fillStyle = C.ink; ctx.fillRect(cx - 4, fy - 23, 2, 2); ctx.fillRect(cx + 2, fy - 23, 2, 2); ctx.fillRect(cx - 2, fy - 18, 4, 1); }
  ctx.fillStyle = C.ink; ctx.fillRect(cx - 10, fy - 33, 20, 7); ctx.fillStyle = capC; ctx.fillRect(cx - 9, fy - 32, 18, 4); ctx.fillStyle = '#1a1a1e'; ctx.fillRect(cx - 9, fy - 28, 18, 2);
  if (state !== 'locked') { ctx.fillStyle = C.gold; ctx.fillRect(cx - 1, fy - 31, 2, 2); }
  if (state !== 'locked') { // each their own face
    const f = (c: string, dx: number, dy: number, w: number, hh: number) => { ctx.fillStyle = c; ctx.fillRect(cx + dx, fy + dy, w, hh); };
    if (i === 1) f('#3a2a1e', -4, -20, 8, 2); // HALE: a moustache
    if (i === 2) { f(C.ink, -5, -24, 4, 3); f(C.ink, -6, -25, 12, 1); } // VASS: an eye patch
    if (i === 3) { f('#5a4a30', -8, -31, 16, 3); f('#9ad0e8', -6, -31, 4, 2); f('#9ad0e8', 2, -31, 4, 2); } // IBIS: flying goggles on the cap
    if (i === 4) { f('#4a3a2a', -6, -19, 12, 4); f('#4a3a2a', -6, -22, 2, 3); f('#4a3a2a', 4, -22, 2, 3); } // ODO: a full beard
    if (i === 5) { f('#e8e0c8', 1, -24, 4, 4); f(C.ink, 2, -23, 2, 2); f(C.ink, 5, -21, 1, 4); f(C.ink, 1, -18, 3, 1); } // KADE: a monocle and a sly smile
    if (i === 6) { f('#b8b8b0', -6, -26, 1, 6); f('#b8b8b0', 5, -26, 1, 6); f('#a04040', 2, -26, 1, 6); } // SABLE: grey at the sides, a scar
    if (i === 7) { f('#c8c8c0', -4, -20, 8, 2); f(C.gold, -9, -32, 18, 1); for (let k = 0; k < 4; k++) { f(['#c8281c', '#2c4c8a', '#f0c030', '#527c40'][k], -12 + k * 3, -9, 2, 4); f(C.gold, -12 + k * 3, -5, 2, 1); } } // CRANE: grey moustache, gold braid, a chest of medals
  }
  if (state === 'locked') { ctx.fillStyle = '#4a4e58'; text(ctx, '?', cx - 2, fy - 25, '#5a5e68'); }
  if (state === 'next' && Math.floor(t * 2) % 2) { ctx.fillStyle = 'rgba(240,192,48,0.15)'; ctx.fillRect(x, y, w, h); }
  ctx.restore();
  if (state === 'beaten') { ctx.fillStyle = 'rgba(20,40,24,0.35)'; ctx.fillRect(x0, y0, w0, h0); orderMark(ctx, x0 + w0 - 15, y0 + 3, true); } // (a tick in the corner: beaten)
}
function rivalsTab(H: Host, c: Career, a: Area) {
  const ctx = H.ctx, n = RIVALS.length, gap = 4, cw = Math.floor((a.w - gap * (n - 1)) / n), ph = Math.min(170, Math.max(80, Math.floor(a.h * 0.55)));
  const beaten = RIVALS.filter((r) => c.chal[r.id]).length, nextI = RIVALS.findIndex((r) => !c.chal[r.id]);
  head(ctx, `THE LADDER  ${beaten}/${n} BEATEN`, a.x, a.y, a.w);
  let hotI = -1; const y = a.y + 12;
  // the ladder line behind the cards
  ctx.fillStyle = C.goldD; ctx.fillRect(a.x + cw / 2, y + ph / 2, (cw + gap) * (n - 1), 2); ctx.fillStyle = C.gold; ctx.fillRect(a.x + cw / 2, y + ph / 2, (cw + gap) * Math.max(0, beaten - 0.5), 2);
  RIVALS.forEach((r, i) => {
    const x = a.x + i * (cw + gap), open = challengeOpen(r.id, c), won = !!c.chal[r.id], state = won ? 'beaten' : open ? 'next' : 'locked', hot = over(H, x, y, cw, ph);
    if (hot) hotI = i;
    panel(ctx, x, y, cw, ph);
    bust(ctx, i, x + 3, y + 3, cw - 6, ph - 34, state, H.time);
    if (state !== 'locked') insignia(ctx, RIVAL_RANK[i], Math.round(x + cw / 2 - 11), y + ph - 50);
    centre(ctx, state === 'locked' ? '???' : r.name.split(' ').pop()!, x, y + ph - 28, cw, won ? C.ok : open ? C.gold : C.muted);
    if (state === 'next') button(H, 'challenge:' + r.id, 'FIGHT', x + 4, y + ph - 16, cw - 8, 13, true);
    else centre(ctx, won ? 'BEATEN' : 'LOCKED', x, y + ph - 13, cw, won ? C.ok : C.muted);
    if (hot && i !== nextI && open) H.rect('challenge:' + r.id, x, y, cw, ph - 18); // (a rival beaten can be fought again)
  });
  // the dossier: the one pointed at, or the next to beat
  const i = hotI >= 0 ? hotI : nextI >= 0 ? nextI : n - 1, r = RIVALS[i], open = challengeOpen(r.id, c), won = !!c.chal[r.id], dy = y + ph + 8, dh = Math.min(a.y + a.h - dy, 96);
  if (dh < 40) return;
  panel(ctx, a.x, dy, a.w, dh); rivets(ctx, a.x, dy, a.w, dh);
  bust(ctx, i, a.x + 6, dy + 6, 52, dh - 12, won ? 'beaten' : open ? 'next' : 'locked', H.time);
  const tx = a.x + 66;
  if (!open) { text(ctx, 'UNKNOWN GENERAL', tx, dy + 8, C.muted, 2, C.ink); text(ctx, `BEAT ${CHALLENGE[r.unlock]?.name ?? 'YOUR FIRST BATTLE'} TO MEET THEM.`, tx, dy + 28, C.cream, 1, C.ink); return; }
  text(ctx, r.name, tx, dy + 6, won ? C.ok : C.gold, 2, C.ink); text(ctx, r.rival!.title, tx + textWidth(r.name, 2) + 10, dy + 10, C.cream, 1, C.ink);
  text(ctx, r.rival!.says, tx, dy + 24, C.cream, 1, C.ink);
  text(ctx, `${r.level.toUpperCase()} ENEMY${r.plan !== 'random' ? `, ${r.plan.toUpperCase()}` : ', PICKS ITS OWN PLAN'}${r.foeStart ? `, STARTS WITH ${r.foeStart}X YOUR MONEY` : ''}. ONE ON ONE.`, tx, dy + 36, C.muted, 1, C.ink);
  const pay = 300 * (i + 1), gift = rewardsOf(i === n - 1 ? 'warlord' : i === 3 ? 'rival4' : i === 0 ? 'rival1' : '__');
  text(ctx, won ? `BEATEN. FIGHT AGAIN ANY TIME.` : `BEAT THEM: +${num(pay)} XP${i === 0 ? ', THE FIRST RIVAL MEDAL' : i === 3 ? ', THE RISING STAR MEDAL' : i === n - 1 ? ', THE WARLORD MEDAL' : ''}${gift.length ? ' AND ' + gift.map((g) => g.name).join(', ') + ' CAMO' : ''}${i < n - 1 ? `, AND MEET ${RIVALS[i + 1].name}` : ''}.`, tx, dy + 50, won ? C.ok : C.gold, 1, C.ink);
  if (dh >= 80) { const bw = 120; button(H, 'challenge:' + r.id, won ? 'FIGHT AGAIN' : 'FIGHT', tx, dy + dh - 22, bw, 15, !won); }
}
