// The war room: the parts of the interface that answer "where is the war?" and "what needs me?" at a glance.
// - Fronts: one live card per fight your side is in, across the top of the battlefield. Each has a little scope of the
//   fight, where it is in words (AT THE DAM, YOUR BASE, NORTH-EAST), a tug-of-war bar of your strength against what you
//   can see of theirs, and how it's going. A click looks there; a right-click sends what you have selected.
// - Badges: down the right of the battlefield, the few things waiting on you (idle builders, a factory standing idle,
//   low power, buildings cut off), each fixed with one click.
// - Income: what you earn a second, measured from the battle's own tally.
// Only ever on the page: it reads the game and draws, and never changes how a battle plays (no dice, no rules).
import type { Game } from './game';
import * as dm from './dmath';
import { C, panel, inset } from './ui';
import { text, textWidth } from './font';
import { toScreen, CELL } from './terrain';
import { DEFENCE } from './combat';

type U = Game['units'][number];
type B = Game['blds'][number];
type Rect = { x: number; y: number; w: number; h: number };

const SPAN = 12 * CELL; // squares of this size are lumped into one fight when neighbours
const MATCH = 22 * CELL; // a fight this close to last look's is the same front
const LINGER = 5; // seconds an ended front stays up, saying how it went
export const CARD_W = 104, CARD_H = 26;

export interface Front {
  id: number; x: number; y: number; r: number; born: number; seenT: number;
  mine: number; theirs: number; myN: number; theirN: number; hit: boolean; // strength in money, counts, and whether you're taking fire
  share: number; past: number[]; // your share of the strength, and its last few readings (the trend)
  name: string; ended?: 'WON' | 'LOST' | 'QUIET'; dots: number[]; // dots: what the scope shows (see findFronts)
  rect?: Rect;
}

interface Badge extends Rect { id: string; label: string; colour: string; title: string; body: string }

// Short names for the sites a fight can be at (the long ones don't fit on a card)
const PLACE: Record<string, string> = {
  motorPool: 'MOTOR POOL', recruitOffice: 'RECRUITERS', bunker: 'BUNKER', fuelDepot: 'FUEL DEPOT', uplink: 'UPLINK', townHall: 'TOWN',
  powerPlant: 'POWER PLANT', dam: 'DAM', commTower: 'COMM TOWER', repairYard: 'REPAIR YARD', bridge: 'BRIDGE',
};
const COMPASS = ['EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST', 'NORTH', 'NORTH-EAST'];

export class Hud {
  fronts: Front[] = [];
  badges: Badge[] = [];
  nextId = 1; lastT = -1; cycle = 0;
  earned: [number, number][] = []; // [battle time, money earned so far], the last 20 seconds
  rate = 0; // money earned a second, lately
  constructor(private g: Game) {}

  // ---- looking at the battle (twice a second of battle time) ----
  update() {
    const g = this.g;
    if (g.time - this.lastT < 0.5 && g.time >= this.lastT) return;
    this.lastT = g.time;
    // income: from the battle's own tally of what land, towns, oil and scrap paid
    const st = g.stats, total = st.earned + (st.scrap ?? 0);
    this.earned.push([g.time, total]);
    while (this.earned.length > 2 && g.time - this.earned[0][0] > 20) this.earned.shift();
    const [t0, e0] = this.earned[0];
    this.rate = g.time - t0 > 8 ? Math.max(0, (total - e0) / (g.time - t0)) : 0; // (a few seconds in before it says: the opening lurches)
    this.findFronts();
  }

  worth(u: U) { return Math.max(20, this.g.costOf(u.type, u.team)) * Math.max(0, u.hp / u.def.hp); }
  engaged(u: U) {
    const g = this.g, t = g.time;
    return (!!u.target && g.alive(u.target) && g.hostile(u.team, u.target.team)) || t - u.hitAt < 4 || t - u.firedAt < 3;
  }

  findFronts() {
    const g = this.g, cells = new Map<number, { x: number; y: number; n: number; key: number }>();
    const key = (cx: number, cy: number) => (cx + 512) * 1024 + cy + 512;
    const add = (x: number, y: number) => {
      const cx = Math.floor(x / SPAN), cy = Math.floor(y / SPAN), k = key(cx, cy), c = cells.get(k);
      if (c) { c.x += x; c.y += y; c.n++; } else cells.set(k, { x, y, n: 1, key: k });
    };
    // where the fighting is: armed units in a fight that you can see (yours and your ally's always), and your buildings under fire
    const fighting: U[] = [];
    for (const u of g.units) if (u.team !== 2 && u.def.weapon && u.hp > 0 && !u.gone && g.spot(u) && this.engaged(u)) { fighting.push(u); add(u.x, u.y); }
    const shot: B[] = [];
    for (const b of g.blds) if (g.friendly(b.team) && b.max > 0 && b.dying < 0 && g.time - (b.hitAt ?? -99) < 5) { shot.push(b); add(...g.posOf(b)); }
    // lump neighbouring squares together, one fight each
    const groups: { x: number; y: number; n: number; cells: number[] }[] = [], done = new Set<number>();
    for (const c of cells.values()) {
      if (done.has(c.key)) continue;
      const grp = { x: 0, y: 0, n: 0, cells: [] as number[] }, todo = [c.key];
      done.add(c.key);
      while (todo.length) {
        const k = todo.pop()!, cc = cells.get(k)!; grp.x += cc.x; grp.y += cc.y; grp.n += cc.n; grp.cells.push(k);
        const cx = Math.floor(k / 1024) - 512, cy = (k % 1024) - 512;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const kk = key(cx + dx, cy + dy); if (!done.has(kk) && cells.has(kk)) { done.add(kk); todo.push(kk); } }
      }
      groups.push(grp);
    }
    const now: Front[] = [];
    for (const grp of groups) {
      const x = grp.x / grp.n, y = grp.y / grp.n, r = Math.max(9 * CELL, Math.sqrt(grp.cells.length) * SPAN * 0.7 + 4 * CELL);
      let mine = 0, theirs = 0, myN = 0, theirN = 0, friends = false;
      const dots: number[] = []; // for the card's scope: screen x, y, and 0 yours / 1 theirs / 2 your building / 3 theirs, then a spare
      for (const b of g.blds) { // the defences there count too (and every building shows on the scope)
        if (b.team === 2 || b.max <= 0 || b.dying >= 0 || (!g.friendly(b.team) && !b.seen)) continue;
        const [bx, by] = g.posOf(b); if (dm.hypot(bx - x, by - y) > r) continue;
        dots.push(...toScreen(bx, by), g.friendly(b.team) ? 2 : 3, 0);
        if (!DEFENCE[b.type] || b.rise < 1) continue;
        const v = g.costOf(b.type, b.team) * (b.hp / b.max);
        if (g.friendly(b.team)) { mine += v; myN++; } else { theirs += v; theirN++; }
      }
      for (const u of g.units) {
        if (u.team === 2 || !u.def.weapon || u.hp <= 0 || u.gone || u.mother || dm.hypot(u.x - x, u.y - y) > r || !g.spot(u)) continue;
        dots.push(...toScreen(u.x, u.y), g.friendly(u.team) ? 0 : 1, 0);
        if (g.friendly(u.team)) { mine += this.worth(u); myN++; if (this.engaged(u)) friends = true; } else { theirs += this.worth(u); theirN++; }
      }
      const hit = shot.some((b) => { const [bx, by] = g.posOf(b); return dm.hypot(bx - x, by - y) < r; }) || fighting.some((u) => g.friendly(u.team) && g.time - u.hitAt < 4 && dm.hypot(u.x - x, u.y - y) < r);
      if (!friends && !hit) continue; // not your war (two enemies fighting each other)
      if (myN + theirN < 2 && !hit) continue; // a lone shot
      now.push({ id: 0, x, y, r, born: g.time, seenT: g.time, mine, theirs, myN, theirN, hit, share: mine + theirs > 0 ? mine / (mine + theirs) : 1, past: [], name: '', dots });
    }
    // the same fight as last look's keeps its card (and place in the row); a new one gets a new card
    const old = this.fronts.filter((f) => !f.ended), used = new Set<Front>();
    for (const f of now) {
      let best: Front | null = null, bd = MATCH;
      for (const o of old) { if (used.has(o)) continue; const d = dm.hypot(o.x - f.x, o.y - f.y); if (d < bd) { bd = d; best = o; } }
      if (best) {
        used.add(best);
        f.id = best.id; f.born = best.born; f.past = [...best.past, best.share].slice(-16);
        f.x = best.x + (f.x - best.x) * 0.5; f.y = best.y + (f.y - best.y) * 0.5; // (eased, so the card's scope doesn't jump)
        f.share = best.share + (f.share - best.share) * 0.5;
      } else f.id = this.nextId++;
      f.name = this.placeName(f.x, f.y);
    }
    { // two fights in the same place-name: the newer one is numbered (WEST, WEST 2), so the cards can't be mixed up
      const seen = new Map<string, number>();
      for (const f of [...now].sort((a, b) => a.born - b.born || a.id - b.id)) { const n = (seen.get(f.name) ?? 0) + 1; seen.set(f.name, n); if (n > 1) f.name = `${f.name} ${n}`; }
    }
    // a front that's gone quiet stays up a few seconds, saying how it went
    const ended = this.fronts.filter((f) => (f.ended && g.time - f.seenT < LINGER) || (!f.ended && !used.has(f)));
    for (const f of ended) if (!f.ended) { // how it went: who is still standing there now
      let mine = 0, theirs = 0;
      for (const u of g.units) if (u.team !== 2 && u.def.weapon && u.hp > 0 && !u.gone && g.spot(u) && dm.hypot(u.x - f.x, u.y - f.y) < f.r) { if (g.friendly(u.team)) mine++; else theirs++; }
      f.ended = !theirs ? (mine ? 'WON' : 'QUIET') : !mine ? 'LOST' : 'QUIET'; f.seenT = g.time;
    }
    this.fronts = [...now, ...ended].sort((a, b) => a.born - b.born || a.id - b.id);
  }

  // A fight's place in words: one of your bases, theirs, the site it's at, or which way from your base it lies on screen
  placeName(x: number, y: number) {
    const g = this.g, near = (b: B, d: number) => { const [bx, by] = g.posOf(b); return dm.hypot(bx - x, by - y) < d * CELL; };
    if (g.blds.some((b) => b.type === 'fieldCommand' && b.dying < 0 && g.friendly(b.team) && near(b, 14))) return 'YOUR BASE';
    if (g.blds.some((b) => b.type === 'fieldCommand' && b.dying < 0 && !g.friendly(b.team) && b.team !== 2 && b.seen && near(b, 14))) return 'ENEMY BASE';
    let best = '', bd = 11 * CELL;
    for (const b of g.blds) { if (!PLACE[b.type] || b.dying >= 0) continue; const [bx, by] = g.posOf(b), d = dm.hypot(bx - x, by - y); if (d < bd) { bd = d; best = PLACE[b.type]; } }
    if (best) return best;
    const home = g.hq(0) ?? null, [hx, hy] = home ? g.posOf(home) : [g.terrain.bases[0][0] * CELL, g.terrain.bases[0][1] * CELL];
    const [ax, ay] = toScreen(hx, hy), [bx, by] = toScreen(x, y), a = dm.atan2(by - ay, bx - ax);
    if (dm.hypot(bx - ax, by - ay) < 18 * CELL) return 'NEAR HOME';
    return COMPASS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
  }

  // how a front is going, in a word and a colour
  verdict(f: Front): [string, string] {
    if (f.ended) return [f.ended, f.ended === 'WON' ? C.ok : f.ended === 'LOST' ? C.bad : C.muted];
    if (f.theirs <= 0) return f.hit ? ['UNDER FIRE', '#ff9050'] : ['CLEARING', C.ok];
    return f.share < 0.38 ? ['LOSING', C.bad] : f.share > 0.62 ? ['WINNING', C.ok] : ['EVEN', C.cream];
  }
  losing(f: Front) { return !f.ended && (f.share < 0.38 || (f.theirs <= 0 && f.hit)); }

  // ---- drawing ----
  // The fronts row, centred over the battlefield from `left`, at most as many cards as fit. Returns how tall it is.
  drawFronts(ctx: CanvasRenderingContext2D, left: number, right: number, y: number) {
    const g = this.g, room = Math.floor((right - left) / (CARD_W + 2));
    for (const f of this.fronts) f.rect = undefined;
    if (!this.fronts.length || room < 1) return 0;
    // more fronts than fit: the most urgent ones (losing first, then the biggest), still in the order they began
    let show = this.fronts;
    if (show.length > room) show = [...show].sort((a, b) => +this.losing(b) - +this.losing(a) || +!!a.ended - +!!b.ended || (b.mine + b.theirs) - (a.mine + a.theirs)).slice(0, room).sort((a, b) => a.born - b.born || a.id - b.id);
    const more = this.fronts.length - show.length, w = show.length * (CARD_W + 2) - 2, x0 = Math.max(left, Math.round((left + right - w) / 2));
    const blink = Math.floor(g.time * 3) % 2 === 0, [cvx, cvy] = this.viewCentre();
    show.forEach((f, i) => {
      const x = x0 + i * (CARD_W + 2);
      f.rect = { x, y, w: CARD_W, h: CARD_H };
      const lose = this.losing(f), a = f.ended ? Math.max(0.35, 1 - (g.time - f.seenT) / LINGER) : 1;
      ctx.globalAlpha = a;
      panel(ctx, x, y, CARD_W, CARD_H);
      if (lose) { ctx.fillStyle = blink ? C.bad : C.redD; ctx.fillRect(x, y, CARD_W, 1); ctx.fillRect(x, y + CARD_H - 1, CARD_W, 1); ctx.fillRect(x, y, 1, CARD_H); ctx.fillRect(x + CARD_W - 1, y, 1, CARD_H); }
      this.drawScope(ctx, f, x + 2, y + 2, 22);
      const [word, col] = this.verdict(f);
      const room = CARD_W - 30, num = / \d+$/.exec(f.name)?.[0] ?? '', bare = f.name.slice(0, f.name.length - num.length);
      const name = [f.name, bare.split('-')[0] + num, bare.split(' ')[0] + num].find((n) => textWidth(n) <= room) ?? bare.split(' ')[0]; // (too long: SOUTH-WEST 2 -> SOUTH 2, POWER PLANT 2 -> POWER 2)
      text(ctx, name, x + 27, y + 3, f.ended ? C.muted : C.cream, 1, C.ink);
      // the tug of war: your strength from the left, what you've seen of theirs from the right
      const bx = x + 27, bw = CARD_W - 31, mine = Math.round(bw * Math.max(0, Math.min(1, f.share)));
      ctx.fillStyle = C.ink; ctx.fillRect(bx - 1, y + 11, bw + 2, 5);
      ctx.fillStyle = '#6ab8ff'; ctx.fillRect(bx, y + 12, mine, 3);
      ctx.fillStyle = f.theirs > 0 ? '#ff5a40' : '#3a3e48'; ctx.fillRect(bx + mine, y + 12, bw - mine, 3);
      ctx.fillStyle = '#ffffff'; if (mine > 0 && mine < bw) ctx.fillRect(bx + mine, y + 11, 1, 5); // where the line is
      this.drawTrend(ctx, f, bx + bw - 4, y + 3);
      text(ctx, word, x + 27, y + 18, lose && !blink ? C.redD : col, 1, C.ink);
      if (!f.ended) { // the numbers, where they fit: yours in blue, theirs in red
        const a1 = String(f.myN), a2 = f.theirN || f.theirs > 0 ? String(f.theirN) : '?', nw = textWidth(a1) + 4 + textWidth(a2);
        if (textWidth(word) + 6 + nw <= CARD_W - 31) { const nx = x + CARD_W - 4 - nw; text(ctx, a1, nx, y + 18, '#9ad0ff', 1, C.ink); text(ctx, a2, nx + textWidth(a1) + 4, y + 18, '#ff8a70', 1, C.ink); }
      }
      if (dm.hypot(cvx - f.x, cvy - f.y) < f.r) { ctx.fillStyle = C.gold; ctx.fillRect(x + 3, y + CARD_H - 2, CARD_W - 6, 1); } // you're looking at it
      ctx.globalAlpha = 1;
    });
    if (more > 0) { const s = `+${more}`, x = x0 + w + 3; panel(ctx, x, y, textWidth(s) + 8, CARD_H); text(ctx, s, x + 4, y + 10, C.gold, 1, C.ink); }
    return CARD_H + 4;
  }

  // the fight from above: your side's units blue, the enemy's red, as they stand
  drawScope(ctx: CanvasRenderingContext2D, f: Front, x: number, y: number, s: number) {
    const g = this.g;
    inset(ctx, x, y, s, s, C.screen);
    const [cx, cy] = toScreen(f.x, f.y), sc = (s / 2 - 2) / (f.r * 1.05);
    ctx.fillStyle = 'rgba(126,224,138,0.18)'; ctx.fillRect(x + s / 2, y + 1, 1, s - 2); ctx.fillRect(x + 1, y + s / 2, s - 2, 1); // crosshairs
    if (f.ended) return;
    const big = f.myN + f.theirN < 40 ? 2 : 1; // a small fight's units as bigger dots, so they read
    for (let i = 0; i < f.dots.length; i += 4) { // (worked out twice a second in findFronts: a big war has thousands to look through)
      const [sx, sy, kind] = [f.dots[i], f.dots[i + 1], f.dots[i + 2]], px = Math.round(x + s / 2 + (sx - cx) * sc), py = Math.round(y + s / 2 + (sy - cy) * sc);
      if (kind >= 2) { ctx.fillStyle = kind === 2 ? '#3d6a90' : '#904030'; ctx.fillRect(px - 1, py - 1, 3, 3); continue; } // a building
      if (px <= x || py <= y || px >= x + s - big || py >= y + s - big) continue;
      ctx.fillStyle = kind === 0 ? '#9ad0ff' : '#ff6a50'; ctx.fillRect(px, py, big, big);
    }
    if (this.losing(f) && Math.floor(g.time * 3) % 2) { ctx.fillStyle = 'rgba(232,80,58,0.25)'; ctx.fillRect(x + 1, y + 1, s - 2, s - 2); }
  }

  // a small arrow: the fight turning your way (green, up) or theirs (red, down)
  drawTrend(ctx: CanvasRenderingContext2D, f: Front, x: number, y: number) {
    if (f.ended || f.past.length < 6) return;
    const d = f.share - f.past[0];
    if (Math.abs(d) < 0.06) return;
    ctx.fillStyle = d > 0 ? C.ok : C.bad;
    for (let i = 0; i < 3; i++) ctx.fillRect(x + 1 - i, d > 0 ? y + i : y + 4 - i, 1 + i * 2, 1);
    ctx.fillRect(x + 1, d > 0 ? y + 3 : y, 1, 2);
  }

  viewCentre(): [number, number] { const g = this.g, [W, H] = g.view; return g.groundAt(g.vx + W / 2, g.vy + H / 2); }

  // The badges: what's waiting on you, each with its fix one click away. Laid out right-aligned at `right`, from `y` down.
  drawBadges(ctx: CanvasRenderingContext2D, right: number, y: number) {
    const g = this.g, out: Omit<Badge, keyof Rect>[] = [];
    if (g.state === 'play') {
      const idleB = g.builders(0).filter((u) => !u.buildSite && !u.goal && !u.path.length).length;
      if (idleB) out.push({ id: 'idleBuilder', label: `${idleB} IDLE BUILDER${idleB > 1 ? 'S' : ''}`, colour: C.gold, title: 'IDLE BUILDERS (.)', body: 'BUILDERS WITH NOTHING TO DO. CLICK TO GO TO ONE (AGAIN FOR THE NEXT), THEN PICK SOMETHING TO BUILD.' });
      const idleF = this.idleFactories();
      if (idleF.length) { const n = g.blds.find((b) => b === idleF[0])!.name.toUpperCase(); out.push({ id: 'idleFactory', label: idleF.length > 1 ? `${idleF.length} FACTORIES IDLE` : `${n} IDLE`, colour: C.gold, title: 'NOTHING BEING MADE', body: `${idleF.length > 1 ? 'THESE FACTORIES ARE' : 'THIS FACTORY IS'} STANDING IDLE. CLICK TO PICK IT: ITS UNITS COME UP ON THE PANEL. (SMART SPENDING KEEPS THEM BUSY FOR YOU.)` }); }
      if (!g.nations(0) && g.power.used > g.power.made) out.push({ id: 'lowPower', label: 'LOW POWER', colour: C.bad, title: 'OUT OF POWER', body: `USING ${Math.round(g.power.used)} OF ${Math.round(g.power.made)}: EVERYTHING IS SLOWED. CLICK TO PLACE A GENERATOR.` });
      const cut = this.cutOff();
      if (cut.length) out.push({ id: 'cutOff', label: `${cut.length} CUT OFF`, colour: '#ff9050', title: 'CUT OFF', body: 'BUILDINGS TOO FAR FROM THE REST OF YOUR NETWORK WORK AT HALF RATE AND CLAIM NO LAND. BUILD BETWEEN THEM AND YOUR BASE TO LINK THEM. CLICK TO GO TO ONE.' });
    }
    const URGENT = ['lowPower', 'cutOff', 'idleFactory', 'idleBuilder']; out.sort((a, b) => URGENT.indexOf(a.id) - URGENT.indexOf(b.id)); // the worst first
    this.badges = [];
    for (const b of out) {
      const w = textWidth(b.label) + 16, x = right - w;
      this.badges.push({ ...b, x, y, w, h: 13 });
      panel(ctx, x, y, w, 13);
      ctx.fillStyle = C.ink; ctx.fillRect(x + 4, y + 4, 5, 5); ctx.fillStyle = b.colour; ctx.fillRect(x + 5, y + 5, 3, 3);
      if (b.colour === C.bad && Math.floor(g.time * 3) % 2) { ctx.fillStyle = C.bad; ctx.fillRect(x, y, w, 1); ctx.fillRect(x, y + 12, w, 1); }
      text(ctx, b.label, x + 12, y + 3, C.cream, 1, C.ink);
      y += 15;
    }
  }

  idleFactories(): B[] {
    const g = this.g;
    if (g.R.auto || g.general || g.spend !== 'hand') return [];
    const seen = new Set<string>(), out: B[] = [];
    for (const b of g.blds) {
      if (b.team !== 0 || b.rise < 1 || b.dying >= 0 || b.camp || b.type === 'fieldCommand' || b.type === 'scrapyard' || seen.has(b.type)) continue;
      const q = g.prod.queues[b.type]; if (!q || q.length) continue;
      seen.add(b.type); out.push(b);
    }
    return out;
  }
  cutOff(): B[] { const g = this.g; return g.blds.filter((b) => b.team === 0 && b.rise >= 1 && b.dying < 0 && b.max > 0 && b.type !== 'wall' && !g.territory.linked.has(b)); }

  // ---- the mouse ----
  hit(x: number, y: number) { return this.frontAt(x, y) ?? this.badgeAt(x, y); }
  frontAt(x: number, y: number) { return this.fronts.find((f) => f.rect && x >= f.rect.x && x < f.rect.x + f.rect.w && y >= f.rect.y && y < f.rect.y + f.rect.h) ?? null; }
  badgeAt(x: number, y: number) { return this.badges.find((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) ?? null; }

  // A click on a card or a badge (true: it was one of them)
  click(x: number, y: number, btn: number) {
    const g = this.g, f = this.frontAt(x, y);
    if (f) {
      if (btn === 2 && g.selected().length) { const [sx, sy] = toScreen(f.x, f.y); g.command(sx, sy, true); g.markers.push({ x: f.x, y: f.y, t: 0 }); g.bark = { who: 'Command', line: `Moving to the fight: ${f.name.toLowerCase()}.`, t: 2.5 }; }
      else g.centre(f.x, f.y);
      return true;
    }
    const b = this.badgeAt(x, y);
    if (!b || btn !== 0) return !!b;
    if (b.id === 'idleBuilder') g.order('idleBuilder');
    if (b.id === 'idleFactory') { const fs = this.idleFactories(), pick = fs[this.cycle++ % fs.length]; if (pick) { g.select([], false); g.selBld = pick; } }
    if (b.id === 'lowPower') { const d = g.builds(0).find((d) => d.key === 'generator'); if (d) g.buildClick(d, 0); }
    if (b.id === 'cutOff') { const cs = this.cutOff(), pick = cs[this.cycle++ % cs.length]; if (pick) g.centre(...g.posOf(pick)); }
    return true;
  }

  // What's under the mouse, explained (title, body), for the tooltip
  tip(x: number, y: number): [string, string] | null {
    const f = this.frontAt(x, y);
    if (f) {
      const money = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
      if (f.ended) return [`${f.name}: ${f.ended}`, f.ended === 'WON' ? 'THE ENEMY HERE IS BEATEN OR GONE.' : f.ended === 'LOST' ? 'THE ENEMY HOLDS IT: NONE OF YOUR TROOPS ARE LEFT HERE.' : 'THE FIGHTING HERE HAS STOPPED.'];
      return [`FIGHT: ${f.name}`, `YOURS: ${f.myN} UNITS (${money(f.mine)}). THEIRS YOU CAN SEE: ${f.theirN} (${money(f.theirs)}). THE BAR IS THE BALANCE: BLUE IS YOURS. CLICK TO LOOK. RIGHT-CLICK TO SEND WHAT YOU HAVE SELECTED.`];
    }
    const b = this.badgeAt(x, y);
    return b ? [b.title, b.body] : null;
  }
}
