// The battle's rules on their own thread. In the browser a Web Worker (rules.worker.ts) runs the real game with no
// pictures, exactly as the simulator does (tools/headless-core.js), so play there is the simulator's play. The page keeps a
// Game of its own only to draw and to listen: after each step the worker sends what the screen reads, and every player
// action that changes the battle goes to the worker as a message, applied between steps.
//
// What crosses, each step (WorkerSide.step, read by MainSide.apply):
// - units: their numbers in one typed array (every number and on/off of a Unit, found from a fresh one), who they point
//   at (targets, rides, building sites) as ids in another, and their lists and spots (routes, waypoints, riders) only
//   when they change. Units are known by id, buildings by a number of their own (bid).
// - buildings: each one's fields when any changed.
// - everything else the Game holds (money, divisions, the radio, banners...): each field when it changed, with
//   units and buildings in it as ids. A short list of fields is the page's own (the camera, what's selected, the menus,
//   the pictures) and never crosses; a few have their own way across (below).
// - what only the screen uses: new smoke, blasts, tracers, fires, flares and fallen soldiers (the page ages them itself),
//   new shells in flight, sounds, marks pressed into the ground and repaints, trees starting to fall, changed squares
//   of the map, the fog (when it was looked at again) and the borders (when they were worked out again).
// A player's action runs on the page at once too (so the screen answers the click: the cursor, the voice, the bark) and
// again in the worker, which decides; the next step's numbers overwrite whatever the page's copy made of it.
import type { Game } from './game';
import { writeSave } from './save';
import { routes } from './path';

type Any = any; // (this file moves the game's own objects about by field name: types would only restate game.ts)
type Unit = Any; type Bld = Any;
const GONE = Symbol('gone'); // a unit or building no longer in the battle: left out of lists, null in a field

// what game.ts lends this file (its classes and a fresh unit to read field names from)
export interface Internals { Unit: new (type: string, def: Any, team: number, x: number, y: number) => Unit; sample: () => Unit; classes: Record<string, new () => object> }

// ---- the Game's fields ----
// The page's own: the camera, input and selection, the menus and settings (both sides apply the same menu clicks), the
// pictures and anything only drawing keeps. Never sent.
// (radio: the general's question; its answers' actions stay here, and the page sends back which was picked)
const PAGE = new Set(('turrets canvas ctx hud hctx kH HW HH looks treeLooks stumpLook lifeLooks lifeWalk agents birds hoverBld FW FH k zoomStep vx vy goalX goalY ' +
  'state level mode size money plan hints side foe rules menuRects loadStep loadTotal mouse keys linePath lineCache planFrom placeWhy sellArm sellT placing selBld ' +
  'icons buildTab slots tabs aiming guardFrom fogMini landMini buttons volume brightness menuHot menuOver loadReport workerFirst loadFirst clouds dotLayer ' +
  'over overCtx surface iconBatch repaintVer chunkVer loadNote saving resuming savedAt saveReport owed since spread ticking tickMs stepMs shownAt shotsAt ' +
  'frame drawLag lightLayer lctx objLayer octx hillR hillH hillMax shadeMap shadeImg shadeRow shadeWant shadeShown shadeD flareGlow lightCache beam glow ' +
  'borderVer borderHash borderSeen borderTiles modeArts cardRow titlePage hudTips hoverOn hoverT hoverSlot chips mm pickCtx stages depthBlocks mountains mountainsLater fogMask ' +
  'lifeTick campfireSpots herds weeds carrion pianoT bakeLater lying scorches shakeAt split seed seedName picker previews players ground0 lessonSteps goals goalDone arrows view shadeWorker treeAt treeSort unitLooks service tch fling askedFull phone look hudRects follow followOn followT radioSeen kBase taps flash capLine capT hudx frontsH bannerAt replied alertSeen alertAt0 newsAlert').split(' ')); // (goals: the NEXT STEPS list, checked as it's drawn)
// The rules' own working tables (grids, route caches, the fog's bookkeeping): never needed on the page.
const RULES = new Set(('grid gridUsed bgridUsed gx gy gid gair grad gveh gridAt slot gridTeams teamsOk gridR eyes eyesStale bgrid pathBudget lit litOf fogT ' +
  'fogAt fogWide fogMark treeCells fallingRows claimed claimMark wellNear wellsOf asked nextAuto sampleAt mapArea danger').split(' ')); // (danger: where each side has been shot at lately, five whole-map tables the salvagers read; copied and compared every step for nothing)
// With a way of their own across (below)
const OWN = new Set('all culled units trees blds puffs blasts tracers fires flares bodies shells vis territory terrain ais ai time'.split(' '));
const STREAMS = ['puffs', 'blasts', 'tracers', 'fires', 'flares', 'bodies'] as const; // only ever drawn: the worker keeps none
const GROUND = ['type', 'elev', 'forest', 'occupied', 'scrap'] as const; // the map's tables play changes
// Units: who they point at (a unit, a building or nobody); numbers that may be missing; lists and spots, sent when they change
const REFS = ['mother', 'base', 'enter', 'strike', 'ride', 'buildSite', 'target', 'target2'];
const MAYBE = ['face', 'turret'];
const RARE = ['goal', 'path', 'queue', 'riders'];
const UNSENT = new Set(['def', 'type', 'id', 'selected', 'px', 'py', 'qx', 'qy', // made on the page, or the page's own
  'post', 'home', 'spot', 'mopUp', 'chaseTo', 'cant', 'wave', 'gather', 'pw']); // (and the rules' private plans: nothing drawn reads them)
// The drawing a step asks for: the worker passes the call on, and the page makes it
const DRAWN = ['scorch', 'quake', 'wreck', 'rubble', 'repaintSquares', 'handOver'];
const DRAWN_T = ['track', 'oilPool', 'scrapGone'];
const SOUNDS = ['shot', 'explosion', 'thud', 'fx', 'collapse', 'crunch', 'voice', 'click', 'blip', 'bloop', 'fanfare', 'alarm', 'setLevel'];
// The player's actions: the page sends each to the worker (local: it also runs on the page, for the screen's answer)
const RELOADS = new Set(['continue', 'loadsave', 'newmap', 'restart', 'quit']); // menu items that start the page afresh
const CALLS: [string, boolean][] = [['command', true], ['order', true], ['buildClick', true], ['callIn', true], ['guardWith', true], ['launch', true],
  ['orderBlock', true], ['orderWall', true], ['orderLine', true], ['setRally', true], ['pickDivision', true], ['menu', true], ['answer', false], ['saveGame', false]];

// Field layout of a Unit for the typed arrays: every number and on/off a fresh unit has, then the maybe-numbers
function unitLayout(sample: Unit) {
  const nums: string[] = [], bools = new Set<string>();
  for (const k of Object.keys(sample)) {
    if (UNSENT.has(k) || REFS.includes(k) || MAYBE.includes(k) || RARE.includes(k)) continue;
    const v = sample[k];
    if (typeof v === 'number') nums.push(k);
    else if (typeof v === 'boolean') { nums.push(k); bools.add(k); }
    else console.warn(`split: Unit.${k} (${typeof v}) has no way across: add it to a list in split.ts`);
  }
  return { nums, bools, K: nums.length + MAYBE.length, R: REFS.length };
}

// ---- values with units and buildings in them, as plain data ----
const isBld = (v: Any) => 'cx' in v && 'cy' in v && 'rise' in v && 'type' in v;
let dropped = false; // a function was left out (a field holding one is better left to the page)
function encoderFor(consts: Map<object, string>, classes: Record<string, new () => object>, isUnit: (v: Any) => boolean, bidOf: (b: Bld) => number) {
  const named = new Map(Object.entries(classes).map(([k, c]) => [c.prototype, k]));
  const enc = (v: Any, depth = 0): Any => {
    if (v === null || typeof v !== 'object') { if (typeof v !== 'function') return v; dropped = true; return undefined; }
    if (depth > 24) return undefined;
    const c = consts.get(v); if (c) return { '@c': c };
    if (isUnit(v)) return { '@u': v.id };
    if (ArrayBuffer.isView(v)) return (v as unknown as { slice(): unknown }).slice();
    if (Array.isArray(v)) { const out = new Array(v.length); for (let i = 0; i < v.length; i++) out[i] = enc(v[i], depth + 1) ?? null; return out; }
    if (v instanceof Map) { const out = new Map(); for (const [a, b] of v) out.set(enc(a, depth + 1), enc(b, depth + 1) ?? null); return out; }
    if (v instanceof Set) { const out = new Set(); for (const a of v) { const e = enc(a, depth + 1); if (e !== undefined) out.add(e); } return out; }
    if (isBld(v)) return { '@b': bidOf(v) };
    const proto = Object.getPrototypeOf(v), cls = proto === Object.prototype || proto === null ? '' : named.get(proto);
    if (cls === undefined) return undefined; // pictures, the computer players and the like never cross
    const out: Any = cls ? { '@k': cls } : {};
    for (const k of Object.keys(v)) { const e = enc(v[k], depth + 1); if (e !== undefined) out[k] = e; }
    return out;
  };
  return enc;
}
function decoderFor(byConst: Map<string, object>, classes: Record<string, new () => object>, unit: (id: number) => Unit | undefined, bld: (bid: number) => Bld | undefined) {
  const dec = (v: Any): Any => {
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (Array.isArray(v)) { const out: Any[] = []; for (const x of v) { const d = dec(x); if (d !== GONE) out.push(d); } return out; }
    if (v instanceof Map) { const out = new Map(); for (const [a, b] of v) { const k = dec(a), d = dec(b); if (k !== GONE) out.set(k, d === GONE ? null : d); } return out; }
    if (v instanceof Set) { const out = new Set(); for (const a of v) { const d = dec(a); if (d !== GONE) out.add(d); } return out; }
    if ('@u' in v) return unit(v['@u']) ?? GONE;
    if ('@b' in v) return bld(v['@b']) ?? GONE;
    if ('@c' in v) return byConst.get(v['@c']) ?? GONE;
    const out: Any = v['@k'] ? new classes[v['@k']]() : {};
    for (const k of Object.keys(v)) if (k[0] !== '@') { const d = dec(v[k]); out[k] = d === GONE ? null : d; }
    return out;
  };
  return dec;
}
// the same data? (what was sent last against what would be sent now)
function same(a: Any, b: Any): boolean {
  if (a === b || (a !== a && b !== b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (ArrayBuffer.isView(a)) { const x = a as unknown as ArrayLike<number>, y = b as unknown as ArrayLike<number>; if (!ArrayBuffer.isView(b) || x.length !== y.length) return false; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; }
  if (Array.isArray(a)) { if (!Array.isArray(b) || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false; return true; }
  if (a instanceof Map || a instanceof Set) {
    if (a.constructor !== b.constructor || a.size !== b.size) return false;
    const x = [...a], y = [...b]; for (let i = 0; i < x.length; i++) if (!same(x[i], y[i])) return false; return true;
  }
  const ka = Object.keys(a); if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!same(a[k], b[k])) return false;
  return true;
}
// a unit's list or spot changed? (a new one, or one grown or shrunk where it stands)
const sizeOf = (v: Any) => (v == null ? -1 : Array.isArray(v) ? v.length : v instanceof Map || v instanceof Set ? v.size : v.members ? v.members.length : 0);

// Code written out once for the unit layout: the hot loop over thousands of units reads and writes plain fields
function unitCode(L: ReturnType<typeof unitLayout>) {
  const put: string[] = [], get: string[] = [];
  L.nums.forEach((k, j) => { put.push(L.bools.has(k) ? `a[o+${j}]=u.${k}?1:0;` : `a[o+${j}]=u.${k};`); get.push(L.bools.has(k) ? `u.${k}=a[o+${j}]!==0;` : `u.${k}=a[o+${j}];`); });
  const f = L.nums.length; // face (a number or none), turret (yes, no, not known)
  put.push(`a[o+${f}]=u.face===null?NaN:u.face;a[o+${f + 1}]=u.turret===null?-1:u.turret?1:0;`);
  get.push(`{const v=a[o+${f}];u.face=v===v?v:null;const w=a[o+${f + 1}];u.turret=w<0?null:w>0;}`);
  REFS.forEach((k, j) => { put.push(`c[p+${j}]=ref(u.${k});`); get.push(`u.${k}=ref(c[p+${j}]);`); });
  const ix = L.nums.indexOf('x'), iy = L.nums.indexOf('y');
  return {
    write: new Function('us', 'a', 'c', 'ref', `for(let i=0,o=0,p=0;i<us.length;i++,o+=${L.K},p+=${L.R}){const u=us[i];${put.join('')}}`) as (us: Unit[], a: Float64Array, c: Int32Array, ref: (v: Any) => number) => void,
    // (and the two steps the screen slides between: where it stood when the last step finished, and now)
    read: new Function('us', 'a', 'c', 'ref', `for(let i=0,o=0,p=0;i<us.length;i++,o+=${L.K},p+=${L.R}){const u=us[i];const x=a[o+${ix}],y=a[o+${iy}];u.px=u.qx===u.qx?u.qx:x;u.py=u.qy===u.qy?u.qy:y;u.qx=x;u.qy=y;${get.join('')}}`) as (us: Unit[], a: Float64Array, c: Int32Array, ref: (v: number) => Any) => void,
  };
}

// ======================================================================= the worker's side
export class WorkerSide {
  applying = false; // a player's action is being applied: the page already showed and played what it does, so nothing of it is passed on
  private out = { ev: [] as Any[], ...Object.fromEntries(STREAMS.map((k) => [k, [] as Any[]])) } as Record<string, Any[]>;
  private bids = new WeakMap<Bld, number>(); private nextBid = 1;
  private L; private code; private enc;
  private sentG = new Map<string, Any>(); private sentB = new Map<number, Any>(); private sentU: Any[][] = []; private known = new Uint8Array(1024); // (both by unit id: a set and a weak map asked of every unit, every step, cost)
  private sentShells = new WeakSet<object>(); private fell = new WeakSet<object>(); private ground: (Uint8Array | Uint16Array)[] = [];
  private warned = new Set<string>(); private fogged = false; private landed = false; private full = true; private sentAis: Any = null;
  private byConst: Map<string, object>;
  constructor(private g: Game, private I: Internals, audio: Any) {
    const G = g as Any;
    this.L = unitLayout(I.sample()); this.code = unitCode(this.L);
    const { consts, byConst } = G.codec(new Map()); this.byConst = byConst;
    this.enc = encoderFor(consts, I.classes, (v) => v instanceof I.Unit, (b) => this.bid(b));
    // what's only drawn: kept by no one here, passed on
    for (const k of STREAMS) {
      const sink: Any = []; sink.push = (...xs: Any[]) => { if (!this.applying) this.out[k].push(...xs); return 0; };
      sink.unshift = () => 0; sink.shift = () => undefined; sink.filter = () => sink;
      Object.defineProperty(G, k, { get: () => sink, set: () => {}, configurable: true });
    }
    const pass = (o: Any, name: string, tag: string) => { o[name] = (...args: Any[]) => { if (!this.applying || tag === 'handOver') this.out.ev.push([tag, ...args.map((a) => this.enc(a))]); }; }; // (a selection handed over always reaches the page: its own copy of the action handed it to a building that isn't the real one)
    for (const k of DRAWN) pass(G, k, k);
    for (const k of DRAWN_T) pass(G.terrain, k, 't.' + k);
    for (const k of SOUNDS) pass(audio, k, 'a.' + k);
    // the fog and the borders, when the rules work them out again
    const fog = G.updateFog, land = G.updateLand;
    G.updateFog = (...a: Any[]) => { fog.apply(G, a); this.fogged = true; };
    G.updateLand = (...a: Any[]) => { land.apply(G, a); this.landed = true; };
    this.ground = GROUND.map((k) => G.terrain[k].slice());
  }
  calls = 0; // the player's actions applied so far (the page knows which of its own it has seen the answer to)
  forget() { for (const k of Object.keys(this.out)) this.out[k] = []; }
  bid(b: Bld) { let n = this.bids.get(b); if (!n) this.bids.set(b, (n = this.nextBid++)); return n; }
  byBid(): Bld[] { const out: Bld[] = []; for (const b of (this.g as Any).blds) out[this.bid(b)] = b; return out; }
  // A player's action from the page: what the page had selected and where it was looking, then the call
  call(name: string, args: Any[], ctx: Any) {
    this.calls++;
    if (name === 'menu' && (RELOADS.has(args[0]) || /^(rec|map:)/.test(String(args[0])))) return; // (the page reloads, or it's the service record or the map picker, the page's own: nothing for the rules to do)
    this.context(ctx);
    this.applying = true;
    try { return (this.g as Any)[name](...this.decoder()(args)); }
    finally { this.applying = false; this.full = true; } // (and everything goes across next time: the page's copy may have run ahead of what happened here)
  }
  // (sel and ui come when they changed: the tutorial's checks, run by the rules, read what's selected and what's being placed)
  context(ctx: Any) {
    const G = this.g as Any;
    for (const k of ['vx', 'vy', 'goalX', 'goalY', 'FW', 'FH']) G[k] = ctx[k];
    if (G.state !== 'won' && G.state !== 'lost') G.state = ctx.state;
    if (ctx.sel) { const sel = new Set(ctx.sel as number[]); for (const u of G.units) u.selected = sel.has(u.id); }
    if (ctx.ui) { const d = this.decoder()(ctx.ui); for (const k of Object.keys(d)) G[k] = d[k]; }
  }
  private decoder() { const G = this.g as Any, units = new Map<number, Unit>(G.units.map((u: Unit) => [u.id, u])), blds = this.byBid(); return decoderFor(this.byConst, this.I.classes, (id) => units.get(id), (b) => blds[b]); }

  // Everything the page needs after a step (see the top of the file). Typed arrays go across without a copy.
  step(dt: number) {
    const G = this.g as Any, enc = this.enc, full = this.full; this.full = false;
    const pp: Record<string, number> = {}; let pt = performance.now(); const lap = (k: string) => { const n = performance.now(); pp[k] = n - pt; pt = n; };
    const us: Unit[] = G.units, n = us.length, { K, R } = this.L;
    const ids = new Int32Array(n), a = new Float64Array(n * K), c = new Int32Array(n * R), born: Any[] = [], rare: Any[] = [];
    const ref = (v: Any) => (!v ? 0 : 'def' in v ? v.id : -this.bid(v));
    this.code.write(us, a, c, ref);
    for (let i = 0; i < n; i++) {
      const u = us[i]; ids[i] = u.id;
      if (u.id >= this.known.length) { const k = new Uint8Array(Math.max(u.id + 1, this.known.length * 2)); k.set(this.known); this.known = k; }
      if (!this.known[u.id]) { this.known[u.id] = 1; born.push(u.id, u.type, u.team); }
      let memo = this.sentU[u.id]; if (!memo) this.sentU[u.id] = memo = new Array(RARE.length * 2).fill(GONE);
      for (let j = 0; j < RARE.length; j++) { const v = u[RARE[j]], s = sizeOf(v); if (memo[j * 2] !== v || memo[j * 2 + 1] !== s || full) { memo[j * 2] = v; memo[j * 2 + 1] = s; rare.push(u.id, j, enc(v) ?? null); } }
    }
    lap('units');
    // buildings: their order, and the fields of any that changed
    const bs: Bld[] = G.blds, order = new Int32Array(bs.length), bodies: Any[] = [], live = new Set<number>();
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i], k = (order[i] = this.bid(b)); live.add(k);
      const body: Any = {}; for (const f of Object.keys(b)) { const e = enc(b[f]); if (e !== undefined) body[f] = e; }
      if (!full && same(this.sentB.get(k), body)) continue;
      this.sentB.set(k, body); bodies.push(k, body);
    }
    for (const k of this.sentB.keys()) if (!live.has(k)) this.sentB.delete(k);
    lap('blds');
    // the Game's other fields, each when it changed
    const gs: Any[] = [];
    const field = (k: string, v: Any) => { dropped = false; const e = enc(v) ?? null; if (dropped && k !== 'radio' && !this.warned.has(k)) { this.warned.add(k); console.warn(`split: Game.${k} holds functions, which stay behind`); } if (!full && same(this.sentG.get(k), e)) return; this.sentG.set(k, e); gs.push(k, e); };
    for (const k of Object.keys(G)) if (!PAGE.has(k) && !RULES.has(k) && !OWN.has(k) && typeof G[k] !== 'function') field(k, G[k]); // (functions: the worker's own stand-ins for drawing, above)
    field('terrain.oil', G.terrain.oil);
    const ais = G.ais.map((x: Any) => ({ me: x.me, role: x.role, stance: x.stance, plan: x.plan, planName: x.planName, planHow: x.planHow }));
    const aisNew = full || !same(this.sentAis, ais) ? (this.sentAis = ais) : null;
    lap('fields');
    // new shells in flight; trees starting to fall; changed squares
    const shells: Any[] = []; for (const s of G.shells) if (!this.sentShells.has(s)) { this.sentShells.add(s); shells.push(enc(s)); }
    const falls: number[] = []; for (const r of G.fallingRows) for (const tr of G.trees[r] ?? []) if (tr.fall >= 0 && !this.fell.has(tr)) { this.fell.add(tr); falls.push(tr.i, tr.dir); }
    const ground: Any[] = [], tables = GROUND.map((k) => G.terrain[k]), was = this.ground;
    tables.forEach((t: Uint8Array | Uint16Array, j: number) => { // (compared four bytes at a time: almost every step nothing changed)
      const w = was[j], a = new Uint32Array(t.buffer, t.byteOffset, t.byteLength >> 2), b = new Uint32Array(w.buffer, w.byteOffset, w.byteLength >> 2), per = 4 / t.BYTES_PER_ELEMENT, idx: number[] = [];
      for (let q = 0; q < a.length; q++) if (a[q] !== b[q]) { b[q] = a[q]; for (let i = q * per; i < (q + 1) * per; i++) idx.push(i); }
      for (let i = a.length * per; i < t.length; i++) if (t[i] !== w[i]) { w[i] = t[i]; idx.push(i); }
      if (idx.length) ground.push(j, Int32Array.from(idx), Int32Array.from(idx, (i) => t[i]));
    });
    lap('ground');
    const vis = this.fogged || full ? G.vis.slice() : null; this.fogged = false;
    const T = G.territory, land = this.landed || full ? { owner: T.owner.slice(), area: new Map(T.area), linked: [...T.linked].map((b: Bld) => this.bid(b)), hearts: new Map(T.hearts) } : null; this.landed = false;
    const streams = Object.fromEntries(STREAMS.map((k) => [k, this.out[k]])); for (const k of STREAMS) this.out[k] = [];
    streams.bodies = streams.bodies.map((b: Any) => ({ x: b.x, y: b.y, t: b.t, k: b.k, h: b.h }));
    const ev = this.out.ev; this.out.ev = [];
    lap('rest');
    const msg = { op: 'step', calls: this.calls, pp, dt, time: G.time, state: G.state, ids, a, c, born, rare, order, bodies, gs, ais: aisNew, shells, falls, ground, vis, land, streams, ev };
    const moved = [ids.buffer, a.buffer, c.buffer, order.buffer, ...(vis ? [vis.buffer] : []), ...(land ? [land.owner.buffer] : []), ...ground.filter((x) => ArrayBuffer.isView(x)).map((x: Int32Array) => x.buffer)];
    return { msg, moved };
  }
}

// ======================================================================= the page's side
export class MainSide {
  worker: Worker; ready = false; busy = 0; calls = 0; depth = 0; failed = '';
  private byId: (Unit | undefined)[] = []; private ghosts = new Map<number, WeakRef<Unit>>(); // ghosts: units off the field (gone into a building, dead) that something may still point at
  private unit(id: number) { return this.byId[id] ?? this.ghosts.get(id)?.deref(); } private byBid: (Bld | undefined)[] = []; private bidOf = new WeakMap<Bld, number>();
  private L; private code; private dec; private enc; private treeAt: Map<number, Any> | null = null; private gridAt = -1; private steps = 0;
  prof: Record<string, number> = {}; // where reading a step goes lately (ms, smoothed)
  lastMs = 0; // how long the page took over the last step it was sent (the reading of it)
  constructor(private g: Game, private I: Internals, private audio: Any) {
    const G = g as Any;
    routes.planned = false; // (the worker plans every route: see path.ts)
    this.L = unitLayout(I.sample()); this.code = unitCode(this.L);
    const { consts, byConst } = G.codec(new Map());
    this.enc = encoderFor(consts, I.classes, (v) => v instanceof I.Unit, (b) => this.bidOf.get(b) ?? -1);
    this.dec = decoderFor(byConst, I.classes, (id) => this.unit(id), (b) => this.byBid[b]);
    this.worker = new Worker(new URL('./rules.worker.ts', import.meta.url), { type: 'module', name: 'rules' });
    this.worker.onmessage = (e) => this.receive(e.data);
    this.worker.onerror = (e) => { this.failed = e.message || 'worker failed'; console.error('rules worker:', e.message ?? e); };
    // the player's actions go across (and, for the screen, run here too)
    for (const [name, local] of CALLS) {
      const own = G[name];
      G[name] = (...args: Any[]) => {
        if (this.depth > 0) return local ? own.apply(G, args) : undefined; // (part of an action already on its way)
        this.send({ op: 'call', name, args: this.enc(args), ctx: this.context(true) }); this.calls++;
        if (!local) return undefined;
        this.depth++;
        const keep = GROUND.map((k) => G.terrain[k].slice()); // (the map stays as the worker last said: it decides)
        try { if (this.gridAt !== this.steps && G.units.length) { G.buildGrid(); this.gridAt = this.steps; } return own.apply(G, args); }
        catch (err) { console.warn(`split: ${name} on the page:`, err); return undefined; }
        finally { this.depth--; GROUND.forEach((k, j) => G.terrain[k].set(keep[j])); }
      };
    }
  }
  send(m: Any, moved: Transferable[] = []) { this.worker.postMessage(m, moved); }
  // what the page has selected, where it looks and what it's in the middle of (aiming, placing): what an action reads
  private sentSel: number[] = []; private sentUi = '';
  context(always: boolean) {
    const G = this.g as Any, ctx: Any = { vx: G.vx, vy: G.vy, goalX: G.goalX, goalY: G.goalY, FW: G.FW, FH: G.FH, state: G.state };
    const sel: number[] = []; for (const u of G.units) if (u.selected) sel.push(u.id);
    if (always || sel.length !== this.sentSel.length || sel.some((id, i) => id !== this.sentSel[i])) ctx.sel = this.sentSel = sel;
    const ui = this.enc({ selBld: G.selBld, placing: G.placing, aiming: G.aiming, guardFrom: G.guardFrom, planFrom: G.planFrom, linePath: G.linePath, buildTab: G.buildTab, hoverBld: G.hoverBld, mouse: { ...G.mouse }, keys: [...G.keys], goalDone: G.goalDone });
    const said = JSON.stringify(ui); if (always || said !== this.sentUi) { ctx.ui = ui; this.sentUi = said; if (ui.keys) ui.keys = new Set(ui.keys); }
    return ctx;
  }
  boot(saved: Any) {
    const store: [string, string][] = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; store.push([k, localStorage.getItem(k)!]); } } catch {}
    store.push(['conquer-rules', (this.g as Any).rules], ['conquer-hints', (this.g as Any).hints ? 'on' : 'off']); // (what the page plays by, which a touch screen decides for itself: only AUTOPILOT, no hints, whatever was kept)
    this.send({ op: 'init', seed: (this.g as Any).seed, store, saved, screen: [innerWidth, innerHeight, devicePixelRatio] });
  }
  // Each frame: ask for the next step when one is due and the worker is free (one at a time: an action sent meanwhile
  // lands between steps, in the order it was made)
  pump(dt: number) {
    const G = this.g as Any, STEP = 1 / 20;
    G.owed = Math.min(G.owed + dt, STEP * 2); G.since = Math.min(G.since + dt, STEP * 2); // (as the page's own loop: past two steps behind, the game slows instead)
    this.decor();
    this.next();
  }
  next() {
    const G = this.g as Any, STEP = 1 / 20;
    if (!this.ready || this.busy || G.state !== 'play' || G.owed < STEP) return;
    G.owed -= STEP; this.busy++;
    this.send({ op: 'step', ctx: this.context(false) });
  }
  // a dev tool's setup run on the worker's game (see tools/horde-bench.js): resolves when it's done
  tool(url: string, fn: string, args: Any[]) { return new Promise<Any>((done) => { this.toolDone = done; this.send({ op: 'tool', url: new URL(url, location.href).href, fn, args }); }); }
  private toolDone: ((v: Any) => void) | null = null;

  private receive(m: Any) {
    const G = this.g as Any;
    if (m.op === 'ready') { this.ready = true; return; }
    if (m.op === 'error') { console.error('rules worker:', m.message); return; }
    if (m.op === 'store') { G.store(m.k, m.v); return; }
    if (m.op === 'tool') { this.toolDone?.(m.result); this.toolDone = null; return; }
    if (m.op === 'saved') { void this.write(m); return; }
    if (m.op !== 'step') return;
    this.busy = Math.max(0, this.busy - 1);
    if (m.failed) { this.next(); return; }
    const t0 = performance.now();
    try { this.apply(m); } catch (err) { console.error('split: reading a step:', err); }
    this.lastMs = performance.now() - t0;
    if (m.ms) { this.prof.step = (this.prof.step ?? m.ms[0]) * 0.9 + m.ms[0] * 0.1; this.prof.pack = (this.prof.pack ?? m.ms[1]) * 0.9 + m.ms[1] * 0.1; this.prof.read = (this.prof.read ?? this.lastMs) * 0.9 + this.lastMs * 0.1; }
    if (m.pp) for (const k in m.pp) this.prof['w.' + k] = (this.prof['w.' + k] ?? m.pp[k]) * 0.9 + m.pp[k] * 0.1; // (smoothed: the worker's step and packing, the page's reading)
    G.since = Math.max(0, G.since - 1 / 20); G.shownAt = G.time; G.shotsAt = G.time;
    this.next();
  }
  private async write(m: Any) {
    const G = this.g as Any;
    try { const t0 = performance.now(), bytes = await writeSave(m.slot, { ...m.meta, name: G.seedName }, m.json); G.saveReport = { totalMs: Math.round(performance.now() - t0), jsonKB: Math.round(m.json.length / 1024), savedKB: Math.round(bytes / 1024) }; if (m.slot === 'save') G.savedAt = G.time; }
    catch (err) { console.error(err); if (m.slot === 'save') G.bark = { who: 'Quartermaster', line: 'Could not save the game.', t: 3 }; }
    G.saving = false;
  }

  // One step's news, read into the page's Game (in this order: what points at what has to exist first)
  apply(m: Any) {
    const G = this.g as Any, dec = this.dec, I = this.I, t = G.terrain, P = this.prof; let pt = performance.now(); const lap = (k: string) => { const n = performance.now(); P[k] = (P[k] ?? 0) * 0.9 + (n - pt) * 0.1; pt = n; };
    this.steps++;
    // buildings first (units point at them), as empty records where new
    const blds: Bld[] = new Array(m.order.length), was: Bld[] = G.blds;
    for (let i = 0; i < m.order.length; i++) { const k = m.order[i]; let b = this.byBid[k]; if (!b) { b = this.byBid[k] = { cx: 0, cy: 0, rise: 0, type: '' }; this.bidOf.set(b, k); } blds[i] = b; }
    if (m.calls < this.calls) for (const b of was) if (!this.bidOf.has(b) && !b.gone) blds.push(b); // (a site just placed here, that this step was worked out before the worker heard of: kept till it has)
    const here = new Set(blds); for (const b of was) if (!here.has(b)) { b.gone = true; const k = this.bidOf.get(b); if (k) this.byBid[k] = undefined; }
    G.blds = blds;
    // units: the new ones made, then everyone's numbers
    for (let i = 0; i < m.born.length; i += 3) { const [id, type, team] = [m.born[i], m.born[i + 1], m.born[i + 2]]; const u = new I.Unit(type, G.unitDef(type, team), team, 0, 0); u.id = id; this.byId[id] = u; }
    const n = m.ids.length, us: Unit[] = new Array(n);
    for (let i = 0; i < n; i++) us[i] = this.byId[m.ids[i]];
    if (this.liveAt.length <= this.byId.length) { const a = new Uint32Array(this.byId.length * 2 + 64); a.set(this.liveAt); this.liveAt = a; } // (each id here this step, marked with the step's number: a set of thousands built every step cost)
    for (let i = 0; i < n; i++) this.liveAt[m.ids[i]] = this.steps;
    for (const u of G.units) if (!(this.liveAt[u.id] === this.steps && this.byId[u.id] === u)) { u.gone = true; if (this.byId[u.id] === u) { this.byId[u.id] = undefined; this.ghosts.set(u.id, new WeakRef(u)); } }
    if (this.steps % 200 === 0) for (const [id, w] of this.ghosts) if (!w.deref()) this.ghosts.delete(id);
    G.units = us;
    this.code.read(us, m.a, m.c, (v: number) => (v > 0 ? this.unit(v) ?? null : v < 0 ? this.byBid[-v] ?? null : null));
    for (let i = 0; i < m.born.length; i += 3) if (m.born[i + 1] === 'drone') { const u = this.byId[m.born[i]]; if (u) G.droneDef(u); } // (a Hive's drone: its numbers come from its carrier, known once read)
    for (let i = 0; i < m.rare.length; i += 3) { const u = this.unit(m.rare[i]); if (u) { const d = dec(m.rare[i + 2]); u[RARE[m.rare[i + 1]]] = d === GONE ? null : d; } }
    lap('units');
    for (let i = 0; i < m.bodies.length; i += 2) { const b = this.byBid[m.bodies[i]], body = m.bodies[i + 1]; for (const k of Object.keys(b)) if (!(k in body)) delete b[k]; for (const k of Object.keys(body)) { const d = dec(body[k]); b[k] = d === GONE ? null : d; } }
    lap('blds');
    // the map's changed squares
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let j = 0; j < m.ground.length; j += 3) {
      const tab = t[GROUND[m.ground[j]]], idx: Int32Array = m.ground[j + 1], val: Int32Array = m.ground[j + 2], N = t.n ?? Math.round(Math.sqrt(t.type.length));
      for (let k = 0; k < idx.length; k++) { const i = idx[k]; tab[i] = val[k]; const x = i % N, y = (i / N) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 >= 0) t.changed(x0, y0, x1, y1);
    lap('ground');
    // the Game's other fields
    for (let i = 0; i < m.gs.length; i += 2) {
      const k = m.gs[i], v = dec(m.gs[i + 1]), d = v === GONE ? null : v;
      if (k === 'terrain.oil') t.oil = d; else G[k] = d;
    }
    if (m.ais) G.ais = m.ais.map((a: Any) => ({ ...a, release() {}, setStance(s: string) { this.stance = s; }, nextPlan() {} }));
    if (m.ais) G.ai = G.ais.find((a: Any) => a.me === 1) ?? G.ais[0] ?? null;
    if (m.state === 'won' || m.state === 'lost') { if (G.state === 'play') { G.state = m.state; G.menuHot = 0; } }
    G.time = m.time;
    lap('fields');
    // borders and fog, when worked out again
    if (m.land) {
      const T = G.territory; T.owner.set(m.land.owner); T.area = m.land.area; T.hearts = m.land.hearts;
      T.linked = new Set(m.land.linked.map((k: number) => this.byBid[k]).filter(Boolean));
      T.trace(G.sides.filter((s: number) => !G.out.has(s))); G.bordersMoved(); G.drawLandMini();
    }
    if (m.vis) { const v: Uint8Array = G.vis, w: Uint8Array = m.vis; let explored = false; for (let i = 0; i < v.length; i++) if (v[i] === 0 && w[i] !== 0) { explored = true; break; } v.set(w); G.fogPictures(explored); }
    // trees starting to fall (the page plays their fall and presses them into the ground)
    if (m.falls.length) {
      if (!this.treeAt) { this.treeAt = new Map(); for (const row of G.trees) for (const tr of row) this.treeAt.set(tr.i, tr); }
      for (let i = 0; i < m.falls.length; i += 2) { const tr = this.treeAt.get(m.falls[i]); if (tr && tr.fall < 0) { G.treeFalls(tr); tr.dir = m.falls[i + 1]; } }
    }
    lap('fog');
    // what's only drawn
    G.shells = G.shells.filter((s: Any) => s.ruled); for (const s of m.shells) { const d = dec(s); d.ruled = true; G.shells.push(d); }
    for (const k of STREAMS) { const list = G[k], add = m.streams[k]; for (let i = 0; i < add.length; i++) list.push(add[i]); }
    lap('streams');
    for (const b of m.streams.bodies) b.s = G.fallenOf(G.facingOf(b.k, b.h));
    lap('bodies');
    if (G.bodies.length > 200) G.bodies.splice(0, G.bodies.length - 200);
    for (const [tag, ...args] of m.ev) {
      const a = args.map((x: Any) => { const d = dec(x); return d === GONE ? null : d; });
      try { if (tag.startsWith('a.')) this.audio[tag.slice(2)](...a); else if (tag.startsWith('t.')) t[tag.slice(2)](...a); else G[tag](...a); } catch (err) { console.warn('split:', tag, err); }
    }
    lap('drawn');
    // the page's own pointers to what's gone
    if (G.selBld && (G.selBld.gone || !this.bidOf.has(G.selBld) || G.selBld.dying >= 0)) G.selBld = null;
    if (G.hoverBld && (G.hoverBld.gone || !this.bidOf.has(G.hoverBld))) G.hoverBld = null;
    G.eyesStale = true;
    this.owedDecor += m.dt; // (the page's own decoration ages in the next frame: the step's reading and the aging never land in one frame)
  }
  private owedDecor = 0; private liveAt = new Uint32Array(0);
  decor() {
    const G = this.g as Any, dt = this.owedDecor, P = this.prof; if (!dt) return;
    this.owedDecor = 0;
    const t0 = performance.now();
    G.agePuffs(dt); G.ageShots(dt);
    for (const s of G.shells) s.t += dt; G.shells = G.shells.filter((s: Any) => s.t < s.life);
    G.updateTrees(dt); G.updateLife(dt);
    P.decor = (P.decor ?? 0) * 0.9 + (performance.now() - t0) * 0.1;
  }
}
