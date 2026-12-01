// The computer opponent. It plays by the same rules as you: same buildings, same costs, same fog.
// Each game it picks a strategy (an armoured push, air raids, an artillery siege or a super-unit),
// then adapts: it watches what you field and builds the counter (flak for aircraft, flak under radar
// for the orbital strike, rockets for a Colossus). It gathers its waves at
// a staging point before striking, pulls back to repair when a fight goes badly, raids your economy
// with gunships, and aims the uplink's strike where it will hurt most.
import * as dm from './dmath'; // maths that comes out the same on every device (never the browser's own Math.sin and the like in the rules)
import type { Game } from './game';
import { CALLS, AUTO_EDGE } from './game'; // (the call-ins' prices, read when it spends: the game is loaded by then)
import { WEAPONS } from './combat';
import { BuildDef, UPLINK_TIME, EMP_TIME, INTERCEPT_RANGE, MARAUDER } from './build';
import { CELL, N, PLAY, T } from './terrain';

export type Level = 'easy' | 'normal' | 'hard' | 'brutal';
// Difficulty is how well it plays, never extra money or speed: it plays by your rules. Wave, grow, infantry and easy's
// guns are unit counts, doubled when fighting units were halved in price (Nov 2026) so its timing stayed the same.
// towers: defence lines it lays and towers it wants beyond each hub's own guard (0 from normal up: the money went into its
// army instead, and that computer was ahead at the end in 10 of 14 25-minute matches against the one that laid them).
// think: seconds between decisions; tactics: flanks and pincers; anticipate: prepares for what you
// could do, not just what it has seen; missions: capture squads out at once; lean: no flak, radar, reactor or workshop
// from the basics (LEAN), only when there's a reason: aircraft or a strike seen, its plan or the clock.
// What carries strength (Dec 2026, computer against itself, 20 maps from both sides): how often it thinks, above all, then
// capture squads and, from minute 15 or so, salvagers; then a lean base and more foot soldiers (money into army
// sooner: brutal with both 62.9% against normal over 12 minutes on 30 fresh maps, 54.5% without). Bigger and more frequent waves, more builders, quicker new hubs, more
// foot soldiers, retreating sooner or later, and standing guards made no difference or cost it.
export const LEVELS: Record<Level, { wave: number; first: number; gap: number; salvagers: number; capture: boolean; missions: number; lean: boolean; towers: number; infantry: number; think: number; tactics: boolean; anticipate: boolean; retreat: number; hubEvery: number; crew: number; buildEvery: number; depth: number; grow: number; cap: boolean; guns: number }> = { // grow: units a wave gains every 150 s; cap: send only that many (else everything idle); guns: the most field guns it keeps // buildEvery: seconds between new buildings (0: as fast as it can); depth: units queued per factory (0: enough to keep every factory busy)
  easy: { wave: 12, first: 600, gap: 300, salvagers: 1, capture: false, missions: 0, lean: false, towers: 1, infantry: 16, think: 2.5, tactics: false, anticipate: false, retreat: 0.2, hubEvery: 300, crew: 0, buildEvery: 45, depth: 1, grow: 6, cap: true, guns: 8 }, // easy runs its base at a person's pace, attacks with a wave of the planned size (not everything it has), and keeps few field guns
  normal: { wave: 18, first: 150, gap: 170, salvagers: 2, capture: true, missions: 16, lean: false, towers: 0, infantry: 72, think: 1.5, tactics: true, anticipate: false, retreat: 0.3, hubEvery: 200, crew: 0, buildEvery: 0, depth: 0, grow: 12, cap: false, guns: 32 },
  hard: { wave: 18, first: 150, gap: 170, salvagers: 2, capture: true, missions: 24, lean: true, towers: 0, infantry: 120, think: 0.5, tactics: true, anticipate: true, retreat: 0.3, hubEvery: 200, crew: 0, buildEvery: 0, depth: 0, grow: 12, cap: false, guns: 32 },
  brutal: { wave: 18, first: 150, gap: 170, salvagers: 4, capture: true, missions: 32, lean: true, towers: 0, infantry: 200, think: 0.2, tactics: true, anticipate: true, retreat: 0.3, hubEvery: 200, crew: 0, buildEvery: 0, depth: 0, grow: 12, cap: false, guns: 32 },
};

export type Plan = 'armour' | 'air' | 'siege' | 'colossus';
const PLANS: Record<Level, Plan[]> = { easy: ['armour', 'air'], normal: ['armour', 'air', 'siege', 'colossus'], hard: ['armour', 'air', 'siege', 'colossus'], brutal: ['armour', 'air', 'siege', 'colossus'] };

// The basics every plan wants, in rough priority order (power is handled first, separately).
const CORE: [string, number][] = [['scrapyard', 1], ['barracks', 1], ['fieldCommand', 1], ['depot', 1], ['guardTower', 1], ['scrapyard', 2], ['workshop', 1], ['emplacement', 1],
  ['flakTower', 1], ['guardTower', 2], ['radar', 1], ['scrapyard', 3], ['barracks', 2], ['emplacement', 2], ['depot', 2],
  ['flakTower', 2], ['guardTower', 3], ['emplacement', 3], ['reactor', 1], ['scrapyard', 4], ['flakTower', 3], ['guardTower', 4], ['emplacement', 4],
  ['barracks', 3], ['depot', 3], ['reactor', 2]];
// units whose guns fire explosives (only those can bring down a bridge)
const LEAN = new Set(['flakTower', 'radar', 'reactor', 'workshop']); // what a lean base leaves out of the basics
const blasts = (u: any) => !!u.def.weapon && WEAPONS[u.def.weapon]?.kind === 'shell';
// Every game escalates on a clock, whatever the plan: something new and big every few minutes (they used to wait for minute 20 to 25)
const ESCALATE: [string, number, number][] = [['airfield', 1, 8], ['provingGround', 1, 12], ['empCannon', 1, 15]];
// Each plan is a way of fighting you can see within a few minutes: what the army is made of, how big and how often its
// attacks come, and what it goes for. (They used to differ in a few buildings and a couple of numbers, and every army came out
// the same: mostly foot soldiers, as the barracks soaked up whatever the plan didn't spend.)
// wants: what it adds, slotted in once it's past the given minute; foot: its foot soldiers, against the usual cap; guns: tanks
// for every field gun; air: aircraft it keeps, [to start, one more every so many seconds]; supers: Colossi it keeps;
// size, gap: its waves' size and the wait between them, against its level's
type Doctrine = { name: string; how: string; wants: [string, number, number][]; foot: number; guns: number; air: [number, number]; supers: number; size: number; gap: number };
const DOCTRINE: Record<Plan, Doctrine> = {
  armour: { name: 'an armoured push', how: 'FOUR TANK FACTORIES BY MINUTE 8 AND HALF THE FOOT SOLDIERS, ATTACKING MORE OFTEN.', wants: [['depot', 2, 2], ['depot', 3, 4], ['workshop', 1, 6], ['depot', 4, 8], ['provingGround', 1, 22]], foot: 0.5, guns: 4, air: [4, 75], supers: 1, size: 1, gap: 0.85 }, // tank waves, often (smaller ones, more often, were beaten one by one)
  air: { name: 'air power', how: 'UP TO FOUR AIRFIELDS. GUNSHIPS AND BOMBERS RAID THEIR ECONOMY EVERY HALF MINUTE; THE GROUND ARMY ATTACKS LESS OFTEN, BUT BIGGER.', wants: [['airfield', 1, 3], ['airfield', 2, 6], ['flakTower', 2, 8], ['airfield', 3, 10], ['airfield', 4, 16]], foot: 0.6, guns: 3, air: [12, 20], supers: 1, size: 1.2, gap: 1.3 }, // gunships and bombers raid all game; the ground army waits longer
  siege: { name: 'an artillery siege', how: 'A FIELD GUN FOR EVERY TWO TANKS, AND RADAR EARLY. ITS ATTACKS GO FOR THEIR DEFENCES, SHELLED FROM OUT OF REACH.', wants: [['workshop', 1, 3], ['radar', 1, 5], ['depot', 2, 6], ['depot', 3, 11]], foot: 1, guns: 2, air: [4, 75], supers: 1, size: 1.1, gap: 1.1 }, // (a gun for every tank and a half, fewer soldiers and walking into the towers: 5 wins in 24) // a gun line behind every wave, aimed at the defences
  colossus: { name: 'a super-unit', how: 'A PROVING GROUND BY MINUTE 6 AND A NEW COLOSSUS EVERY TEN MINUTES, UP TO THREE. ITS ATTACKS WAIT TO MARCH WITH THE GIANT.', wants: [['workshop', 1, 3], ['provingGround', 1, 6], ['reactor', 1, 9], ['provingGround', 2, 16]], foot: 0.8, guns: 3, air: [4, 75], supers: 3, size: 1, gap: 1 }, // waves march with a Colossus
};
const WORTH: Record<string, number> = { uplink: 22, fuelDepot: 10, powerPlant: 9, townHall: 8, motorPool: 8, commTower: 7, repairYard: 6, recruitOffice: 6, bunker: 3 }; // how much each capturable site is worth having
const CAMO = ['rifle', 'rocket', 'grenadier', 'artillery']; // can hide still in forest (matches game.ts)
const DEFENCES = ['guardTower', 'emplacement', 'flakTower'];
type Bld = Game['blds'][number];

export class AI {
  bridged = new Map<any, number>(); bridgeTo: any = null; bridgeUntil = 0; nextHub = 360; nextBuild = 0; planned = new Map<any, number>(); fortifyAt: any = null; known = new Set<any>(); nextStreet = 0; clearing: { units: any[]; n0: number; x: number; y: number; until: number } | null = null; nextClear = 240; // known: enemy buildings it has seen // planned: how far each hub's streets have got; paved: when it last tried to road each cut-off building
  t = 0; think = 0; part = 2; nextWave: number; nextScout = 60; nextRaid = 400; nextBomb = 450; nextIntel = 0; placeFails = 0; nextSalvager = 0; nextBuilder = 0; nextHelp = 0;
  raiders = new Set<any>(); // units on the current wave
  wave: { state: 'gather' | 'attack'; units: any[]; hp0: number; stage: [number, number]; target: [number, number]; until: number; groups?: { units: any[]; stage: [number, number] }[]; guns?: any[]; tactic?: string; moved?: number; n0?: number } | null = null;
  nextBridge = 0; waves = 0; // waves sent so far
  guards = new Set<object>(); // units posted to hold a hub: they stay put
  clearBoost = new Map<string, number>(); // marauder spots where a squad was beaten: the next one is bigger
  spotted = new Set<any>(); // marauder guns, marauder camps and supply-drop machines its side has seen (it only goes for those, like a player)
  intel = { air: 0, colossus: 0, strike: false, infantry: 0, defences: 0, heavies: 0, army: 0, footW: 0, armourW: 0 }; // footW, armourW: the worth of the soldiers and of the ground vehicles it has seen lately // what it has seen of you
  cfg: (typeof LEVELS)[Level];
  plan: Plan;
  foe: number;
  // AUTOPILOT: the player's big call to their own general (the enemy's always uses its own judgement). It steers everything,
  // not just when waves go: 'hold' grows the empire (new hearts sooner, more builders and salvagers, the army guarding all its
  // land and builders) and sends no attacks; 'own' decides for itself; 'attack' sends every wave as soon as it's ready (it
  // still pulls back to repair a beaten wave and keeps fresh troops out of a losing fight: feeding them in lost every test)
  stance: 'hold' | 'own' | 'attack' = 'own';
  // 'all' runs a whole side; 'spend' (SMART SPEND) only spends its money: buildings, builders, salvagers and the army's mix, leaving the army's orders to the player
  role: 'all' | 'spend' = 'all';
  lean = [0, 1, 2, 3, 4].map(() => 0.9 + Math.random() * 0.2); grudge: number[] = []; // its own preferences; damage taken from each side

  // me: which side it plays (1 normally; 0 too, for computer-vs-computer tests)
  constructor(private g: Game, level: Level, public me = 1, plan?: Plan) {
    this.t = g.stats.time; // (its clock is the battle's: one made mid-battle, by SMART SPEND, started at 0 and ran minutes behind)
    this.cfg = LEVELS[level];
    this.foe = this.pickFoe();
    this.nextWave = this.cfg.tactics ? Math.min(this.cfg.first, 90) : this.cfg.first; this.think = (me % 6) * this.cfg.think / 18; // each side thinks at its own moment
    if (g.nations(me)) this.nextHub *= this.landPace; // (WILD WEST: the Plains Nations' first new camp comes as much sooner as the Settlers dig with more prospectors)
    const options = g.nations(me) ? PLANS[level].filter((p) => p !== 'air') : PLANS[level]; // (WILD WEST: the Plains Nations have no airships to build a plan on)
    this.plan = plan && DOCTRINE[plan] && !(plan === 'air' && g.nations(me)) ? plan : options[(Math.random() * options.length) | 0]; // (a stored choice from an older version may no longer exist)
  }
  // WILD WEST: how quickly it spreads the Plains Nations' camps, against normal. Land is their money as gold is the Settlers', and a
  // sharper computer digs the Settlers' gold with more prospectors (salvagers): it claims the Nations' land as much faster to match
  // (hard: two camps in the time normal takes for three... the other way round).
  get landPace() { return 2 / this.cfg.salvagers; }
  get planName() { return DOCTRINE[this.plan].name; }
  get planHow() { return DOCTRINE[this.plan].how; }
  private get doc() { return DOCTRINE[this.plan]; }
  // AUTOPILOT: the player's calls. Building up calls an attack under way back home.
  setStance(s: 'hold' | 'own' | 'attack') {
    this.stance = s;
    if (s === 'hold' && this.wave) { const [hx, hy] = this.home(); this.g.orderUnits(this.wave.units.filter((u) => !u.gone), hx * CELL, hy * CELL, false); for (const u of this.wave.units) this.raiders.delete(u); this.wave = null; }
    if (s === 'attack') { this.nextWave = this.t; if (this.wave?.state === 'gather') this.wave.until = this.t; } // (a wave still gathering goes in now)
  }
  // The commander's one-off calls (AUTOPILOT's radio): each is done at once, and the general carries on as before
  nextLine = 0; // when it may lay its next defence line
  prizeFor = -1; // the supply drop it has already sent a force for
  strikeAt: [number, number] | null = null; // launch the next wave now, at this spot, with whatever is ready
  pullBack() { const w = this.wave; if (!w) return 0; const us = w.units.filter((u) => !u.gone); if (!this.g.fallBack(us)) { const [hx, hy] = this.home(); this.g.orderUnits(us, hx * CELL, hy * CELL, false); } for (const u of us) this.raiders.delete(u); this.wave = null; this.nextWave = this.t + this.cfg.gap * 0.6; return us.length; }
  allIn() { const w = this.wave; if (!w) return 0; const fresh = this.g.units.filter((u) => u.team === this.me && u.def.weapon && !u.def.air && u.type !== 'scout' && u.type !== 'builder' && !u.enter && !w.units.includes(u) && !u.forced); for (const u of fresh) { this.raiders.add(u); this.guards.delete(u); w.units.push(u); } w.hp0 += fresh.reduce((s, u) => s + u.hp, 0); this.g.orderUnits(fresh, w.target[0], w.target[1], true, true); return fresh.length; }
  defendHome() { const n = this.pullBack(), [hx, hy] = this.home(), all = this.g.units.filter((u) => u.team === this.me && u.def.weapon && !u.def.air && u.type !== 'scout' && u.type !== 'builder' && !u.enter && !u.forced && dm.hypot(u.x / CELL - hx, u.y / CELL - hy) < 60); this.g.orderUnits(all, hx * CELL, hy * CELL, true); this.nextWave = this.t + 60; return n + all.length; }
  sendTo(x: number, y: number, n = 16) { const near = this.g.units.filter((u) => u.team === this.me && u.def.weapon && !u.def.air && u.type !== 'builder' && !u.enter && !u.forced && !(this.wave?.units.includes(u))).sort((a, b) => dm.hypot(a.x - x, a.y - y) - dm.hypot(b.x - x, b.y - y)).slice(0, n); for (const u of near) { this.guards.delete(u); this.raiders.add(u); } this.g.orderUnits(near, x, y, true, true); return near.length; }
  nextPlan() { const all = PLANS.normal; this.plan = all[(all.indexOf(this.plan) + 1) % all.length]; return this.plan; }
  // units the player has just given an order: off its hands until they're done with it
  told = new Set<any>(); // (and their aim stays theirs: it picks no targets for them)
  release(units: any[]) {
    for (const u of units) { this.raiders.delete(u); this.guards.delete(u); this.told.add(u); }
    if (this.wave) { const w = this.wave; w.units = w.units.filter((u) => !units.includes(u)); for (const gp of w.groups ?? []) gp.units = gp.units.filter((u) => !units.includes(u)); if (w.guns) w.guns = w.guns.filter((u) => !units.includes(u)); } // (its groups and guns too: they were marched back into the attack)
    if (this.raid) this.raid.units = this.raid.units.filter((u: any) => !units.includes(u));
    if (this.clearing) this.clearing.units = this.clearing.units.filter((u) => !units.includes(u));
  }
  // hit from the air: count it straight away (raids are over before a scout report would see them)
  airHit() { this.intel.air = Math.max(this.intel.air, 1) + 0.05; }
  // With several enemies, the main target is the nearest side still standing.
  private pickFoe() {
    const g = this.g, [hx, hy] = g.terrain.bases[g.baseOf(this.me)];
    const alive = g.sides.filter((t) => g.hostile(this.me, t) && !g.out.has(t));
    // nearest first, nudged by its own leanings, and by a grudge against whoever has been hurting it
    const score = (t: number) => { const [x, y] = g.terrain.bases[g.baseOf(t)]; return dm.hypot(x - hx, y - hy) * this.lean[t] - (this.grudge[t] ?? 0) / 40; };
    alive.sort((a, b) => score(a) - score(b));
    for (const t of g.sides) this.grudge[t] = (this.grudge[t] ?? 0) * 0.5; // grudges fade
    return alive[0] ?? this.foe ?? 0;
  }
  private enemy(t: number) { return this.g.hostile(this.me, t); } // anyone who'll shoot at it, marauders included
  private rival(t: number) { return t !== MARAUDER && this.enemy(t); } // a side it's actually at war with

  update(dt: number) {
    this.t += dt;
    if ((this.think -= dt) > 0) return;
    // How quickly it reacts depends on its level. Each thought comes in three parts a moment apart
    // (what it builds and buys, what it links and walls in, its army), so no one step of the game
    // carries all of it and stutters; each side starts at a different moment, so theirs never pile up.
    this.think = this.cfg.think / 3; this.part = (this.part + 1) % 3;
    if (this.part === 0) {
      this.noteBuildings();
      if (this.t >= this.nextIntel) { this.nextIntel = this.t + 20; this.foe = this.pickFoe(); this.scoutReport(); }
      else this.airWatch();
      this.economy();
      this.moveCamps();
    } else if (this.part === 1) this.links();
    else if (this.role === 'all') this.military();
  }

  // WILD WEST: a Plains Nations heart about to fall packs up and rides to its safest other heart, then sets up nearby
  private campTo: [number, number] | null = null;
  private moveCamps() {
    const g = this.g; if (!g.nations(this.me)) return;
    for (const u of g.units) {
      if (u.team !== this.me || u.type !== 'camp' || u.hp <= 0) continue;
      const to = this.campTo, far = to && dm.hypot(u.x - to[0], u.y - to[1]) > 6 * CELL;
      if (far && !u.moving && !u.path.length && !u.goal) g.orderUnits([u], to![0], to![1], false);
      else if (!far && !u.moving && !u.path.length) { if (g.pitchCamp(u)) this.campTo = null; else g.orderUnits([u], u.x + (Math.random() - 0.5) * 8 * CELL, u.y + (Math.random() - 0.5) * 8 * CELL, false); }
    }
    if (this.campTo) return;
    const hearts = g.blds.filter((b) => b.team === this.me && b.type === 'fieldCommand' && b.rise >= 1 && b.dying < 0 && !b.camp);
    if (hearts.length < 2) return; // (its only heart stands and fights: there's nowhere safer to go)
    const near = (b: (typeof hearts)[number], foe: boolean) => g.units.filter((u) => u.hp > 0 && u.def.weapon && (foe ? this.rival(u.team) : u.team === this.me) && dm.hypot(u.x - (b.cx + 1.5) * CELL, u.y - (b.cy + 1.5) * CELL) < 8 * CELL).length;
    for (const b of hearts) {
      if (b.hp > b.max * 0.5 || near(b, true) <= near(b, false) + 2) continue;
      const safe = hearts.filter((o) => o !== b).sort((a, c) => near(a, true) - near(c, true) || dm.hypot(a.cx - b.cx, a.cy - b.cy) - dm.hypot(c.cx - b.cx, c.cy - b.cy))[0];
      if (g.packCamp(b)) { this.campTo = [(safe.cx + 1.5) * CELL + 6 * CELL, (safe.cy + 1.5) * CELL + 6 * CELL]; return; }
    }
  }
  private needs(key: string) { return this.g.needsOf(key, this.me); } // what has to stand first (the Plains Nations' differ)
  private count(key: string) { return this.g.barred(key, this.me) ? 1e9 : this.have(key); } // (what its side can't build counts as plenty, so it never sets out to)
  private have(key: string) { return this.g.blds.filter((b) => b.team === this.me && b.type === key && b.dying < 0).length; } // how many it really has (for sums: the stand-in above hired 9 builders in place of 4)
  private get D() { return this.g.catalog(this.me); } // its side's pieces and prices (SWARM: a third cheaper)
  private mine(k: string) { return this.g.units.filter((u) => u.team === this.me && u.type === k).length + Object.values(this.g.prods[this.me].queues).reduce((n, q) => n + q.filter((j) => j.def.key === k).length, 0); } // on the field or on order
  private depth(k: string) { return this.cfg.depth || Math.min(8, 1 + this.count(k)); } // keep every factory busy between thoughts (easy: one at a time)
  // Clearly stronger than anything it has seen of you lately? Then press: attack sooner, hold on longer.
  private ahead() { const mine = this.g.strength(this.g.units.filter((u) => u.team === this.me && u.def.weapon && !u.def.air)); return this.cfg.tactics && this.t > 600 && mine > 1.6 * Math.max(12, this.intel.army); }
  // Clearly outnumbered by what it has seen of their army: it holds at home, where its towers, repairs and short
  // reinforcements help, instead of feeding wave after wave into a bigger army (that turned one lost clash into a rout)
  private behind() { const mine = this.g.strength(this.g.units.filter((u) => u.team === this.me && u.def.weapon && !u.def.air)); return this.cfg.tactics && this.t > 600 && mine * 1.3 < this.intel.army; }
  // How the fight around a wave is going: the worth of the enemy fighting it against the wave's own worth
  private odds(w: { units: any[] }) {
    const g = this.g, foes = new Set<any>(), step = Math.max(1, Math.floor(w.units.length / 16));
    for (let k = 0; k < w.units.length; k += step) { const u = w.units[k]; g.near(u.x, u.y, 10 * CELL, (o: any) => { if (this.rival(o.team) && o.def.weapon && !o.def.air && g.seenBy(this.me, o.x, o.y) && !g.hid(o, this.me)) foes.add(o); }); } // (only what it can see: it plays by your rules)
    let them = 0, us = 0; for (const o of foes) them += g.costOf(o.type) * (1 + o.rank * 0.2); for (const u of w.units) us += g.costOf(u.type) * (1 + u.rank * 0.2); // a veteran counts for more
    return them / Math.max(1, us);
  }
  // An enemy force it can see within r squares of a spot (armed, on the ground, worth at least `least`): where it stands, and its worth
  private sighted(x: number, y: number, r: number, least = 300): [number, number, number] | null {
    const g = this.g; let n = 0, sx = 0, sy = 0, worth = 0;
    g.near(x, y, r * CELL, (o: any) => { if (!this.rival(o.team) || !o.def.weapon || o.def.air || o.hp <= 0 || g.hid(o, this.me) || !g.seenBy(this.me, o.x, o.y)) return; n++; sx += o.x; sy += o.y; worth += g.costOf(o.type, o.team); });
    return n && worth >= least ? [sx / n, sy / n, worth] : null;
  }
  private home(): [number, number] {
    const hq = this.g.blds.find((b) => b.team === this.me && b.type === 'fieldCommand') ?? this.g.blds.find((b) => b.team === this.me && b.max > 0);
    return hq ? [hq.cx + 1, hq.cy + 1] : this.g.terrain.bases[this.g.baseOf(this.me)];
  }

  // Enemy buildings, marauder guns and camps, and supply-drop machines it has laid eyes on (remembered until
  // they're gone), noted every thought.
  private noteBuildings() {
    const g = this.g, sees = (x: number, y: number) => g.seenBy(this.me, x, y);
    for (const b of g.blds) if ((this.rival(b.team) || b.team === MARAUDER) && b.max > 0 && b.dying < 0 && !this.known.has(b) && !this.spotted.has(b) && sees((b.cx + 1) * CELL, (b.cy + 1) * CELL)) (b.team === MARAUDER ? this.spotted : this.known).add(b);
    for (const b of this.known) if (b.dying >= 0 || !this.enemy(b.team) || b.gone) this.known.delete(b);
    for (const c of g.camps) if (!c.done && !this.spotted.has(c) && (c.blds.some((b) => this.spotted.has(b)) || sees(c.x, c.y))) this.spotted.add(c);
    for (const u of g.units) if (u.team === 2 && u.def.weapon && !this.spotted.has(u) && sees(u.x, u.y)) this.spotted.add(u);
    for (const o of this.spotted) if (o.gone || o.done || o.dying >= 0 || ('def' in o && o.team !== 2)) this.spotted.delete(o); // cleared, claimed or destroyed
  }
  // Aircraft come and go between reports: it counts the ones in sight every time it thinks, so a raid it saw is answered
  // (twenty seconds apart, raiding gunships slipped between reports and nothing was built to stop them)
  private airWatch() { const g = this.g, n = g.units.filter((u) => u.def.air && this.rival(u.team) && g.seenBy(this.me, u.x, u.y)).length; if (n > this.intel.air) this.intel.air = n; }
  // What has it seen of you? (It only counts what its side can actually see.)
  private scoutReport() {
    const g = this.g, seen = (x: number, y: number) => g.seenBy(this.me, x, y);
    const units = g.units.filter((u) => this.rival(u.team) && !g.hid(u, this.me) && seen(u.x, u.y));
    const contacts = g.units.filter((u) => this.rival(u.team) && !u.def.air && !g.hid(u, this.me) && !seen(u.x, u.y) && g.onRadar(this.me, u.x, u.y)).length; // on its radar: it can count them, not tell what they are
    const blds = [...this.known].filter((b) => seen((b.cx + 1) * CELL, (b.cy + 1) * CELL));
    const i = this.intel;
    i.air = Math.max(i.air * 0.7, units.filter((u) => u.def.air).length);
    i.colossus = Math.max(i.colossus * 0.8, units.filter((u) => u.type === 'colossus').length);
    i.strike = i.strike || g.strikes.some((m) => this.rival(m.team)); // an orbital strike has come down on it: radar and flak go up (flak under radar shoots strikes down)
    i.infantry = Math.max(i.infantry * 0.8, units.filter((u) => !u.def.vehicle).length);
    i.army = Math.max(i.army * 0.94, g.strength(units.filter((u) => u.def.weapon && !u.def.air)) + contacts); // the biggest force it has seen lately (fades over minutes)
    const worth = (us: any[]) => us.reduce((n, u) => n + g.costOf(u.type, u.team), 0), ground = units.filter((u) => u.def.weapon && !u.def.air);
    i.footW = Math.max(i.footW * 0.85, worth(ground.filter((u) => !u.def.vehicle))); i.armourW = Math.max(i.armourW * 0.85, worth(ground.filter((u) => u.def.vehicle)));
    i.defences = Math.max(i.defences * 0.9, blds.filter((b) => DEFENCES.includes(b.type)).length);
    i.heavies = Math.max(i.heavies * 0.8, units.filter((u) => u.type === 'colossus').length * 4);
    if (this.cfg.anticipate) { // prepare for what they could do: an airfield means aircraft are coming, a proving ground a super-unit
      const has = (k: string) => [...this.known].some((b) => b.type === k);
      if (has('airfield')) i.air = Math.max(i.air, 2);
      if (has('provingGround')) { i.colossus = Math.max(i.colossus, 0.6); i.heavies = Math.max(i.heavies, 3); }
      if (has('uplink')) i.strike = true;
      if (has('workshop') && has('depot')) i.heavies = Math.max(i.heavies, 2);
    }
  }

  private economy() {
    const g = this.g, p = g.prods[this.me], grow = this.stance === 'hold'; // (AUTOPILOT: told to build up, it grows the empire)
    for (const b of g.blds.filter((o) => o.team === this.me && o.rise <= 0 && o.blocked! > g.time && o.type !== 'wall' && !o.camp)) g.cancelSite(b, true); // (a site its builders can't reach, nothing laid: given up, not left at 0% for good, counted as a heart)
    const sites = g.blds.filter((b) => b.team === this.me && b.rise < 1 && b.dying < 0 && !b.camp && b.type !== 'wall' && !(b.blocked! > g.time)); // (not one its builders found no way to just now) // wall lines are laid by idle builders, block by block
    const crew = g.builders(this.me);
    // which builder takes which site is the game's own dispatch (nextJob in game.ts), the same as the player's: the one best
    // placed, three to a site at most. (It sent every free builder to the oldest site: by minute 20 they spent 86% of their
    // time on the road, most of them to one far Field Command that only three could work on.)
    // a defence line's sandbags: one builder sees to them (once there are two), or they waited behind every other building
    const bags = g.blds.find((b) => b.team === this.me && b.type === 'wall' && b.rise < 1 && b.dying < 0 && !(b.blocked! > g.time));
    if (bags && crew.length >= 2 && !crew.some((u) => u.buildSite?.type === 'wall')) { const u = crew.find((c) => !c.buildSite) ?? crew[crew.length - 1]; g.assignSite(u, bags); }
    // badly damaged and nobody on it? the nearest free builder patches it up (nearby damage they mend on their own)
    const hurt = g.blds.find((b) => b.team === this.me && b.max > 0 && b.rise >= 1 && b.dying < 0 && b.hp < b.max * 0.7 && !crew.some((u) => u.buildSite === b));
    const mender = hurt && !sites.length && crew.filter((u) => !u.buildSite).sort((a, b) => g.reach(a.x, a.y, hurt) - g.reach(b.x, b.y, hurt))[0];
    if (hurt && mender) g.assignSite(mender, hurt);
    // on a last stand, raise a new heart at once, whatever else is under way
    if (g.lastStand.has(this.me) && crew.length && !this.count('fieldCommand') && p.credits >= this.D.fieldCommand.cost * 0.3) this.place(this.D.fieldCommand);
    // start the next structure (one site per builder)
    const next = this.nextStructure();
    if (sites.length < crew.length && next && p.credits > next.cost * 0.3 + sites.length * 800 && this.t >= this.nextBuild) {
      if (this.place(next)) { this.placeFails = 0; this.nextBuild = this.t + this.cfg.buildEvery; } else this.placeFails = Math.min(this.placeFails + 1, 8);
    }
    // land grab: a forward Field Command at the edge of its territory starts a new heart, as often as it can
    // pay for one (no more than one every so often: its level sets how often, hubEvery)
    const hubs = this.count('fieldCommand'), hubDue = this.t >= this.nextHub && hubs >= 1 && hubs < Math.round(PLAY / 16) && !sites.some((b) => b.type === 'fieldCommand');
    if (hubDue && p.credits > this.D.fieldCommand.cost + 500 && this.t >= this.nextBuild) { // (easy's one building at a time counts its new hearts too)
      this.nextHub = this.t + this.cfg.hubEvery * (grow ? 0.15 : 0.3) * (g.nations(this.me) ? this.landPace : 1);
      const spot = this.frontier();
      if (spot && g.autoPlace('fieldCommand', this.me, spot[0], spot[1], true)) { g.startSite(g.blds[g.blds.length - 1]); this.nextBuild = this.t + this.cfg.buildEvery; }
    }
    // while the army is small, soldiers come first and buildings wait their turn
    const armySize = g.strength(g.units.filter((u) => u.team === this.me && u.def.weapon && !u.mother)), small = armySize < this.cfg.wave;
    const q = p.queues, saving = Math.min(1500, Math.min(sites.reduce((s, b) => s + (g.costOf(b.type) * (1 - b.rise)), 0), 500 + 250 * sites.length) * (small ? 0.3 : 1) + (small ? 0 : Math.min(1000, (next?.cost ?? 0) * 0.5))) + (hubDue && (!small || grow) ? this.D.fieldCommand.cost + 500 : 0); // sites draw money as they're built, so only a little is set aside for them, and never more than $1,500 however many are under way; a new heart that's due is saved for, so cheap soldiers never starve the land grab
    let spare = p.credits - saving; const mine = (k: string) => this.mine(k), i = this.intel;
    if (g.owns('fieldCommand', this.me) && !q.fieldCommand.length && crew.length < Math.min(12, this.cfg.crew + (grow ? 2 : 0) + (this.cfg.salvagers > 2 ? 2 : 1) + Math.min(3, Math.ceil(sites.filter((b) => !crew.some((u) => u.buildSite === b)).length / 2)) + this.have('fieldCommand') - 1) && this.t >= this.nextBuilder) {
      q.fieldCommand.push({ def: this.D.builder, spent: 0 }); this.nextBuilder = this.t + (grow ? 20 : 45); // (building up: lost builders are replaced sooner, or the sites waited on four builders) // lost one? wait before buying another (how many: its base crew, one more per Field Command, and one for every two sites nobody is building, up to three: builders follow the work, not the money in the bank, which it now spends)
    }
    if (g.owns('scrapyard', this.me) && !q.scrapyard.length && mine('harvester') < this.cfg.salvagers + (grow ? 2 : 0) + Math.max(0, this.count('scrapyard') - 2) && this.t >= this.nextSalvager) {
      q.scrapyard.push({ def: this.D.harvester, spent: 0 }); this.nextSalvager = this.t + 60; // salvagers come from the scrapyard
    }
    while (g.owns('depot', this.me) && q.depot.length < this.depth('depot')) {
      // the army mix leans on the plan, and answers what it has seen
      const guns = this.doc.guns;
      const pick = mine('scout') < (this.cfg.anticipate ? 2 : 1) ? this.D.scout
        : mine('quad') < Math.min(32, Math.ceil(i.air * 2) + Math.floor(i.infantry / 12)) ? this.D.quad // quad guns answer aircraft (two for each it has seen: about their price, where one for every 1.5 was a third of it) and crowds of soldiers
        : g.owns('workshop', this.me) && mine('artillery') < Math.min(this.cfg.cap ? this.cfg.guns : Infinity, Math.max(Math.ceil(mine('tank') / guns), Math.min(this.cfg.guns, Math.floor(Math.max(i.defences, [...this.known].filter((b) => DEFENCES.includes(b.type)).length) / 4)))) ? this.D.artillery : this.D.tank; // field guns to crack the defences it has seen
      if (spare <= pick.cost + 100) break;
      q.depot.push({ def: pick, spent: 0 }); spare -= pick.cost;
    }
    const many = 1 / g.strength([], this.me); // (SWARM: caps on how many, raised so they hold as much strength)
    const airCap = (this.doc.air[0] + this.cfg.crew + Math.floor(this.t / this.doc.air[1])) * many;
    while (g.owns('airfield', this.me) && q.airfield.length < this.depth('airfield') && mine('gunship') + mine('bomber') < airCap && spare > this.D.bomber.cost) { const d = mine('bomber') < mine('gunship') / 2 ? this.D.bomber : this.D.gunship; q.airfield.push({ def: d, spent: 0 }); spare -= d.cost; }
    // a super-unit when the plan calls for one (or late in any long game)
    const wantSupers = Math.min(this.doc.supers, 1 + Math.floor(this.t / 600)) + (this.t > 1900 ? 1 : 0); // (a super-unit plan: one more every ten minutes)
    if (g.owns('provingGround', this.me) && !q.provingGround.length && mine('colossus') < wantSupers && p.credits > 1200) q.provingGround.push({ def: this.D.colossus, spent: 0 });
    const infantryCap = Math.round(this.cfg.infantry * (this.t < 360 ? 1 : this.doc.foot) * (1 + this.t / 200) * many); // (every plan opens on foot soldiers: they win the first fights, and a plan with fewer from the start lost those and never caught up) // grows with the game: three times what it was from normal up: foot soldiers are the best value it can buy (the computer with three times as many was ahead at the end of 11 of 12 25-minute matches; twice and four times as many did a little less well); spare money goes to armour
    while (g.owns('barracks', this.me) && q.barracks.length < this.depth('barracks') && mine('rifle') + mine('rocket') + mine('grenadier') < infantryCap && spare > this.D.rifle.cost + 50) {
      const flood = i.armourW > 1500 && i.footW < i.armourW * 0.2; // an armour flood: few soldiers seen among a lot of vehicles
      const wantRockets = flood ? 2 : i.colossus || i.air > 2 || i.heavies > 2 ? 1 : 0.5; // rockets answer big armour and aircraft (an armour flood seen: two for every rifleman, which beat a tank flood by twice the margin of the usual mix in staged clashes)
      const rockets = mine('rocket') < mine('rifle') * wantRockets + 1 && spare > this.D.rocket.cost + 50;
      const grenades = mine('grenadier') < mine('rifle') * (flood ? 0.34 : 1) && spare > this.D.grenadier.cost + 50; // a grenadier for every rifleman (fewer against an armour flood): their splash breaks crowds (in staged clashes, the same army with grenadiers one to one beat the old mix, one to two, 8 times in 8)
      const d = grenades ? this.D.grenadier : rockets ? this.D.rocket : this.D.rifle; q.barracks.push({ def: d, spent: 0 }); spare -= d.cost;
    }
  }

  // Its empire links building to building (see territory.ts): a valuable building left cut off (a
  // hub, a captured site, oil, a scrapyard) gets the next few buildings set down in the gap, chaining
  // the base out to it. Then sandbag lines round its towns.
  private links() {
    const g = this.g, L = g.territory.linked, V = (b: any) => (b.type === 'fieldCommand' ? 5 : g.isCapturable(b) ? 4 : b.type === 'derrick' ? 3 : b.type === 'scrapyard' ? 2 : 1);
    if (this.bridgeTo && (L.has(this.bridgeTo) || this.bridgeTo.gone || this.bridgeTo.team !== this.me || this.t > this.bridgeUntil)) this.bridgeTo = null;
    if (!this.bridgeTo) {
      const far = g.blds.filter((b) => b.team === this.me && b.dying < 0 && b.rise >= 1 && V(b) > 1 && !L.has(b) && this.t - (this.bridged.get(b) ?? -1e9) > 300).sort((a, b) => V(b) - V(a))[0];
      if (far) { this.bridged.set(far, this.t); this.bridgeTo = far; this.bridgeUntil = this.t + 420; } // several minutes to reach it, then it tries another
    }
    this.planTowns();
  }

  // Each hub gets a defence line, the same tool the player drags: an arc 11 squares out facing the enemy, with the right
  // towers spaced by their reach (what it has seen of the enemy sets the mix), sandbags between and gaps for roads and
  // its own army. One hub at a time, once it can afford most of it. (It used to set towers in an arc and, much later,
  // lay sandbags of its own, so its lines rarely appeared.)
  private planTowns() {
    const g = this.g, [ex, ey] = g.terrain.bases[g.baseOf(this.foe)], t = g.terrain;
    if (!this.cfg.towers || !g.owns('barracks', this.me) || this.t < 180 || this.t < this.nextBuild || g.barred('line', this.me)) return; // (WILD WEST: the Plains Nations lay no lines: it used to lay them towers and barricades they can't build)
    for (const h of g.blds) {
      if (h.team !== this.me || h.type !== 'fieldCommand' || h.rise < 1 || h.dying >= 0 || this.planned.get(h)) continue;
      const face = dm.atan2(ey - h.cy, ex - h.cx), path: [number, number][] = [];
      for (let a = -0.9; a <= 0.9; a += 0.08) { const cx = Math.round(h.cx + 1 + dm.cos(face + a) * 11), cy = Math.round(h.cy + 1 + dm.sin(face + a) * 11); if (t.inside(cx, cy)) path.push([cx, cy]); }
      if (this.t < this.nextLine) return;
      const plan = g.linePlan(path, this.me, { air: this.intel.air, armour: this.intel.heavies });
      if (plan.towers.length || plan.walls.some((w) => w[2])) { g.layLine(plan, this.me); this.nextBuild = this.t + this.cfg.buildEvery * plan.towers.length; } // (easy's pace counts each tower: a line laid six at once) (paid as the builders lay it: waiting for the money in hand meant it was almost never laid, as the army spends everything)
      this.planned.set(h, 1); this.nextLine = this.t + 60; // one hub a minute, so the lines don't swallow every builder at once
      return;
    }
  }
  private defenceAt(h: any) { return this.g.blds.filter((b) => b.team === this.me && b.dying < 0 && DEFENCES.includes(b.type) && dm.hypot(b.cx - h.cx, b.cy - h.cy) < 13).length; }
  // A hub short of its share of defences: hubs nearer the enemy want more, and every hub wants more as the game goes on.
  private weakHub() {
    const g = this.g, [ex, ey] = g.terrain.bases[g.baseOf(this.foe)];
    const hubs = g.blds.filter((b) => b.team === this.me && b.type === 'fieldCommand' && b.rise >= 1 && b.dying < 0).sort((a, b) => dm.hypot(a.cx - ex, a.cy - ey) - dm.hypot(b.cx - ex, b.cy - ey));
    for (const [k, h] of hubs.entries()) if (this.defenceAt(h) < 2 + (k < 2 ? 2 : 0) + Math.floor(this.t / 600)) return h;
    return null;
  }

  // Marauders dug in round a prize, or a camp with a bounty (only those its side has seen): it sends
  // a real force, sized to the guns and troops it has seen there, and calls it off once they're gone.
  private clearMarauders(idle: any[]) {
    const g = this.g;
    if (this.clearing) {
      const c = this.clearing; c.units = c.units.filter((u: any) => !u.gone);
      const left = g.blds.some((b) => b.team === MARAUDER && b.dying < 0 && dm.hypot(b.cx + 1 - c.x, b.cy + 1 - c.y) < 9) || g.units.some((u) => u.team === MARAUDER && dm.hypot(u.x / CELL - c.x, u.y / CELL - c.y) < 9);
      const beaten = c.units.length < c.n0 * 0.4; // most of the squad lost: next time it sends half as many again
      if (beaten) this.clearBoost.set(`${c.x | 0},${c.y | 0}`, (this.clearBoost.get(`${c.x | 0},${c.y | 0}`) ?? 1) * 1.5);
      if (!left || beaten || this.t > c.until) { for (const u of c.units) this.raiders.delete(u); this.clearing = null; }
      return;
    }
    if (this.t < this.nextClear || this.wave?.state === 'gather') return;
    this.nextClear = this.t + 20;
    const ground = idle.filter((u) => !u.def.air && u.def.weapon && !WEAPONS[u.def.weapon].airOnly && !WEAPONS[u.def.weapon].footOnly && !['scout', 'harvester', 'builder'].includes(u.type)); // fighters only: no flak, scouts, salvagers or builders
    const [hx, hy] = this.home();
    const spots: { x: number; y: number; worth: number }[] = [...this.spotted].filter((b) => b.team === MARAUDER && 'cx' in b).map((b) => ({ x: b.cx + 1, y: b.cy + 1, worth: g.blds.filter((s) => g.isCapturable(s) && s.team !== this.me && dm.hypot(s.cx - b.cx, s.cy - b.cy) < 8).reduce((m, s) => Math.max(m, WORTH[s.type] ?? 2), 0) || 5 }));
    for (const c of g.camps) if (this.spotted.has(c)) spots.push({ x: c.x / CELL, y: c.y / CELL, worth: 14 }); // a $1,500 bounty
    const pick = spots.map((s) => ({ ...s, need: Math.ceil(Math.max(8, 4 + this.danger(s.x, s.y) * 1.5) * (this.clearBoost.get(`${s.x | 0},${s.y | 0}`) ?? 1)), score: s.worth / (1 + dm.hypot(s.x - hx, s.y - hy) / 40) })).filter((x) => x.need <= ground.length).sort((a, b) => b.score - a.score)[0];
    if (!pick) return;
    const dist = (u: any) => dm.hypot(u.x / CELL - pick.x, u.y / CELL - pick.y) + (this.guards.has(u) ? 1e4 : 0); // the nearest go, posted guards last
    const squad = ground.sort((a, b) => dist(a) - dist(b)).slice(0, pick.need + 2);
    for (const u of squad) { this.raiders.add(u); this.guards.delete(u); }
    g.orderUnits(squad, pick.x * CELL, pick.y * CELL, true, true);
    const far = Math.max(...squad.map((u) => dm.hypot(u.x / CELL - pick.x, u.y / CELL - pick.y) * CELL / u.def.speed)); // seconds for the slowest to walk there in a straight line
    this.clearing = { units: squad, n0: squad.length, x: pick.x, y: pick.y, until: this.t + far * 1.5 + 120 }; // time to get there (roads wind), then two minutes to finish the job
  }
  // Bridges: the better players drop one under an enemy force crossing it (only what they can see),
  // and every level rebuilds a fallen bridge near its own ground when it can spare the money.
  private bridges(idle: any[]) {
    const g = this.g;
    if (this.cfg.anticipate) for (const b of g.blds) {
      if (b.type !== 'bridge' || b.team !== 2 || b.rise < 1 || b.dying >= 0) continue;
      let value = 0; const [bx, by] = g.posOf(b);
      for (const u of g.units) if (u.def.weapon && !u.def.air && u.x > (b.cx - 1) * CELL && u.x < (b.cx + b.w + 1) * CELL && u.y > (b.cy - 1) * CELL && u.y < (b.cy + b.h + 1) * CELL) value += u.team === this.me ? -300 : this.rival(u.team) && g.seenBy(this.me, u.x, u.y) ? 150 : 0;
      if (value < 900 || g.units.some((u: any) => u.team === this.me && u.target === b)) continue; // (one squad at a time)
      const squad = idle.filter((u) => !u.def.air && blasts(u) && !this.raiders.has(u) && dm.hypot(u.x - bx, u.y - by) < 25 * CELL).slice(0, 8);
      for (const u of squad) { this.raiders.add(u); u.target = b; u.forced = true; u.amove = false; u.goal = null; u.path = []; }
    }
    if (g.prods[this.me].credits < 2500) return;
    for (const f of g.fallen) {
      if (g.blds.some((b) => b.type === 'bridge' && b.cx === f.cx && b.cy === f.cy)) continue;
      if (!g.blds.some((b) => b.team === this.me && b.dying < 0 && dm.hypot(b.cx - f.cx, b.cy - f.cy) < 35)) continue;
      const crew = g.builders(this.me).filter((u) => !u.buildSite).slice(0, 1);
      if (crew.length) { g.rebuildBridge(f, this.me, crew); return; }
    }
  }

  // The best spot for a new heart: a ring out from one of its hearts, where it would claim the
  // most unowned land and the most worth having (sites, oil, scrap), away from danger and the enemy's base.
  private frontier(): [number, number] | null {
    const g = this.g, t = g.terrain, own = g.territory.owner, [ex, ey] = t.bases[g.baseOf(this.foe)];
    const hubs = g.blds.filter((b) => b.team === this.me && b.type === 'fieldCommand' && b.dying < 0);
    if (!hubs.length) return null;
    let best: [number, number] | null = null, bs = 0;
    for (let k = 0; k < 160; k++) {
      const h = hubs[(Math.random() * hubs.length) | 0], a = Math.random() * Math.PI * 2, r = 20 + Math.random() * 14;
      const x = Math.round(h.cx + 1 + dm.cos(a) * r), y = Math.round(h.cy + 1 + dm.sin(a) * r);
      if (t.edge(x, y) < 5 || hubs.some((o) => dm.hypot(o.cx - x, o.cy - y) < 18)) continue;
      let fresh = 0;
      for (let dy = -12; dy <= 12; dy += 3) for (let dx = -12; dx <= 12; dx += 3) { const i = t.idx(Math.min(N - 1, Math.max(0, x + dx)), Math.min(N - 1, Math.max(0, y + dy))); if (own[i] === -1 && t.type[i] !== T.WATER) fresh++; }
      let prize = t.scrap[t.idx(x, y)] ? 0.5 : 0;
      for (const b of g.blds) if (g.isCapturable(b) && b.team !== this.me && dm.hypot(b.cx - x, b.cy - y) < 14) prize += 1.5;
      for (const b of g.blds) if (b.team === this.me && !g.territory.linked.has(b) && dm.hypot(b.cx - x, b.cy - y) < 14) prize += 1; // brings its stray buildings home
      for (const o of t.oil) if (!o.tapped && dm.hypot(o.cx - x, o.cy - y) < 14) prize += 1.5;
      const score = fresh * 0.12 + prize - this.danger(x, y) * 2 - (dm.hypot(ex - x, ey - y) < 35 ? 5 : 0);
      if (score > bs) { bs = score; best = [x, y]; }
    }
    return best;
  }

  // What to build: answers to what it has seen first, then the plan, then the basics.
  private wants(): [string, number][] {
    const i = this.intel, min = this.t / 60, out: [string, number][] = [];
    if (i.strike) out.push(['radar', 1], ['flakTower', 3]);
    if (i.air > 0.5) out.push(['flakTower', Math.min(8, Math.max(1 + Math.ceil(i.air / 2), (this.g.nations(this.me) ? Math.ceil(this.count('fieldCommand') / 2) : this.count('scrapyard')) + 1))]); // any aircraft seen: flak goes up, one by each scrapyard (the Plains Nations dig no gold: one for every two camps. Counting the scrapyards they can't build as plenty, it put up eight)
    for (const [k, n, at] of this.doc.wants) if (min >= at) out.push([k, n]);
    for (const [k, n, at] of ESCALATE) if (min >= at && (k !== 'empCannon' || this.cfg.tactics)) out.push([k, n]); // (and in nextStructure, ahead of more factories and towers)
    if (min > 32) out.push(['provingGround', 2]); // and escalates again
    return [...out, ...(this.cfg.lean ? CORE.filter(([k]) => !LEAN.has(k)) : CORE)];
  }

  private nextStructure(): BuildDef | null {
    const g = this.g, pw = g.powers[this.me];
    if (g.lastStand.has(this.me) && !this.count('fieldCommand')) return this.D.fieldCommand; // a last stand: a new heart before anything else
    if (!g.nations(this.me) && pw.made - pw.used < 40) return g.owns('workshop', this.me) && this.count('generator') >= 8 && g.prods[this.me].credits > 3000 ? this.D.reactor : this.D.generator;
    // power as needed, not spare: generators early; reactors once it's big and can afford them (cheaper to run)
    if (!this.count('fieldCommand') && this.count('barracks') && g.prods[this.me].credits > 1200) return this.D.fieldCommand;
    const [hx, hy] = this.home();
    if (g.terrain.oil.some((o) => o.found && !o.tapped && dm.hypot(o.cx - hx, o.cy - hy) < 30)) return this.D.derrick;
    const cash = g.prods[this.me].credits;
    { // the plan's milestones (and a long game's escalation) come before more factories and towers, or a busy, growing empire never gets round to them
      const min = this.t / 60, due: [string, number, number][] = [...this.doc.wants.filter(([, , at]) => min >= at), ...ESCALATE.filter(([k, , at]) => min >= at && (k !== 'empCannon' || this.cfg.tactics))];
      for (const [k, n] of due) {
        if (this.count(k) >= n || cash < this.D[k].cost * 0.4) continue;
        const d = this.D[k]; if (this.needs(d.key).every((x) => g.owns(x, this.me))) return d;
        const miss = this.needs(d.key).find((x) => !g.owns(x, this.me) && !this.count(x)); if (miss) return this.D[miss];
      }
    }
    { // factories keep pace with the empire: about one more for each hub, so a bigger empire fields a bigger army
      const hubs = this.have('fieldCommand'), F: [string, number][] = [['depot', 1], ['barracks', 0.6 * this.doc.foot], ['workshop', 0.25], ...(this.plan === 'air' ? [['airfield', 0.6] as [string, number]] : [])]; // (its plan's factories: fewer barracks for fewer soldiers, airfields for air power)
      const f = F.filter(([k]) => this.needs(k).every((n) => g.owns(n, this.me))).sort((a, b) => this.count(a[0]) / a[1] - this.count(b[0]) / b[1])[0];
      if (f && hubs >= 3 && cash > this.D[f[0]].cost && this.have('depot') + this.have('barracks') + this.have('workshop') + (this.plan === 'air' ? this.have('airfield') : 0) < 1 + hubs) return this.D[f[0]]; // only once it has spread out: early on, money buildings come first
    }
    if (cash > 1500 && g.owns('barracks', this.me) && !g.nations(this.me)) { // each hub holds its ground (the Plains Nations build no forts): a line of the right towers facing the enemy
      const h = this.weakHub();
      if (h) {
        this.fortifyAt = h;
        const i = this.intel, n = this.defenceAt(h);
        const pick = i.air > 2 && n % 4 === 3 ? 'flakTower' : n % 2 || (i.heavies >= 3 && n % 4 === 2) ? 'emplacement' : 'guardTower'; // heavy armour seen: more emplacements
        const d = this.D[pick]; if (this.needs(d.key).every((k) => g.owns(k, this.me))) return d;
        if (this.needs('guardTower').every((k) => g.owns(k, this.me)) && !g.barred('guardTower', this.me)) return this.D.guardTower;
      }
    }
    if (cash > 4000) { // money truly piling up: more factories, so it turns into army (below that, the factories it has are kept busy)
      const F: [string, number][] = [['depot', 1], ['barracks', 0.7 * this.doc.foot], ['airfield', this.plan === 'air' ? 0.8 : 0.35], ['workshop', 0.3]];
      const f = F.filter(([k]) => this.needs(k).every((n) => g.owns(n, this.me))).sort((a, b) => this.count(a[0]) / a[1] - this.count(b[0]) / b[1])[0];
      if (f && this.count(f[0]) < 3 + Math.floor(cash / 4000)) return this.D[f[0]];
    }
    for (const [key, n] of this.wants()) {
      const d = this.D[key];
      if ((key === 'guardTower' || key === 'emplacement') && n > this.cfg.towers + (this.t > 900 ? 1 : 0)) continue;
      if (this.count(key) >= n) continue;
      if (this.needs(d.key).every((k) => g.owns(k, this.me))) return d;
      // can't yet? build what it needs first
      const missing = this.needs(d.key).find((k) => !g.owns(k, this.me) && !this.count(k));
      if (missing && this.needs(missing).every((k) => g.owns(k, this.me))) return this.D[missing];
    }
    if (g.prods[this.me].credits < (this.stance === 'hold' ? 1500 : 3000)) return null; // (AUTOPILOT: building up, it spreads sooner)
    const SPRAWL: [string, number][] = [['barracks', 0.6], ['depot', 0.5], ['guardTower', 1], ['emplacement', 1], ['flakTower', 0.8], ['scrapyard', 0.5], ['workshop', 0.25], ['airfield', 0.3], ['radar', 0.2]];
    const pick = SPRAWL.filter(([k]) => this.needs(k).every((n) => g.owns(n, this.me))).sort((a, b) => this.count(a[0]) / a[1] - this.count(b[0]) / b[1])[0];
    return pick ? this.D[pick[0]] : null;
  }

  // Where to put it: defences lean toward the enemy, scrapyards go out to untouched scrap, the rest spread around home.
  private place(d: BuildDef): boolean {
    const g = this.g, [hx, hy] = this.home();
    if (d.key === 'derrick') {
      const o = g.terrain.oil.filter((x) => x.found && !x.tapped && !g.blds.some((b) => b.dying < 0 && b.cx < x.cx + 1 && b.cx + b.w > x.cx - 1 && b.cy < x.cy + 1 && b.cy + b.h > x.cy - 1)).sort((a, b) => dm.hypot(a.cx - hx, a.cy - hy) - dm.hypot(b.cx - hx, b.cy - hy))[0];
      if (!o) return false;
      g.tapSeep(o, this.me);
      return true;
    }
    const [px, py] = g.terrain.bases[g.baseOf(this.foe)], toward = dm.atan2(py - hy, px - hx);
    const defence = DEFENCES.includes(d.key);
    if (d.key === 'flakTower') { // flak guards the economy first: the scrapyard with least flak nearby
      const yard = g.blds.filter((b) => b.team === this.me && b.type === 'scrapyard' && b.dying < 0).sort((a, b) => this.flakNear(a) - this.flakNear(b))[0];
      if (yard && this.flakNear(yard) === 0) for (let k = 0; k < 6; k++) { const a = Math.random() * Math.PI * 2; if (g.autoPlace('flakTower', this.me, Math.round(yard.cx + 1 + dm.cos(a) * 4), Math.round(yard.cy + 1 + dm.sin(a) * 4), true)) { g.startSite(g.blds[g.blds.length - 1]); return true; } }
    }
    const size = g.blds.filter((b) => b.team === this.me && b.max > 0).length;
    if (d.key === 'scrapyard' && this.count('scrapyard') >= 1) {
      const t = g.terrain; let best: [number, number] | null = null, bd = 1e9;
      for (let y = 0; y < N; y += 2) for (let x = 0; x < N; x += 2) {
        const dd = dm.hypot(x - hx, y - hy);
        if (t.scrap[t.idx(x, y)] > 200 && dd > 10 && dd < (this.t > 900 ? PLAY * 0.4 : 45) && dd < bd && !g.blds.some((b) => b.type === 'scrapyard' && dm.hypot(b.cx - x, b.cy - y) < 10)) { bd = dd; best = [x, y]; }
      }
      if (best && g.autoPlace('scrapyard', this.me, best[0], best[1] - 3, true)) { g.startSite(g.blds[g.blds.length - 1]); return true; }
    }
    if (defence && this.fortifyAt && !this.fortifyAt.gone) { // the hub's defensive line: evenly along an arc facing the enemy
      const h = this.fortifyAt, n = this.defenceAt(h), face = dm.atan2(py - h.cy, px - h.cx); this.fortifyAt = null;
      for (let k = 0; k < 4; k++) {
        const a = face + [0, -0.45, 0.45, -0.9, 0.9, -0.22, 0.22, -0.67, 0.67][(n + k) % 9];
        if (g.autoPlace(d.key, this.me, Math.round(h.cx + 1 + dm.cos(a) * 9), Math.round(h.cy + 1 + dm.sin(a) * 9), true)) { g.startSite(g.blds[g.blds.length - 1]); return true; }
      }
    }
    const hearts = g.blds.filter((b) => b.team === this.me && b.type === 'fieldCommand' && b.rise >= 1 && b.dying < 0);
    const around = (h: any) => g.blds.filter((b) => b.team === this.me && b.max > 0 && dm.hypot(b.cx - h.cx, b.cy - h.cy) < 12).length;
    const hub = hearts.sort((a, b) => around(a) - around(b))[0]; // the emptiest heart gets the next building
    const [cx, cy] = hub ? [hub.cx + 1, hub.cy + 1] : [hx, hy], local = hub ? around(hub) * 1.5 : size;
    const face = defence ? dm.atan2(py - cy, px - cx) : toward;
    if (this.bridgeTo && !defence) { // into the gap: a few squares out from the linked building nearest the cut-off one, toward it
      const f = this.bridgeTo, fx = f.cx + f.w / 2, fy = f.cy + f.h / 2;
      const from = g.blds.filter((b) => b.team === this.me && b.dying < 0 && g.territory.linked.has(b)).sort((a, b) => dm.hypot(a.cx - fx, a.cy - fy) - dm.hypot(b.cx - fx, b.cy - fy))[0];
      if (from) {
        const ox = from.cx + from.w / 2, oy = from.cy + from.h / 2, a0 = dm.atan2(fy - oy, fx - ox), r = Math.max(from.w, from.h) / 2 + 3 + (d.w ?? 2) / 2;
        for (const da of [0, 0.4, -0.4, 0.8, -0.8]) if (g.autoPlace(d.key, this.me, Math.round(ox + dm.cos(a0 + da) * r - (d.w ?? 2) / 2), Math.round(oy + dm.sin(a0 + da) * r - (d.h ?? 2) / 2), true)) { g.startSite(g.blds[g.blds.length - 1]); return true; }
      }
    }
    if (hub && !defence) { // round the emptiest hub, nearest first
      for (const r of [0, 6, 9, 12]) for (let k = 0; k < (r ? 8 : 1); k++) {
        const a = (k / 8) * Math.PI * 2 + r;
        if (g.autoPlace(d.key, this.me, Math.round(cx - (d.w ?? 2) / 2 + dm.cos(a) * r), Math.round(cy - (d.h ?? 2) / 2 + dm.sin(a) * r), true)) { g.startSite(g.blds[g.blds.length - 1]); return true; }
      }
    }
    for (let k = 0; k < 6; k++) {
      const a = defence ? face + (Math.random() - 0.5) * 1.6 : Math.random() * Math.PI * 2;
      const r = (defence ? 6 + Math.random() * 3 : 3 + Math.random() * 5) + local * 0.35 + this.placeFails * 1.5;
      if (g.autoPlace(d.key, this.me, Math.round(cx + dm.cos(a) * r), Math.round(cy + dm.sin(a) * r), true)) { g.startSite(g.blds[g.blds.length - 1]); return true; }
    }
    return false;
  }

  private flakNear(b: { cx: number; cy: number }) { return this.g.blds.filter((o) => o.team === this.me && o.type === 'flakTower' && dm.hypot(o.cx - b.cx, o.cy - b.cy) < 8).length; }
  // How well defended is a spot? (Defences and armed units within six cells.)
  private danger(x: number, y: number, air = false) {
    const g = this.g; let d = 0;
    g.bldsNear(x * CELL, y * CELL, 8 * CELL, (b) => { if (this.enemy(b.team) && b.dying < 0 && dm.hypot(b.cx - x, b.cy - y) < 6 && (this.known.has(b) || this.spotted.has(b))) d += air ? (b.type === 'flakTower' ? 3 : 0) : DEFENCES.includes(b.type) ? 2 : 0; }); // only what's nearby (the grids)
    g.near(x * CELL, y * CELL, 6 * CELL, (u) => { if (this.enemy(u.team) && u.def.weapon && dm.hypot(u.x / CELL - x, u.y / CELL - y) < 6 && g.seenBy(this.me, u.x, u.y) && !g.hid(u, this.me)) d += air ? (u.type === 'quad' || u.type === 'rocket' ? 1.5 : 0) : u.def.vehicle ? 1 : 0.4; });
    return d; // only what its side has seen, like a player
  }

  private military() {
    const g = this.g, [hx, hy] = this.home();
    const army = g.units.filter((u) => u.team === this.me && u.def.weapon && !u.enter);
    // A unit with nothing left to do is nobody's raider: a demolition squad whose bridge is down, a wave
    // that ended. (Left marked, it was never given another order: heavy units stood idle for fifteen minutes.)
    const busy = new Set([...(this.wave?.units ?? []), ...(this.clearing?.units ?? []), ...(this.raid?.units ?? [])]);
    for (const u of this.raiders) if (u.gone || (!busy.has(u) && !u.goal && !u.path.length && !u.target)) this.raiders.delete(u);
    for (const u of this.told) if (u.gone || (!u.goal && !u.path.length && !u.target && !u.ride)) this.told.delete(u); // (done with your order: back in its hands)
    this.aim(army);
    const idle = army.filter((u) => !u.goal && !u.path.length && !u.ride && !this.told.has(u) && !(u.forced && !this.aimed.has(u)) && !this.raiders.has(u)); // (a soldier riding a vehicle has no destination of its own, but isn't idle: AUTOPILOT took yours off their march)
    // defend with the units at home; an attack under way keeps going
    const homeGuard = army.filter((u) => !this.raiders.has(u) && !this.told.has(u) && dm.hypot(u.x / CELL - hx, u.y / CELL - hy) < 30); // (not one you've given an order: AUTOPILOT)
    const intruder = g.units.find((u) => this.enemy(u.team) && dm.hypot(u.x / CELL - hx, u.y / CELL - hy) < 15);
    if (intruder) g.orderUnits(homeGuard.filter((u) => !u.target), intruder.x, intruder.y, true);
    // An enemy force sighted near one of its hubs: the troops standing there charge it together. Troops standing still lose
    // badly to troops on the move (staged clashes of equal armies: the side that waited lost 8 times in 8, and even
    // charging once they were 14 squares off lost 6 in 8), and standing about, each goes out to meet them on its own.
    if (this.cfg.tactics) for (const h of g.blds) {
      if (h.team !== this.me || h.type !== 'fieldCommand' || h.dying >= 0) continue;
      const [bx, by] = g.posOf(h), s = this.sighted(bx, by, 18); if (!s) continue;
      const crew = idle.filter((u) => !u.def.air && u.type !== 'scout' && !WEAPONS[u.def.weapon].airOnly && dm.hypot(u.x - bx, u.y - by) < 25 * CELL);
      if (crew.length) g.orderUnits(crew, s[0], s[1], true, true);
    }
    // and anywhere else: its troops standing about (a wave at a fallen target, a squad at a site) charge an enemy force that comes near, together
    if (this.cfg.tactics) {
      const still = army.filter((u) => !u.goal && !u.path.length && !u.def.air && !u.ride && !u.enter && !u.fallBack && !u.scouting && !this.told.has(u) && !(u.forced && !this.aimed.has(u)) && u.type !== 'scout' && u.type !== 'builder' && u.type !== 'harvester' && !WEAPONS[u.def.weapon].airOnly);
      const done = new Set<any>();
      for (const u of still) {
        if (done.has(u)) continue;
        const s = this.sighted(u.x, u.y, 12, 200); if (!s) continue;
        const crew = still.filter((o) => !done.has(o) && dm.hypot(o.x - u.x, o.y - u.y) < 10 * CELL);
        for (const o of crew) done.add(o);
        g.orderUnits(crew, s[0], s[1], true, true);
      }
    }
    if (this.stance === 'hold') this.guardLand(idle);
    // a hub or held site under attack calls for help: the idle troops within reach go to it
    if (this.cfg.tactics && this.t >= this.nextHelp) {
      this.nextHelp = this.t + 5;
      let worst: any = null, most = 0;
      for (const b of g.blds) {
        if (b.team !== this.me || b.dying >= 0 || (b.type !== 'fieldCommand' && !g.isCapturable(b))) continue;
        let n = 0; g.near((b.cx + 1) * CELL, (b.cy + 1) * CELL, 12 * CELL, (u: any) => { if (this.enemy(u.team) && u.def.weapon && !u.def.air && !g.hid(u, this.me)) n++; });
        if (n > most) { most = n; worst = b; }
      }
      if (worst && most >= 6) {
        const [bx, by] = g.posOf(worst);
        const help = idle.filter((u) => !this.guards.has(u) && !u.def.air && u.type !== 'scout' && dm.hypot(u.x - bx, u.y - by) < 50 * CELL).slice(0, most * 2);
        if (help.length) g.orderUnits(help, bx, by, true, true);
      }
    }
    this.orbitalStrike();
    this.empStrike();
    if (g.R.auto && g.general !== this) this.callIns();
    this.airRaid(idle);
    this.riderRaid(idle);
    // capture squads: the best sites anywhere on the map, worth against distance and danger, as many at once as it has
    // soldiers spare. The first one through the door takes a site, so a quiet empty one gets a lone soldier; one the
    // enemy holds or watches gets three. (Three to every site left two of them standing at the door: it took a site
    // every minute and a half and never got round to the bunkers.)
    if (this.cfg.capture) {
      const spare = idle.filter((u) => u.type === 'rifle' || u.type === 'grenadier');
      const going = new Set(g.units.filter((u) => u.team === this.me && u.enter && u.goal).map((u) => u.enter)); // sites with an errand under way
      let missions = going.size;
      const sites = g.blds.filter((b) => g.isCapturable(b) && (b.team === 2 || this.enemy(b.team)) && b.garrison === 0 && !going.has(b))
        .map((b) => { const risk = this.danger(b.cx, b.cy); return { b, n: risk > 0 || b.team !== 2 ? 3 : 1, score: (WORTH[b.type] ?? 2) / (1 + dm.hypot(b.cx - hx, b.cy - hy) / 50) - risk * 0.6 }; })
        .filter((s) => s.score > 0.5).sort((a, b) => b.score - a.score);
      for (const s of sites) {
        if (missions >= this.cfg.missions || spare.length < 3) break; // (sixteen errands at once on normal, counted by site: a walk across the map takes minutes. A few stay home)
        const [sx, sy] = g.posOf(s.b);
        spare.sort((a, b) => dm.hypot(a.x - sx, a.y - sy) - dm.hypot(b.x - sx, b.y - sy)); // the nearest go
        for (const u of spare.splice(0, s.n)) g.sendIn(u, s.b);
        missions++;
      }
    }
    // fast units go after supply crates and abandoned machines out on the map (everyone knows the first
    // crates fall round the middle, so those are worth the long drive)
    const runners = idle.filter((u) => u.type === 'tank' || u.type === 'scout').slice(0, 2);
    const middle = (x: number, y: number) => dm.hypot(x / CELL - N / 2, y / CELL - N / 2) < 45;
    for (const u of runners) {
      const prizes: [number, number][] = [...g.crates.filter((c) => g.seenBy(this.me, c.x, c.y) || middle(c.x, c.y) || dm.hypot(c.x / CELL - hx, c.y / CELL - hy) < 40).map((c) => [c.x, c.y] as [number, number]),
        ...[...this.spotted].filter((d) => 'def' in d).map((d) => [d.x, d.y] as [number, number])]; // only abandoned machines its side has seen
      const best = prizes.filter(([x, y]) => this.danger(x / CELL, y / CELL) < 2).sort((a, b) => dm.hypot(a[0] - u.x, a[1] - u.y) - dm.hypot(b[0] - u.x, b[1] - u.y))[0];
      if (best && (middle(best[0], best[1]) || dm.hypot(best[0] - u.x, best[1] - u.y) < 70 * CELL)) g.orderUnits([u], best[0], best[1], true); // attack-move: whoever else came for it gets a fight
    }
    // scouting: buggies run into enemy country to find what to hit (it may strike oil on the way).
    // The better players scout more.
    if (this.t > this.nextScout) {
      this.nextScout = this.t + (this.cfg.anticipate ? 45 : 90);
      for (const u of idle.filter((u) => u.type === 'scout')) { // a point deep in their half, towards their base
        const [ex, ey] = g.terrain.bases[g.baseOf(this.foe)], a = dm.atan2(ey - hy, ex - hx) + (Math.random() - 0.5) * 1.2, d = dm.hypot(ex - hx, ey - hy) * (0.6 + Math.random() * 0.45);
        g.orderUnits([u], Math.max(2, Math.min(N - 2, hx + dm.cos(a) * d)) * CELL, Math.max(2, Math.min(N - 2, hy + dm.sin(a) * d)) * CELL, false);
      }
    }
    // a supply drop announced: a strong force races for it (your general waits for your word in AUTOPILOT)
    const drop = g.prize;
    if (drop && this.g.general !== this && this.prizeFor !== drop.at && this.cfg.capture) { // (it asked whether it was side 0, so a computer playing blue in a test never went for a drop)
      const go = idle.filter((u) => !u.def.air && u.type !== 'builder' && !this.guards.has(u)).sort((a, b) => dm.hypot(a.x - drop.x, a.y - drop.y) - dm.hypot(b.x - drop.x, b.y - drop.y)).slice(0, 12);
      if (go.length >= 4) this.prizeFor = drop.at; // (too few free: it looks again next thought)
      for (const u of go) this.raiders.add(u);
      g.orderUnits(go, drop.x, drop.y, true, true);
    }
    this.clearMarauders(idle);
    if (this.t >= (this.nextBridge ?? 0)) { this.nextBridge = this.t + 8; this.bridges(idle); }
    // standing guards: idle units hold the hearts and sites nearest the enemy, up to four on each
    const [ex, ey] = g.terrain.bases[g.baseOf(this.foe)];
    const posts = g.blds.filter((b) => b.team === this.me && b.dying < 0 && (b.type === 'fieldCommand' || g.isCapturable(b))).sort((a, b) => dm.hypot(a.cx - ex, a.cy - ey) - dm.hypot(b.cx - ex, b.cy - ey)).slice(0, 6);
    const posted = g.units.filter((u) => u.team === this.me && this.guards.has(u) && !this.raiders.has(u)).length;
    if (posts.length > 1 && posted < posts.length * 4) { // four on each post, counting those on their way
      const free = idle.filter((u) => !u.def.air && u.type !== 'scout' && posts.every((b) => dm.hypot(u.x / CELL - b.cx, u.y / CELL - b.cy) > 10));
      for (const b of posts) {
        if (!free.length) break;
        let guards = 0; g.near((b.cx + 1) * CELL, (b.cy + 1) * CELL, 8 * CELL, (u: any) => { if (u.team === this.me && u.def.weapon) guards++; });
        if (guards < 4) {
          const u = free.shift(), a = dm.atan2(ey - b.cy, ex - b.cx);
          let px = Math.round(b.cx + 1 + dm.cos(a) * 4), py = Math.round(b.cy + 1 + dm.sin(a) * 4);
          if (CAMO.includes(u.type)) { const t = g.terrain; let bd = 99; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = px + dx, y = py + dy; if (t.inside(x, y) && t.forest[t.idx(x, y)] && dm.hypot(dx, dy) < bd) { bd = dm.hypot(dx, dy); px = x; py = y; } } } // foot soldiers and field guns wait in the trees: an ambush
          g.orderUnits([u], (px + 0.5) * CELL, (py + 0.5) * CELL, true); this.guards.add(u);
        }
      }
    }
    this.runWave(idle);
  }

  // Target choice: each of its fighters in a fight shoots what its gun hurts most for the price, not just the nearest (a
  // rifleman's bullets barely scratch a tank, and a rocket is wasted on a rifleman). Only what's already in reach: it never
  // drags a unit out of its place to chase, and never touches a unit you've given an order (AUTOPILOT).
  private aimed = new Set<any>();
  private aim(army: any[]) {
    const g = this.g;
    for (const u of this.aimed) if (u.gone || !u.forced || !u.target || !g.alive(u.target)) this.aimed.delete(u);
    for (const u of army) {
      if (u.def.air || u.ride || u.fallBack || u.scouting || u.enter || u.stun > g.time || this.told.has(u)) continue;
      if ((u.forced && !this.aimed.has(u) && u.target && g.isUnit(u.target)) || (u.goal && !u.amove)) continue; // sent at a unit on purpose, or on a plain move (one sent at a building turns on the troops shooting it: it used to keep pounding the wall while they cut it down)
      const w = WEAPONS[u.def.weapon]; if (!w || w.airOnly || w.drones) continue;
      let best: any = null, bs = 0;
      g.near(u.x, u.y, w.range + 24, (o: any) => {
        if (!this.enemy(o.team) || o.hp <= 0 || !g.canHit(w, o) || g.hid(o, this.me)) return;
        const d = g.reach(u.x, u.y, o); if (d > w.range || d < (w.min ?? 0)) return;
        const dmg = w.dmg[g.armourOf(o)] ?? 0; if (dmg <= 0) return;
        const s = (Math.min(dmg, o.hp) / o.def.hp) * g.costOf(o.type, o.team) * (o.def.weapon ? 1 : 0.3); // the worth each shot takes off (finishing one off counts in full; unarmed ones last)
        if (s > bs) { bs = s; best = o; }
      });
      if (best) { if (best !== u.target) { u.target = best; u.forced = true; this.aimed.add(u); } }
      else if (this.aimed.has(u)) { u.forced = false; u.target = null; this.aimed.delete(u); }
    }
  }

  // AUTOPILOT, building up: the army guards all the land its side holds and its builders, not just the headquarters. Enemy
  // troops seen there are met by the nearest free troops, enough to beat them (half as strong again, counting by price). Left to the home
  // guard alone, the enemy picked off every outlying scrapyard and hub while hundreds of troops stood at home.
  private nextLand = 0;
  private guardLand(idle: any[]) {
    const g = this.g, t = g.terrain, own = g.territory.owner;
    if (this.t < this.nextLand) return;
    this.nextLand = this.t + 3;
    const crew = g.builders(this.me), near = (u: any) => own[t.idx(t.cellOf(u.x), t.cellOf(u.y))] === this.me || crew.some((b) => dm.hypot(b.x - u.x, b.y - u.y) < 8 * CELL); // its land, and its builders out past the edge
    const left = new Set(g.units.filter((u) => this.enemy(u.team) && u.def.weapon && !u.def.air && u.hp > 0 && near(u) && g.seenBy(this.me, u.x, u.y) && !g.hid(u, this.me)));
    let free = idle.filter((u) => !u.def.air && u.type !== 'scout' && !this.guards.has(u) && !WEAPONS[u.def.weapon].airOnly);
    const worth = (us: any[]) => us.reduce((s, u) => s + g.costOf(u.type, u.team), 0);
    for (let k = 0; k < 4 && left.size && free.length; k++) { // up to four groups of intruders at a time
      const a: any = left.values().next().value, group = [...left].filter((u) => dm.hypot(u.x - a.x, u.y - a.y) < 10 * CELL);
      for (const u of group) left.delete(u);
      const x = group.reduce((s, u) => s + u.x, 0) / group.length, y = group.reduce((s, u) => s + u.y, 0) / group.length;
      const there = g.units.filter((u) => u.team === this.me && u.def.weapon && !u.def.air && (dm.hypot(u.x - x, u.y - y) < 12 * CELL || (u.goal && dm.hypot(u.goal[0] - x, u.goal[1] - y) < 8 * CELL))); // already there, or on the way
      let need = worth(group) * 1.5 - worth(there);
      if (need <= 0) continue;
      const squad: any[] = [];
      for (const u of free.sort((p, q) => dm.hypot(p.x - x, p.y - y) - dm.hypot(q.x - x, q.y - y))) { if (need <= 0) break; squad.push(u); need -= g.costOf(u.type, u.team); }
      for (const u of squad) this.raiders.add(u);
      g.orderUnits(squad, x, y, true, true);
      free = free.filter((u) => !squad.includes(u));
    }
  }

  // The main army: wait until it's big enough, gather at a staging point short of the target,
  // strike together, and pull back to repair if it's losing.
  private runWave(idle: any[]) {
    const g = this.g, [hx, hy] = this.home(), hp0Worth = (us: any[]) => us.reduce((n, u) => n + g.costOf(u.type, u.team), 0);
    if (this.wave) {
      const w = this.wave; w.units = w.units.filter((u) => !u.gone);
      if (this.strikeAt) { w.target = this.strikeAt; this.strikeAt = null; if (w.state === 'attack') g.orderUnits(w.units, w.target[0], w.target[1], true, true); } // (AUTOPILOT: your call turns the wave under way; it waited for the wave to end)
      const hp = w.units.reduce((s, u) => s + u.hp, 0);
      if (!w.units.length) { this.wave = null; return; }
      if (w.state === 'gather') {
        const groups = w.groups ?? [{ units: w.units, stage: w.stage }];
        const ready = groups.every((gp) => { const live = gp.units.filter((u) => !u.gone); return !live.length || live.filter((u) => dm.hypot(u.x - gp.stage[0], u.y - gp.stage[1]) < 8 * CELL).length >= live.length * 0.7; });
        { // troops that come free while it gathers join it at the staging point, so it goes in as one (they used to wait at home for the next wave)
          const late = idle.filter((u) => !u.def.air && u.type !== 'scout' && !this.guards.has(u) && !this.raiders.has(u));
          if (late.length) { for (const u of late) { this.raiders.add(u); w.units.push(u); } g.orderUnits(late, groups[0].stage[0], groups[0].stage[1], true, true); } // (not counted in whether it's ready: it doesn't wait for them)
        }
        if (this.cfg.tactics) { // an enemy force comes at it while it gathers: it goes in now, at them (standing, it would lose the clash)
          let cx = 0, cy = 0; for (const u of w.units) { cx += u.x; cy += u.y; }
          const s = this.sighted(cx / w.units.length, cy / w.units.length, 16, 0); if (s && s[2] > hp0Worth(w.units) * 0.2) { w.target = [s[0], s[1]]; w.until = this.t; }
        }
        if (ready || this.t > w.until) {
          w.state = 'attack'; w.hp0 = hp; w.n0 = w.units.length;
          for (const gp of groups) g.orderUnits(gp.units.filter((u) => !u.gone), w.target[0], w.target[1], true, true); // all at once, from every side
          const late = w.units.filter((u) => !groups.some((gp) => gp.units.includes(u)) && !(w.guns ?? []).includes(u)); if (late.length) g.orderUnits(late, w.target[0], w.target[1], true, true);
          const guns = (w.guns ?? []).filter((u) => !u.gone); if (guns.length) { const [tx, ty] = w.target, gx = guns[0].x, gy = guns[0].y, d = dm.hypot(tx - gx, ty - gy) || 1, r = 12 * CELL; g.orderUnits(guns, tx + ((gx - tx) / d) * r, ty + ((gy - ty) / d) * r, true, true); } // in range, not in the brawl
          if (this.foe === 0) g.warn('Enemy forces advancing on your base!', w.target);
          else if (g.friendly(this.foe)) g.warn('Enemy forces moving on our ally!', w.target);
        }
        return;
      }
      const fresh = this.cfg.tactics ? idle.filter((u) => !u.goal && !u.def.air && !this.raiders.has(u) && !this.guards.has(u) && u.def.weapon && u.type !== 'scout') : [];
      const worth = (us: any[]) => us.reduce((s, u) => s + g.costOf(u.type, u.team) * (1 + u.rank * 0.2), 0), mineNow = worth(w.units), them = fresh.length ? this.odds(w) * mineNow : 0;
      if (fresh.length >= Math.max(8, (w.n0 ?? 0) * 0.25) && (hp > w.hp0 * 0.55 || them < (mineNow + worth(fresh)) * 0.9)) { // (or worn down, but the fresh troops turn the fight its way: they used to stand at home while the wave bled) // reinforcements stream out to a fight that's going well, instead of idling at home
        for (const u of fresh) { this.raiders.add(u); w.units.push(u); }
        w.hp0 += fresh.reduce((s, u) => s + u.hp, 0); g.orderUnits(fresh, w.target[0], w.target[1], true, true);
      }
      { // stragglers (slow, blocked, or whose route ran out) are sent on to the fight, each at most every 20 seconds, instead of standing where they stopped
        const lag = w.units.filter((u) => !u.goal && !u.path.length && !u.target && !u.ride && !u.gather && this.t > (u.resent ?? 0) && dm.hypot(u.x - w.target[0], u.y - w.target[1]) > 16 * CELL);
        if (lag.length) { for (const u of lag) u.resent = this.t + 20; g.orderUnits(lag, w.target[0], w.target[1], true, true); }
      }
      const seasoned = w.units.filter((u) => u.rank).length / w.units.length; // a wave of veterans is worth pulling out sooner
      if (hp < w.hp0 * this.cfg.retreat * (this.ahead() ? 0.5 : 1) || (this.cfg.tactics && hp < w.hp0 * (0.85 + seasoned * 0.1) && this.odds(w) > 1.3)) { // (or hurt and clearly outmatched where it stands: a general cuts a losing fight short) // losing: fall back to repair and regroup (better players cut their losses sooner)
        if (!g.fallBack(w.units)) g.orderUnits(w.units, hx * CELL, hy * CELL, false); // the same fall-back order you have
        for (const u of w.units) this.raiders.delete(u);
        this.wave = null; this.nextWave = this.t + this.cfg.gap * 0.6;
      } else if (this.t > (w.moved ?? 0) && w.units.filter((u) => !u.goal && !u.path.length && !u.target && !u.ride && !u.gather).length >= w.units.length * 0.5) { // target gone (most stand idle, not counting riders or those waiting at a gathering point): on to the next one
        w.moved = this.t + 20; // a big army re-routes at most every 20 seconds
        const next = this.pickTarget(); if (next) { w.target = next; g.orderUnits(w.units, next[0], next[1], true, true); } else this.wave = null;
      }
      return;
    }
    const want = Math.round((this.cfg.wave + Math.floor(Math.max(0, this.t - this.cfg.first) / 150) * this.cfg.grow) * this.doc.size * (this.ahead() ? 0.6 : 1) / g.strength([], this.me)); // (SWARM: as strong a wave, so more of them) // waves grow from the first one: about 75 strong by half an hour on normal
    let ground = idle.filter((u) => u.type !== 'scout' && !u.def.air);
    const forced = this.strikeAt; this.strikeAt = null;
    if (this.stance === 'hold' && !forced) return; // (AUTOPILOT: told to build up)
    if (forced ? !ground.length : this.stance === 'attack' ? ground.length < Math.min(want, 6) : this.t < this.nextWave || ground.length < want || this.behind()) return; // (told to attack: as soon as it has a few, whatever it thinks)
    if (!forced && this.stance !== 'attack' && this.plan === 'colossus' && this.waves && this.t < 1500 && !ground.some((u) => u.type === 'colossus') && this.mine('colossus') > this.g.units.filter((u) => u.team === this.me && u.type === 'colossus').length) return; // (a super-unit plan: once its giant is on the way, the wave waits to march with it)
    if (this.cfg.cap) ground = ground.slice(0, want); // easy: a wave of the planned size; the rest stay home
    const uplink = this.waves ? null : g.blds.find((b) => b.type === 'uplink' && b.team !== this.me && b.dying < 0);
    const target = forced ?? (uplink ? g.posOf(uplink) : this.pickTarget(undefined, ground.length)); // the first wave races for the citadel: the prize in the middle, the same distance from everyone
    if (!target) return;
    this.waves++;
    const base = g.blds.filter((b) => b.team === this.me && b.type === 'fieldCommand' && b.dying < 0).sort((a, b) => dm.hypot((a.cx + 1) * CELL - target[0], (a.cy + 1) * CELL - target[1]) - dm.hypot((b.cx + 1) * CELL - target[0], (b.cy + 1) * CELL - target[1]))[0];
    const ox = base ? (base.cx + 1.5) * CELL : hx * CELL, oy = base ? (base.cy + 1.5) * CELL : hy * CELL; // marshal at the forward hub nearest the target
    for (const u of ground) { this.raiders.add(u); this.guards.delete(u); }
    // Tactics, as an old general would, where they work in this game:
    // - hammer and anvil: their defences face one way, so the main body pins the front while the fast
    //   units swing round and strike from the side they don't face;
    // - pincer: two halves close from two directions at once, splitting the defenders' fire;
    // - and the field guns always set up behind the line, shelling from range.
    const R = 13 * CELL, dx = ox - target[0], dy = oy - target[1], toUs = dm.atan2(dy, dx);
    const at = (a: number, r = R): [number, number] => [target[0] + dm.cos(a) * r, target[1] + dm.sin(a) * r];
    const guns = ground.filter((u) => u.type === 'artillery'), fast = ground.filter((u) => u.type === 'scout' || (u.type === 'tank' && u.id % 2 === 0)), rest = ground.filter((u) => !guns.includes(u));
    const defs = g.blds.filter((b) => this.rival(b.team) && b.dying < 0 && DEFENCES.includes(b.type) && this.known.has(b) && dm.hypot((b.cx + 1) * CELL - target[0], (b.cy + 1) * CELL - target[1]) < 12 * CELL);
    const front = defs.length ? dm.atan2(defs.reduce((s, b) => s + (b.cy + 1) * CELL - target[1], 0), defs.reduce((s, b) => s + (b.cx + 1) * CELL - target[0], 0)) : toUs;
    let tactic = 'direct', groups: { units: any[]; stage: [number, number] }[];
    if (this.cfg.tactics && defs.length >= 3 && fast.length >= 4 && rest.length - fast.length >= 6) { // hammer and anvil
      tactic = 'flank';
      const anvil = rest.filter((u) => !fast.includes(u)), side = front + Math.PI + (Math.random() < 0.5 ? 0.9 : -0.9);
      groups = [{ units: anvil, stage: at(toUs) }, { units: fast, stage: at(side, R * 1.1) }];
    } else if (this.cfg.tactics && rest.length >= 16 && this.cfg.anticipate) { // pincer
      tactic = 'pincer';
      groups = [{ units: rest.filter((_, k) => k % 2 === 0), stage: at(toUs + 0.95) }, { units: rest.filter((_, k) => k % 2 === 1), stage: at(toUs - 0.95) }];
    } else groups = [{ units: rest, stage: [ox + (target[0] - ox) * 0.5, oy + (target[1] - oy) * 0.5] }];
    const gunStage = at(toUs, R + 5 * CELL); // the guns, behind the line
    for (const gp of groups) g.orderUnits(gp.units, gp.stage[0], gp.stage[1], true, true);
    if (guns.length) g.orderUnits(guns, gunStage[0], gunStage[1], false, true);
    this.wave = { state: 'gather', units: ground, hp0: 0, stage: groups[0].stage, target, until: this.t + (uplink && this.cfg.tactics ? 25 : 75), groups, guns, tactic }; // (the race for the citadel: it barely waits, to get there first: a later start lost ground, 47.4%)
    this.nextWave = this.t + (this.stance === 'attack' ? 20 : this.cfg.gap * this.doc.gap); // (told to attack: the next wave as soon as there's one)
  }

  // Where to hit: buildings worth a lot and defended little, with economy counting double.
  private pickTarget(avoid?: [number, number], strength = 10): [number, number] | null {
    const g = this.g, [hx, hy] = this.home();
    const econ = ['scrapyard', 'reactor', 'generator', 'derrick', 'fieldCommand', 'provingGround'];
    let best: [number, number] | null = null, bs = -1e9;
    for (const b of this.known) { // only what it has scouted
      if (b.team !== this.foe || b.max <= 0 || b.dying >= 0 || b.type === 'wall') continue;
      const value = g.costOf(b.type) * (b.type === 'fieldCommand' ? 3 : econ.includes(b.type) ? 2 : 1), dist = dm.hypot(b.cx - hx, b.cy - hy); // a hub is the prize: it cuts their network
      let score = value / 1000 - this.danger(b.cx, b.cy) * 1.5 * Math.min(1, 20 / Math.max(1, strength)) - dist * 0.03 + (this.plan === 'siege' && DEFENCES.includes(b.type) ? 3 : 0); // (a siege goes for the defences others steer round: its guns outrange them) // a big army minds defences less
      if (avoid && dm.hypot((b.cx + 1) * CELL - avoid[0], (b.cy + 1) * CELL - avoid[1]) < 25 * CELL) score -= 100; // the flank goes somewhere else
      if (score > bs) { bs = score; best = g.posOf(b); }
    }
    if (best) return best;
    const [ex, ey] = g.terrain.bases[g.baseOf(this.foe)]; // nothing scouted: everyone knows where they started
    return g.blds.some((b) => b.team === this.foe && b.dying < 0) || g.units.some((x) => x.team === this.foe) ? [ex * CELL, ey * CELL] : null;
  }

  // Gunships raid the economy where there's least flak, and come home to repair when hurt.
  private airRaid(idle: any[]) {
    const g = this.g, [hx, hy] = this.home();
    for (const u of g.units) if (u.team === this.me && u.type === 'gunship' && u.hp < u.def.hp * 0.4 && u.goal && u.amove && !this.told.has(u)) g.orderUnits([u], hx * CELL, hy * CELL, false);
    const bombers = idle.filter((u) => u.type === 'bomber' && u.hp > u.def.hp * 0.7);
    if (bombers.length >= 2 && this.t >= this.nextBomb) {
      this.nextBomb = this.t + (this.plan === 'air' ? 30 : 60);
      const targets = [...this.known].filter((b) => this.rival(b.team) && b.max > 0 && b.dying < 0 && b.type !== 'wall').map((b) => [b.cx + 1, b.cy + 1, g.costOf(b.type)] as [number, number, number]);
      const best = targets.map((t) => ({ t, s: t[2] / 1000 - this.danger(t[0], t[1], true) * 2 })).sort((a, b) => b.s - a.s)[0]?.t; // score each once, then sort
      if (best) g.orderUnits(bombers, best[0] * CELL, best[1] * CELL, true, true);
    }
    const ships = idle.filter((u) => u.type === 'gunship' && u.hp > u.def.hp * 0.7);
    if (this.t < this.nextRaid || ships.length < 3) return;
    this.nextRaid = this.t + (this.plan === 'air' ? 30 : 70); // (air power: the raids never stop)
    const prey = g.units.filter((u) => this.rival(u.team) && !u.def.air && (u.type === 'harvester' || u.type === 'builder' || u.def.vehicle) && g.seenBy(this.me, u.x, u.y) && !g.hid(u, this.me)).map((u) => [u.x / CELL, u.y / CELL]) as [number, number][];
    const target = prey.map((p) => ({ p, s: this.danger(p[0], p[1], true) })).sort((a, b) => a.s - b.s)[0]?.p;
    if (target) g.orderUnits(ships, target[0] * CELL, target[1] * CELL, true, true);
  }

  // WILD WEST: the Plains Nations raid as the Settlers' airships do, on horseback: a band of lancers rides for the economy they've
  // seen least guarded (power, gold camps and prospectors, oil), burns what it can and rides home when it's hurt. Power hurts
  // most: a Settlers' base short of it slows in everything. Their answer is the same as to any raid: towers and troops at home.
  raid: { units: any[]; hp0: number } | null = null; nextRide = 150; // (from the first wave's time: the prospectors are the Settlers' engine early on)
  private riderRaid(idle: any[]) {
    const g = this.g; if (!g.nations(this.me)) return;
    if (this.raid) {
      const r = this.raid; r.units = r.units.filter((u) => !u.gone);
      const hp = r.units.reduce((s, u) => s + u.hp, 0), done = r.units.every((u) => !u.goal && !u.path.length && !u.target);
      if (!r.units.length || hp < r.hp0 * 0.5 || done) { // hurt, or nothing left there to burn: home
        const [hx, hy] = this.home(); if (r.units.length && !done) { if (!g.fallBack(r.units)) g.orderUnits(r.units, hx * CELL, hy * CELL, false); }
        for (const u of r.units) this.raiders.delete(u);
        this.raid = null; this.nextRide = this.t + 60;
      }
      return;
    }
    if (this.t < this.nextRide || this.wave?.state === 'gather') return;
    this.nextRide = this.t + 20;
    const band = idle.filter((u) => u.type === 'tank' && !this.guards.has(u) && u.hp > u.def.hp * 0.8).slice(0, 10);
    if (band.length < 5) return;
    const prey: [number, number, number][] = [...[...this.known].filter((b) => this.rival(b.team) && b.dying < 0 && ['generator', 'reactor', 'scrapyard', 'derrick'].includes(b.type)).map((b) => [b.cx + 1, b.cy + 1, g.costOf(b.type, b.team) * (b.type === 'derrick' ? 1 : 2)] as [number, number, number]),
      ...g.units.filter((u) => this.rival(u.team) && u.type === 'harvester' && g.seenBy(this.me, u.x, u.y)).map((u) => [u.x / CELL, u.y / CELL, 2500] as [number, number, number])]; // (prospectors first: they're the gold)
    const [hx, hy] = this.home();
    const best = prey.map(([x, y, v]) => ({ x, y, s: v / 1000 - this.danger(x, y) * 1.2 - dm.hypot(x - hx, y - hy) * 0.01 })).filter((p) => this.danger(p.x, p.y) < band.length * 0.4).sort((a, b) => b.s - a.s)[0];
    if (!best || best.s <= 0) return;
    for (const u of band) { this.raiders.add(u); this.guards.delete(u); }
    g.orderUnits(band, best.x * CELL, best.y * CELL, true, true);
    this.raid = { units: band, hp0: band.reduce((s, u) => s + u.hp, 0) };
  }
  // A charged uplink fires at the richest target it can see that isn't under a flak tower's interceptor:
  // a cluster of buildings, or an army massed in the open.
  private orbitalStrike() {
    if (this.g.general === this) return; // (AUTOPILOT: the uplink's strike is yours to aim)
    const uplink = this.chargedUplink(), best = uplink ? this.bestStrike('any') : null;
    if (uplink && best) this.g.launch(uplink, best[0], best[1]);
  }
  // A charged EMP opens the way for its own attack (the defences round the target go dark as the wave goes in), or
  // stops an armoured army at its own door
  private empStrike() {
    if (this.g.general === this) return; // (AUTOPILOT: the pulse is yours to aim)
    const g = this.g, emp = this.chargedEmp(); if (!emp) return;
    if (g.nations(this.me)) { this.stampede(emp); return; }
    if (this.wave?.state === 'attack') { g.launch(emp, this.wave.target[0], this.wave.target[1]); return; }
    const [hx, hy] = this.home(), near = g.units.filter((u) => this.rival(u.team) && (u.def.vehicle || u.def.air) && dm.hypot(u.x / CELL - hx, u.y / CELL - hy) < 25 && g.seenBy(this.me, u.x, u.y));
    if (near.length >= 6) g.launch(emp, near.reduce((a, u) => a + u.x, 0) / near.length, near.reduce((a, u) => a + u.y, 0) / near.length);
  }
  // WILD WEST: the Plains Nations' stampede tramples everyone on its line, theirs too, and breaks on the first barricade, tower or
  // camp in its way. So it isn't fired at its own wave's target (it ran down its own warriors): it tries a line through each
  // enemy force and building it can see, and drives the herd down the one that runs over the most of theirs for the least of
  // its own, if that's worth a stampede. (Only what its side has seen: hidden troops and unseen walls aren't counted.)
  nextHerd = 0;
  private stampede(emp: Bld) {
    const g = this.g; if (this.t < this.nextHerd) return;
    this.nextHerd = this.t + 3;
    const seen = g.units.filter((u) => !u.def.air && u.hp > 0 && (u.team === this.me || (this.rival(u.team) && g.seenBy(this.me, u.x, u.y) && !g.hid(u, this.me)))), counts = new Set(seen);
    const aims: [number, number][] = [...seen.filter((u, k) => u.team !== this.me && k % 4 === 0).map((u) => [u.x, u.y] as [number, number]), ...[...this.known].filter((b) => b.dying < 0).map((b) => g.posOf(b))].slice(0, 60);
    let best: [number, number] | null = null, bs = 2500;
    for (const [tx, ty] of aims) {
      const { pts, R } = g.stampedeLine(emp, tx, ty, (b) => this.known.has(b) || b.team === MARAUDER), hit = new Set<any>(), struck = new Set<any>();
      for (const [x, y] of pts) {
        g.near(x, y, R + 3 * CELL, (u: any) => { if (!u.def.air && counts.has(u) && dm.hypot(u.x - x, u.y - y) - u.def.radius < (u.team === this.me ? R + 3 * CELL : R)) hit.add(u); }); // (its own a little way off too: they move while the herd runs)
        g.bldsNear(x, y, 4 * CELL, (b) => { if (this.known.has(b) && g.reach(x, y, b) < R * 0.7) struck.add(b); });
      }
      let v = 0; for (const u of hit) v += g.costOf(u.type, u.team) * (u.team === this.me ? -2 : 1);
      for (const b of struck) v += g.costOf(b.type, b.team) * 0.4;
      if (v > bs) { bs = v; best = [tx, ty]; }
    }
    if (best) g.launch(emp, best[0], best[1]);
  }
  // AUTOPILOT: the enemy spends its call-in points as you can spend yours (the same points, from the same fighting): an orbital
  // strike or a barrage on a crowd of your troops it can see, away from its own; troops only out of what's left over a strike
  // kept in hand. One every half minute at most on normal (more often the harder the level), so each lands as a moment you can answer, not a storm.
  nextCall = 0;
  callIns() {
    const g = this.g, pts = g.points[this.me], C = { troops: CALLS.reinforce.cost, barrage: CALLS.barrage.cost, orbital: CALLS.orbital.cost };
    if (this.t < this.nextCall || pts < C.troops) return;
    this.nextCall = this.t + 5;
    const seen = g.units.filter((u) => u.def.weapon && !u.def.air && u.hp > 0 && (u.team === this.me || (this.rival(u.team) && g.seenBy(this.me, u.x, u.y) && !g.hid(u, this.me))));
    const crowd = (r: number): [number, number, number] => { // the best spot: their worth caught within r squares, less twice its own
      const r2 = r * CELL * r * CELL; let at: [number, number, number] = [0, 0, 0];
      for (let k = 0; k < seen.length; k += 3) {
        const o = seen[k]; if (o.team === this.me) continue;
        let v = 0; for (const u of seen) if ((u.x - o.x) * (u.x - o.x) + (u.y - o.y) * (u.y - o.y) < r2) v += g.costOf(u.type, u.team) * (u.team === this.me ? -2 : 1);
        if (v > at[2]) at = [o.x, o.y, v];
      }
      return at;
    };
    const fired = (kind: string, x = 0, y = 0) => { if (g.callIn(this.me, kind, x, y)) this.nextCall = this.t + (g.general === this ? 30 : AUTO_EDGE[g.level].call); }; // (the level sets how often the enemy's come)
    const big = pts >= C.orbital ? crowd(5) : null;
    if (big && big[2] >= C.orbital * 1.5) return fired('orbital', big[0], big[1]);
    const small = pts >= C.barrage ? crowd(3.5) : null;
    if (small && small[2] >= C.barrage * 2) return fired('barrage', small[0], small[1]);
    if (pts >= C.orbital + C.troops) fired('reinforce');
  }
  chargedEmp() { return this.g.blds.find((b) => b.team === this.me && b.type === 'empCannon' && b.rise >= 1 && b.dying < 0 && (b.timer ?? 0) >= EMP_TIME) ?? null; }
  chargedUplink() { return this.g.blds.find((b) => b.team === this.me && b.type === 'uplink' && b.rise >= 1 && b.dying < 0 && (b.timer ?? 0) >= UPLINK_TIME) ?? null; }
  // The spot an orbital strike would hurt most among what its side has seen: their buildings, their troops in the open, or either
  bestStrike(aim: 'base' | 'army' | 'any'): [number, number] | null {
    const g = this.g;
    const theirs = [...this.known].filter((b) => this.rival(b.team) && b.max > 0 && b.dying < 0); // only what it has seen
    const troops = g.units.filter((u) => this.rival(u.team) && u.def.weapon && !u.def.air && g.seenBy(this.me, u.x, u.y) && !g.hid(u, this.me));
    const guards = theirs.filter((b) => b.type === 'flakTower' && (b.ammo ?? 0) > 0);
    const spots: [number, number][] = [...(aim === 'army' ? [] : theirs.map((b) => g.posOf(b))), ...(aim === 'base' ? [] : troops.filter((_, k) => k % 3 === 0).map((u) => [u.x, u.y] as [number, number]))];
    let best: [number, number] | null = null, bs = 0;
    for (const [x, y] of spots) {
      let value = 0;
      if (aim !== 'army') for (const o of theirs) if (dm.hypot((o.cx + 1) * CELL - x, (o.cy + 1) * CELL - y) < 5 * CELL) value += g.costOf(o.type);
      if (aim !== 'base') for (const u of troops) if (dm.hypot(u.x - x, u.y - y) < 4 * CELL) value += g.costOf(u.type);
      if (guards.some((i) => dm.hypot((i.cx + 1) * CELL - x, (i.cy + 1) * CELL - y) < INTERCEPT_RANGE * CELL)) value *= 0.25; // probably shot down: try elsewhere
      if (value > bs) { bs = value; best = [x, y]; }
    }
    return best && bs > 2000 ? best : null;
  }
}
