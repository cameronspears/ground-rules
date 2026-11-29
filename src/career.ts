// Your service record: every battle you finish, kept in this browser. What it adds up to (totals, records, how you do
// against each enemy and in each mode, each unit's tally), the medals you've earned and the rewards they unlock: your
// commander's rank, your army's paint and your console's colour. Only ever written on the page (never by the rules), and
// nothing here changes how a battle plays: the rewards are looks, so the computer and the balance stay fair (tenet 9).
import type { Stats } from './game';
import { teamColors, CAMO } from './models';
import { CHALLENGES, RIVALS, CHALLENGE, graded } from './challenges';
import { hash3 } from './hash';

// ---- what a battle was, as the record keeps it ----
export interface BattleInfo { rules: string; level: string; side: string; players: number; lesson: boolean; challenge?: string; mode?: string } // lesson: Learn to Play has been finished; challenge: a challenge battle's id; mode: 'teams' for a 2 v 2
// A real victory over the enemy: a challenge whose goal was only to hold out or hold the uplink doesn't count as beating them
export const beat = (info: BattleInfo, end: 'won' | 'lost' | null) => end === 'won' && (CHALLENGE[info.challenge ?? '']?.goal ?? 'win') === 'win';
export interface Battle extends BattleInfo {
  at: number; won: boolean; time: number; // when it ended; the battle's real length in seconds (Blitz runs three to the minute)
  kills: number; lost: number; built: number; razed: number; caps: number; earned: number; peakArmy: number; peakLand: number;
  mvp: { type: string; kills: number; rank: number }; chart: number[][]; medals: string[]; xp: number;
  chal?: { grade: number; score: number; better: boolean; first?: boolean }; // a challenge battle: how it went, whether it beat your best, and whether it was the first time through (what opens the next)
  orders?: string[]; // weekly orders it completed
}
export interface Career {
  v: 1; xp: number; battles: number; wins: number; time: number; streak: number; bestStreak: number; // streak: wins in a row against Normal or harder
  tot: Record<string, number>; // every battle's numbers added up (kills, razed, built, lost, caps, crates...)
  units: Record<string, [number, number, number]>; // each kind of unit: trained, enemies it destroyed, lost
  by: Record<string, [number, number]>; // wins and losses by 'level:hard', 'mode:blitz', 'side:swarm'
  rec: Record<string, number>; // bests: fastestWin, longest, mostKills, peakArmy, peakLand, earned
  played: string[]; // the modes you've finished a battle in
  chal: Record<string, { grade: number; score: number }>;
  orders: { week: number; done: string[] }; // this week's orders done (a new week starts empty) // each challenge's best: its grade and score (see challenges.ts)
  medals: Record<string, number>; seen: number; // when each medal was earned; how many you've looked at (the rest are new)
  paint: string; trim: string;
  history: Battle[]; // newest first
}
const KEY = 'conquer-career', HISTORY = 30;
const fresh = (): Career => ({ v: 1, xp: 0, battles: 0, wins: 0, time: 0, streak: 0, bestStreak: 0, tot: {}, units: {}, by: {}, rec: {}, played: [], chal: {}, orders: { week: 0, done: [] }, medals: {}, seen: 0, paint: 'field', trim: 'red', history: [] });
export function loadCareer(): Career { try { return readCareer(localStorage.getItem(KEY)); } catch { return fresh(); } }
export function readCareer(json: string | null | undefined): Career { try { const c = JSON.parse(json || 'null'); if (c?.v === 1) return { ...fresh(), ...c }; } catch {} return fresh(); }
export function saveCareer(c: Career) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} }
// Another tab of the game that writes the record: take its copy, so this tab's next write adds to it rather than wiping it out
export function watchCareer(take: (c: Career) => void) { addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) take(loadCareer()); }); }
// Once there's a battle on record, ask the browser to keep this site's data for good rather than clear it to make room
// (Chrome and Safari decide quietly; Firefox asks the player once)
function keepForGood() { try { if (typeof document !== 'undefined') void navigator.storage?.persisted?.().then((yes) => yes || navigator.storage.persist()); } catch {} }

export const LEVELS = ['easy', 'normal', 'hard', 'brutal'];
const atLeast = (level: string, min: string) => LEVELS.indexOf(level) >= LEVELS.indexOf(min);
const SUMMED = ['caps', 'crates', 'drops', 'bounties', 'dams', 'bridges', 'hearts', 'strikes', 'pulses', 'flanks', 'vets', 'elites', 'earned'] as const;
export const ROSTER = ['builder', 'harvester', 'rifle', 'rocket', 'grenadier', 'scout', 'quad', 'tank', 'artillery', 'gunship', 'bomber', 'colossus'];
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
export const realTime = (st: Stats, pace: number) => st.time / pace;

// ---- medals ----
// Each says in plain words how to earn it and answers with progress: [how far, how far it needs]. They're tested against
// the record as it would stand with this battle in it, during the battle (so most land the moment you earn them) and as
// it ends. grade: 1 bronze, 2 silver, 3 gold. Nothing is earned in Sandbox, where money never runs out.
export interface Check { st: Stats; info: BattleInfo; c: Career; end: 'won' | 'lost' | null; real: number } // c: the record with this battle counted in
export interface Medal { id: string; name: string; how: string; grade: 1 | 2 | 3; group: string; test: (k: Check) => [number, number] }
const won = (k: Check, min = 'easy') => beat(k.info, k.end) && atLeast(k.info.level, min);
const yes = (b: boolean): [number, number] => [b ? 1 : 0, 1];
const tally = (have: number, need: number): [number, number] => [Math.min(have, need), need];
const bestSurvived = (k: Check) => Math.max(k.c.rec.nightmare ?? 0, k.info.rules === 'nightmare' ? k.real : 0);
export const GROUPS = ['VICTORY', 'COMBAT', 'BIG MOMENTS', 'EMPIRE', 'MODES', 'SERVICE'];
export const MEDALS: Medal[] = [
  { id: 'win1', name: 'FIRST VICTORY', how: 'WIN A BATTLE.', grade: 1, group: 'VICTORY', test: (k) => yes(won(k) || k.c.wins > 0) },
  { id: 'normal', name: 'A REAL FIGHT', how: 'BEAT A NORMAL ENEMY.', grade: 1, group: 'VICTORY', test: (k) => yes(won(k, 'normal')) },
  { id: 'hard', name: 'HARD WON', how: 'BEAT A HARD ENEMY.', grade: 2, group: 'VICTORY', test: (k) => yes(won(k, 'hard')) },
  { id: 'brutal', name: 'NO MERCY', how: 'BEAT A BRUTAL ENEMY.', grade: 3, group: 'VICTORY', test: (k) => yes(won(k, 'brutal')) },
  { id: 'ffa', name: 'ALL COMERS', how: 'WIN AGAINST THREE ENEMIES AT ONCE.', grade: 2, group: 'VICTORY', test: (k) => yes(won(k) && k.info.players >= 4 && k.info.mode !== 'teams') },
  { id: 'streak3', name: 'ON A ROLL', how: 'WIN 3 BATTLES IN A ROW AGAINST NORMAL OR HARDER.', grade: 2, group: 'VICTORY', test: (k) => tally(k.c.bestStreak, 3) },
  { id: 'streak10', name: 'UNSTOPPABLE', how: 'WIN 10 BATTLES IN A ROW AGAINST NORMAL OR HARDER.', grade: 3, group: 'VICTORY', test: (k) => tally(k.c.bestStreak, 10) },
  { id: 'fast', name: 'LIGHTNING WAR', how: 'WIN IN UNDER 20 MINUTES AGAINST NORMAL OR HARDER (NOT IN BLITZ).', grade: 2, group: 'VICTORY', test: (k) => yes(won(k, 'normal') && k.info.rules !== 'blitz' && k.real < 1200) },
  { id: 'clean', name: 'UNTOUCHABLE', how: 'WIN WITHOUT LOSING A SINGLE BUILDING, AGAINST NORMAL OR HARDER.', grade: 3, group: 'VICTORY', test: (k) => yes(won(k, 'normal') && k.st.bldsLost === 0) },
  { id: 'comeback', name: 'BACK FROM THE BRINK', how: 'WIN AFTER YOUR ARMY FELL TO A QUARTER OF THE ENEMY\'S.', grade: 3, group: 'VICTORY', test: (k) => yes(won(k) && k.st.low <= 0.25) },

  { id: 'rival1', name: 'FIRST RIVAL', how: 'BEAT YOUR FIRST RIVAL GENERAL (SERVICE RECORD, RIVALS).', grade: 1, group: 'VICTORY', test: (k) => yes(RIVALS.some((r) => k.c.chal[r.id])) },
  { id: 'rival4', name: 'RISING STAR', how: 'BEAT FOUR RIVAL GENERALS.', grade: 2, group: 'VICTORY', test: (k) => tally(RIVALS.filter((r) => k.c.chal[r.id]).length, 4) },
  { id: 'warlord', name: 'WARLORD', how: 'BEAT ALL EIGHT RIVAL GENERALS, UP TO WARLORD CRANE.', grade: 3, group: 'VICTORY', test: (k) => tally(RIVALS.filter((r) => k.c.chal[r.id]).length, RIVALS.length) },

  { id: 'vet', name: 'BLOODED', how: 'A UNIT OF YOURS MAKES VETERAN (ONE CHEVRON).', grade: 1, group: 'COMBAT', test: (k) => yes((k.c.tot.vets ?? 0) > 0) },
  { id: 'elite', name: 'ELITE', how: 'A UNIT OF YOURS MAKES ELITE (THREE CHEVRONS).', grade: 2, group: 'COMBAT', test: (k) => yes((k.c.tot.elites ?? 0) > 0) },
  { id: 'ace', name: 'ACE', how: 'ONE UNIT DESTROYS 25 ENEMIES IN A BATTLE.', grade: 3, group: 'COMBAT', test: (k) => tally(Math.max(k.st.mvp.kills, k.c.rec.ace ?? 0), 25) },
  { id: 'flank', name: 'FLANKER', how: 'HIT ENEMY ARMOUR IN THE SIDE OR REAR 100 TIMES IN A BATTLE.', grade: 2, group: 'COMBAT', test: (k) => tally(Math.max(k.st.flanks, k.c.rec.flanks ?? 0), 100) },
  { id: 'kill1', name: 'DESTROYER I', how: 'DESTROY 100 ENEMY UNITS IN ALL.', grade: 1, group: 'COMBAT', test: (k) => tally(k.c.tot.kills ?? 0, 100) },
  { id: 'kill2', name: 'DESTROYER II', how: 'DESTROY 1,000 ENEMY UNITS IN ALL.', grade: 2, group: 'COMBAT', test: (k) => tally(k.c.tot.kills ?? 0, 1000) },
  { id: 'kill3', name: 'DESTROYER III', how: 'DESTROY 10,000 ENEMY UNITS IN ALL.', grade: 3, group: 'COMBAT', test: (k) => tally(k.c.tot.kills ?? 0, 10000) },
  { id: 'raze1', name: 'DEMOLITION I', how: 'BRING DOWN 25 ENEMY BUILDINGS IN ALL.', grade: 1, group: 'COMBAT', test: (k) => tally(k.c.tot.razed ?? 0, 25) },
  { id: 'raze2', name: 'DEMOLITION II', how: 'BRING DOWN 250 ENEMY BUILDINGS IN ALL.', grade: 2, group: 'COMBAT', test: (k) => tally(k.c.tot.razed ?? 0, 250) },
  { id: 'raze3', name: 'DEMOLITION III', how: 'BRING DOWN 2,500 ENEMY BUILDINGS IN ALL.', grade: 3, group: 'COMBAT', test: (k) => tally(k.c.tot.razed ?? 0, 2500) },
  { id: 'giant', name: 'GIANT KILLER', how: 'DESTROY AN ENEMY COLOSSUS (OR HIVE).', grade: 2, group: 'COMBAT', test: (k) => yes((k.c.tot.giants ?? 0) > 0) },
  { id: 'hearts', name: 'HEARTBREAKER', how: 'BRING DOWN 5 ENEMY FIELD COMMANDS IN ONE BATTLE.', grade: 2, group: 'COMBAT', test: (k) => tally(Math.max(k.st.hearts, k.c.rec.hearts ?? 0), 5) },
  { id: 'horde', name: 'WAR MACHINE', how: 'FIELD 150 FIGHTING UNITS AT ONCE.', grade: 2, group: 'COMBAT', test: (k) => tally(Math.max(k.st.peakArmy, k.c.rec.peakArmy ?? 0), 150) },

  { id: 'orbit', name: 'FROM ORBIT', how: 'FIRE AN ORBITAL STRIKE (HOLD THE UPLINK IN THE CITADEL).', grade: 1, group: 'BIG MOMENTS', test: (k) => yes((k.c.tot.strikes ?? 0) > 0) },
  { id: 'emp', name: 'LIGHTS OUT', how: 'FIRE AN EMP PULSE.', grade: 1, group: 'BIG MOMENTS', test: (k) => yes((k.c.tot.pulses ?? 0) > 0) },
  { id: 'dam', name: 'DAM BUSTER', how: 'BLOW A DAM (ATTACK, THEN CLICK IT).', grade: 2, group: 'BIG MOMENTS', test: (k) => yes((k.c.tot.dams ?? 0) > 0) },
  { id: 'bridge', name: 'A BRIDGE TOO FAR', how: 'BLOW A BRIDGE.', grade: 1, group: 'BIG MOMENTS', test: (k) => yes((k.c.tot.bridges ?? 0) > 0) },
  { id: 'drop', name: 'FIRST TO THE DROP', how: 'CLAIM A WAR MACHINE FROM A SUPPLY DROP.', grade: 1, group: 'BIG MOMENTS', test: (k) => yes((k.c.tot.drops ?? 0) > 0) },
  { id: 'bounty', name: 'BOUNTY HUNTER', how: 'CLEAR A MARAUDER CAMP.', grade: 1, group: 'BIG MOMENTS', test: (k) => yes((k.c.tot.bounties ?? 0) > 0) },

  { id: 'caps', name: 'LAND GRAB', how: 'CAPTURE 10 SITES IN ONE BATTLE.', grade: 1, group: 'EMPIRE', test: (k) => tally(Math.max(k.st.caps, k.c.rec.caps ?? 0), 10) },
  { id: 'crates', name: 'SCAVENGER', how: 'PICK UP 10 SUPPLY CRATES IN ONE BATTLE.', grade: 1, group: 'EMPIRE', test: (k) => tally(Math.max(k.st.crates, k.c.rec.crates ?? 0), 10) },
  { id: 'land1', name: 'LAND BARON', how: 'HOLD A QUARTER OF THE MAP.', grade: 2, group: 'EMPIRE', test: (k) => tally(Math.max(k.st.peakLand, k.c.rec.peakLand ?? 0), 25) },
  { id: 'land2', name: 'EMPIRE', how: 'HOLD 40% OF THE MAP.', grade: 3, group: 'EMPIRE', test: (k) => tally(Math.max(k.st.peakLand, k.c.rec.peakLand ?? 0), 40) },
  { id: 'hubs', name: 'SPRAWL', how: 'HAVE 10 FIELD COMMANDS STANDING AT ONCE.', grade: 2, group: 'EMPIRE', test: (k) => tally(Math.max(k.st.peakHubs, k.c.rec.peakHubs ?? 0), 10) },
  { id: 'rich', name: 'TYCOON', how: 'EARN $100,000 IN ONE BATTLE.', grade: 2, group: 'EMPIRE', test: (k) => tally(Math.round(Math.max(k.st.earned, k.c.rec.earned ?? 0)), 100000) },

  { id: 'learn', name: 'GRADUATE', how: 'FINISH LEARN TO PLAY.', grade: 1, group: 'MODES', test: (k) => yes(k.info.lesson) },
  { id: 'blitz', name: 'BLITZKRIEG', how: 'WIN A BLITZ.', grade: 1, group: 'MODES', test: (k) => yes(won(k) && k.info.rules === 'blitz') },
  { id: 'auto', name: 'BACKSEAT GENERAL', how: 'WIN ON AUTOPILOT.', grade: 1, group: 'MODES', test: (k) => yes(won(k) && k.info.rules === 'autopilot') },
  { id: 'west', name: 'FRONTIER JUSTICE', how: 'WIN IN THE WILD WEST.', grade: 1, group: 'MODES', test: (k) => yes(won(k) && k.info.rules === 'west') },
  { id: 'nations', name: 'RIDE FREE', how: 'WIN THE WILD WEST AS THE PLAINS NATIONS.', grade: 2, group: 'MODES', test: (k) => yes(won(k) && k.info.rules === 'west' && k.info.side === 'nations') },
  { id: 'swarm', name: 'SWARM LORD', how: 'WIN A STANDARD BATTLE AS THE SWARM.', grade: 2, group: 'MODES', test: (k) => yes(won(k) && k.info.side === 'swarm') },
  { id: 'night1', name: 'NIGHT WATCH', how: 'SURVIVE 15 MINUTES IN NIGHTMARE.', grade: 2, group: 'MODES', test: (k) => tally(Math.floor(bestSurvived(k) / 60), 15) },
  { id: 'night2', name: 'DAWN BREAKS', how: 'SURVIVE 30 MINUTES IN NIGHTMARE.', grade: 3, group: 'MODES', test: (k) => tally(Math.floor(bestSurvived(k) / 60), 30) },
  { id: 'chal1', name: 'CHALLENGER', how: 'FINISH A CHALLENGE BATTLE WITH AT LEAST BRONZE (SERVICE RECORD, CHALLENGES).', grade: 1, group: 'MODES', test: (k) => yes(CHALLENGES.some((ch) => (k.c.chal[ch.id]?.grade ?? 0) >= 1)) },
  { id: 'chalgold', name: 'GOLD STANDARD', how: 'TAKE GOLD IN ANY CHALLENGE BATTLE.', grade: 2, group: 'MODES', test: (k) => yes(CHALLENGES.some((ch) => (k.c.chal[ch.id]?.grade ?? 0) >= 3)) },
  { id: 'chalall', name: 'CHALLENGE MASTER', how: 'TAKE GOLD IN EVERY CHALLENGE BATTLE.', grade: 3, group: 'MODES', test: (k) => tally(CHALLENGES.filter((ch) => (k.c.chal[ch.id]?.grade ?? 0) >= 3).length, CHALLENGES.length) },
  { id: 'tour', name: 'WORLD TOUR', how: 'FINISH A BATTLE IN EVERY MODE.', grade: 1, group: 'MODES', test: (k) => tally(k.c.played.length, 6) },

  { id: 'b10', name: 'ENLISTED', how: 'FINISH 10 BATTLES.', grade: 1, group: 'SERVICE', test: (k) => tally(k.c.battles, 10) },
  { id: 'b50', name: 'CAREER SOLDIER', how: 'FINISH 50 BATTLES.', grade: 2, group: 'SERVICE', test: (k) => tally(k.c.battles, 50) },
  { id: 'b100', name: 'OLD GUARD', how: 'FINISH 100 BATTLES.', grade: 3, group: 'SERVICE', test: (k) => tally(k.c.battles, 100) },
  { id: 'hours', name: 'THE LONG WAR', how: 'SPEND 10 HOURS IN COMMAND.', grade: 3, group: 'SERVICE', test: (k) => tally(Math.floor(k.c.time / 3600), 10) },
  { id: 'roster', name: 'FULL ROSTER', how: 'TRAIN EVERY KIND OF UNIT AT LEAST ONCE.', grade: 2, group: 'SERVICE', test: (k) => tally(ROSTER.filter((u) => (k.c.units[u]?.[0] ?? 0) > 0).length, ROSTER.length) },
  { id: 'week', name: 'FULL WEEK', how: 'COMPLETE ALL THREE OF A WEEK\'S ORDERS.', grade: 1, group: 'SERVICE', test: (k) => yes((k.c.tot.fullWeeks ?? 0) > 0) },
  { id: 'orders25', name: 'DUTY CALLS', how: 'COMPLETE 25 WEEKLY ORDERS.', grade: 2, group: 'SERVICE', test: (k) => tally(k.c.tot.orders ?? 0, 25) },
  { id: 'all', name: 'THE FULL SET', how: 'EARN EVERY OTHER MEDAL.', grade: 3, group: 'SERVICE', test: (k) => tally(MEDALS.filter((m) => m.id !== 'all' && k.c.medals[m.id]).length, MEDALS.length - 1) },
];
export const MEDAL = Object.fromEntries(MEDALS.map((m) => [m.id, m]));

// ---- commander rank: experience from every battle and every medal ----
export const RANKS = ['RECRUIT', 'PRIVATE', 'CORPORAL', 'SERGEANT', 'STAFF SERGEANT', 'SERGEANT MAJOR', 'LIEUTENANT', 'CAPTAIN', 'MAJOR', 'LT COLONEL', 'COLONEL', 'BRIGADIER', 'MAJOR GENERAL', 'LT GENERAL', 'GENERAL', 'FIELD MARSHAL'];
export const rankXp = (n: number) => (n <= 0 ? 0 : Math.round((300 * n ** 1.7) / 50) * 50); // what each rank takes: 300, 950, 1,950 ... 29,900 for Field Marshal (page only: never in the rules)
export function rankOf(xp: number) { let r = 0; while (r + 1 < RANKS.length && xp >= rankXp(r + 1)) r++; return r; }
export const MEDAL_XP = [0, 100, 300, 750], CHAL_XP = [0, 150, 300, 600];
const LEVEL_XP: Record<string, number> = { easy: 1, normal: 2, hard: 3, brutal: 4 };
export function battleXp(st: Stats, real: number, won: boolean, level: string) {
  return Math.round(Math.min(real, 5400) / 60 * 5 + sum(st.slain) + st.razed[0] * 3 + st.caps * 10 + (won ? 150 * (LEVEL_XP[level] ?? 1) : 25));
}

// ---- rewards: looks only ----
// Your army's paint: a camo pattern over every unit and building (see camo() in models.ts). However wild the pattern, the
// light trim stays a strong blue, so you still read as blue at a glance (tenet 10). A paint is [main, dark, light] for a
// plain one, or [main, dark, light, pattern, ...the pattern's colours].
export interface Reward { id: string; name: string; note: string; from: { medal?: string; rank?: number } }
const B = 0x6a9ad0; // the blue trim every camo keeps
export const PAINTS: (Reward & { team: number[] })[] = [
  { id: 'field', name: 'FIELD BLUE', note: 'THE ARMY\'S OWN, PLAIN AND PROUD.', from: {}, team: teamColors(0x4a6c94) },
  { id: 'splinter', name: 'SPLINTER', note: 'SHARP SHARDS OF NAVY AND FIELD GREY.', from: { rank: 2 }, team: [0x4a6c94, 0x2e435c, B, CAMO.splinter, 0x1c2a42, 0x8c9672] },
  { id: 'digital', name: 'DIGITAL', note: 'SQUARE PIXELS IN FOUR BLUES.', from: { rank: 4 }, team: [0x4f6f96, 0x30445c, B, CAMO.digital, 0x22324c, 0x96aec8, 0x161a22] },
  { id: 'desert', name: 'DESERT', note: 'SAND AND DUST OVER BLUE.', from: { medal: 'west' }, team: [0x4a6c94, 0x2e435c, B, CAMO.blotch, 0xc0a270, 0x8a7048] },
  { id: 'tiger', name: 'TIGER STRIPE', note: 'BLACK STRIPES, FOR THOSE WHO HUNT.', from: { medal: 'hard' }, team: [0x4a6c94, 0x2e435c, B, CAMO.tiger, 0x1a1e26] },
  { id: 'urban', name: 'URBAN', note: 'CONCRETE GREYS, BUILT FOR RUINS.', from: { medal: 'kill2' }, team: [0x56667c, 0x343e4c, B, CAMO.blotch, 0x8c9096, 0x30343a] },
  { id: 'winter', name: 'WINTER', note: 'SNOW WHITE OVER ICE BLUE.', from: { medal: 'night1' }, team: [0x8aa6c4, 0x56708c, 0x4a7ac8, CAMO.blotch, 0xe6eaee, 0x5c6a7a] },
  { id: 'nightops', name: 'NIGHT OPS', note: 'BLACK ON BLACK, BLUE EDGES.', from: { medal: 'brutal' }, team: [0x232a36, 0x14181f, 0x4a7ac8, CAMO.blotch, 0x14181e, 0x323e52] },
  { id: 'parade', name: 'PARADE DRESS', note: 'ROYAL BLUE TRIMMED IN WHITE.', from: { rank: 14 }, team: [0x34589e, 0xa8a49a, 0xf4f0e2] },
  { id: 'electric', name: 'ELECTRIC', note: 'COBALT AND LIGHTNING BLUE. GOLD IN EVERY CHALLENGE.', from: { medal: 'chalall' }, team: [0x2c5cc0, 0x1a3878, 0x7ad8f4, CAMO.digital, 0x16306c, 0x5cc4f0, 0x101a40] },
  { id: 'spectre', name: 'SPECTRE', note: 'GHOST-GREY STRIPES. FOR WHOEVER BEAT EVERY RIVAL.', from: { medal: 'warlord' }, team: [0x3c4a5e, 0x242c38, B, CAMO.tiger, 0xb4bcc6] },
  { id: 'gold', name: 'GOLD PLATED', note: 'POLISHED BLUE WITH GOLD SEAMS. EVERY MEDAL.', from: { medal: 'all' }, team: [0x2e4a84, 0x1c2d50, 0xf0c848, CAMO.plate, 0xd8a838, 0xfff0a0] },
];
// Your console's colour: the trim and buttons of the whole interface (C.red and C.redD in ui.ts)
export const TRIMS: (Reward & { c: [string, string, string] })[] = [
  { id: 'red', name: 'PROPAGANDA RED', note: 'THE MINISTRY\'S OWN.', from: {}, c: ['#b8281c', '#7a1810', '#e04a34'] },
  { id: 'olive', name: 'OLIVE DRAB', note: 'FIELD ISSUE.', from: { rank: 3 }, c: ['#6a7230', '#40461c', '#8e9a44'] },
  { id: 'navy', name: 'ADMIRALTY', note: 'DEEP BLUE.', from: { rank: 6 }, c: ['#2c4c8a', '#1a2e56', '#4a72b8'] },
  { id: 'steel', name: 'GUNMETAL', note: 'COLD GREY STEEL.', from: { rank: 8 }, c: ['#4e5866', '#2e343e', '#717e8e'] },
  { id: 'jungle', name: 'JUNGLE', note: 'DEEP GREEN, FROM THE FAR FRONT.', from: { rank: 10 }, c: ['#2e6a3a', '#1a4024', '#48925a'] },
  { id: 'ice', name: 'GLACIER', note: 'PALE ICE BLUE.', from: { rank: 12 }, c: ['#4a86a8', '#2a5470', '#78b4d4'] },
  { id: 'brass', name: 'BRASS', note: 'POLISHED FOR A WINNER.', from: { medal: 'streak3' }, c: ['#a07428', '#664a16', '#c8983a'] },
  { id: 'black', name: 'BLACKOUT', note: 'NOTHING GETS THROUGH.', from: { medal: 'clean' }, c: ['#2a2a30', '#141418', '#4a4a54'] },
  { id: 'gold', name: 'MARSHAL\'S GOLD', note: 'FOR A FIELD MARSHAL.', from: { rank: 15 }, c: ['#c89a20', '#806010', '#f0c848'] },
];
export function unlocked(r: Reward, c: Career) { return (r.from.medal === undefined || !!c.medals[r.from.medal]) && (r.from.rank === undefined || rankOf(c.xp) >= r.from.rank); }
export function rewardHow(r: Reward) { return r.from.medal ? `EARN ${MEDAL[r.from.medal].name}: ${MEDAL[r.from.medal].how}` : r.from.rank !== undefined ? `REACH ${RANKS[r.from.rank]}.` : 'YOURS FROM THE START.'; }
export function rewardsOf(medal?: string, rank?: number) { return [...PAINTS, ...TRIMS].filter((r) => (medal && r.from.medal === medal) || (rank !== undefined && r.from.rank === rank)); }
export const challengesOf = (medal: string) => CHALLENGES.filter((ch) => ch.unlock === medal); // the challenges a medal opens
export const challengeOpen = (id: string, c: Career) => { const u = CHALLENGE[id]?.unlock ?? ''; return !!c.medals[u] || (c.chal[u]?.grade ?? 0) > 0; }; // (a medal, or the one before it beaten)

// ---- weekly orders: three goals a week, the same for everyone that week, new every Monday ----
// Each is earned in one battle (any mode but Sandbox), the moment you reach it; each pays experience.
export interface Order { id: string; text: string; xp: number; test: (st: Stats, info: BattleInfo, end: 'won' | 'lost' | null, real: number) => [number, number] }
const kills = (st: Stats) => sum(st.slain);
export const ORDERS: Order[] = [
  { id: 'caps8', text: 'CAPTURE 8 SITES IN ONE BATTLE', xp: 500, test: (st) => tally(st.caps, 8) },
  { id: 'kill300', text: 'DESTROY 300 ENEMY UNITS IN ONE BATTLE', xp: 600, test: (st) => tally(kills(st), 300) },
  { id: 'raze40', text: 'BRING DOWN 40 ENEMY BUILDINGS IN ONE BATTLE', xp: 600, test: (st) => tally(st.razed[0], 40) },
  { id: 'land20', text: 'HOLD 20% OF THE MAP', xp: 600, test: (st) => tally(st.peakLand, 20) },
  { id: 'earn80', text: 'EARN $80,000 IN ONE BATTLE', xp: 500, test: (st) => tally(Math.round(st.earned), 80000) },
  { id: 'crates6', text: 'PICK UP 6 SUPPLY CRATES IN ONE BATTLE', xp: 400, test: (st) => tally(st.crates, 6) },
  { id: 'drops2', text: 'CLAIM 2 SUPPLY-DROP WAR MACHINES IN ONE BATTLE', xp: 600, test: (st) => tally(st.drops, 2) },
  { id: 'vets20', text: 'MAKE 20 VETERANS IN ONE BATTLE', xp: 500, test: (st) => tally(st.vets, 20) },
  { id: 'elite3', text: '3 UNITS MAKE ELITE IN ONE BATTLE', xp: 700, test: (st) => tally(st.elites, 3) },
  { id: 'dam', text: 'BLOW A DAM', xp: 600, test: (st) => tally(st.dams, 1) },
  { id: 'orbit', text: 'FIRE AN ORBITAL STRIKE', xp: 600, test: (st) => tally(st.strikes, 1) },
  { id: 'flank50', text: 'LAND 50 SIDE OR REAR HITS ON ARMOUR IN ONE BATTLE', xp: 500, test: (st) => tally(st.flanks, 50) },
  { id: 'army100', text: 'FIELD 100 FIGHTING UNITS AT ONCE', xp: 500, test: (st) => tally(st.peakArmy, 100) },
  { id: 'hubs6', text: 'HAVE 6 FIELD COMMANDS STANDING AT ONCE', xp: 500, test: (st) => tally(st.peakHubs, 6) },
  { id: 'winhard', text: 'WIN AGAINST A HARD OR BRUTAL ENEMY', xp: 800, test: (_, info, end) => yes(beat(info, end) && atLeast(info.level, 'hard')) },
  { id: 'winfast', text: 'WIN IN UNDER 25 MINUTES (NORMAL OR HARDER, NOT BLITZ)', xp: 800, test: (_, info, end, real) => yes(beat(info, end) && atLeast(info.level, 'normal') && info.rules !== 'blitz' && real < 1500) },
  { id: 'special', text: 'WIN A CHALLENGE OR BEAT A RIVAL', xp: 700, test: (_, info, end) => yes(end === 'won' && !!CHALLENGE[info.challenge ?? '']) },
];
export const weekNo = (at = Date.now()) => Math.floor((at / 86400000 + 3) / 7); // (weeks from Monday 29 December 1969: the turn of each week is Monday)
export const weekEnds = (at = Date.now()) => (weekNo(at) + 1) * 7 * 86400000 - 3 * 86400000; // when this week's orders end
export function weekOrders(week = weekNo()): Order[] { // three different ones, picked by the week
  const pool = [...ORDERS], out: Order[] = [];
  for (let i = 0; i < 3; i++) out.push(pool.splice(Math.floor(hash3(week, i, 77) * pool.length) % pool.length, 1)[0]);
  return out;
}
// Orders completed: kept at once, with their experience; three in a week counts a full week
export function orderDone(c: Career, ids: string[]) {
  const wk = weekNo(); if (c.orders.week !== wk) c.orders = { week: wk, done: [] };
  for (const id of ids) { const o = ORDERS.find((q) => q.id === id); if (!o || c.orders.done.includes(id)) continue; c.orders.done.push(id); c.xp += o.xp; c.tot.orders = (c.tot.orders ?? 0) + 1; }
  if (c.orders.done.length === 3 && ids.length) c.tot.fullWeeks = (c.tot.fullWeeks ?? 0) + 1;
  saveCareer(c);
}
export function ordersNow(c: Career, st: Stats, info: BattleInfo, end: 'won' | 'lost' | null, real: number): string[] {
  if (info.rules === 'sandbox') return [];
  const done = c.orders.week === weekNo() ? c.orders.done : [];
  return weekOrders().filter((o) => !done.includes(o.id)).filter((o) => { const [h, n] = o.test(st, info, end, real); return h >= n; }).map((o) => o.id);
}

// ---- adding a battle in ----
// The record as it stands with this battle counted (st: its numbers so far): what the medals are tested against.
export function withBattle(c0: Career, st: Stats, info: BattleInfo, end: 'won' | 'lost' | null, real: number): Career {
  const c: Career = JSON.parse(JSON.stringify(c0)), kills = sum(st.slain);
  const sandbox = info.rules === 'sandbox', add = (k: string, v: number) => { if (!sandbox) c.tot[k] = (c.tot[k] ?? 0) + v; }; // (Sandbox's endless money counts for none of it)
  add('kills', kills); add('razed', st.razed[0]); add('built', st.built[0]); add('lost', st.lost[0]);
  for (const k of SUMMED) add(k, st[k]);
  add('giants', (st.slain.colossus ?? 0));
  if (!sandbox) [st.made, st.kills, st.fell].forEach((r, j) => { for (const [k, n] of Object.entries(r)) (c.units[k] ??= [0, 0, 0])[j] += n; });
  if (!sandbox) c.time += real;
  const best = (k: string, v: number) => { if (!sandbox && v > (c.rec[k] ?? 0)) c.rec[k] = v; };
  best('mostKills', kills); best('peakArmy', st.peakArmy); best('peakLand', st.peakLand); best('peakHubs', st.peakHubs); best('earned', Math.round(st.earned));
  best('ace', st.mvp.kills); best('flanks', st.flanks); best('hearts', st.hearts); best('caps', st.caps); best('crates', st.crates);
  if (info.rules === 'nightmare') best('nightmare', Math.floor(real));
  if (end) {
    if (!c.played.includes(info.rules)) c.played.push(info.rules); // (WORLD TOUR: Sandbox counts here, and nowhere else)
    const ch = CHALLENGE[info.challenge ?? '']; if (ch) { const g = graded(ch, end === 'won', real), was = c.chal[ch.id]; if (beats(ch.goal, g, was)) c.chal[ch.id] = g; }
    if (sandbox) return c; // (endless money: no battles, wins, streaks or time for the record)
    c.battles++; best('longest', Math.floor(real));
    const tick = (k: string) => { const r = (c.by[k] ??= [0, 0]); r[end === 'won' ? 0 : 1]++; };
    tick('level:' + info.level); tick('mode:' + info.rules); tick('side:' + info.side);
    if (end === 'won') {
      c.wins++;
      if (beat(info, end) && (!c.rec.fastestWin || real < c.rec.fastestWin)) c.rec.fastestWin = Math.floor(real);
      if (beat(info, end) && atLeast(info.level, 'normal')) { c.streak++; c.bestStreak = Math.max(c.bestStreak, c.streak); } // (holding out isn't beating them: a streak goes on, untouched)
    } else c.streak = 0;
  }
  return c;
}
// whether a challenge result beats the best so far: a better grade, or the same grade with a better score (less time, or for survive, more)
export function beats(goal: string, g: { grade: number; score: number }, was?: { grade: number; score: number }) { return g.grade > 0 && (!was || g.grade > was.grade || (g.grade === was.grade && (goal === 'survive' ? g.score > was.score : g.score < was.score))); }
// Medals newly earned against the record k.c (not yet in c0)
export function earnedNow(c0: Career, k: Check): string[] {
  if (k.info.rules === 'sandbox') return [];
  const out: string[] = [], c = k.c;
  for (const m of MEDALS) {
    if (c0.medals[m.id] || c.medals[m.id]) continue;
    const [have, need] = m.test(k);
    if (have >= need) { c.medals[m.id] = Date.now(); out.push(m.id); }
  }
  return out;
}

// A medal earned during a battle is kept (and its experience given) at once, so leaving early never loses it.
export function award(c: Career, ids: string[]) { for (const id of ids) { c.medals[id] = Date.now(); c.xp += MEDAL_XP[MEDAL[id].grade]; } saveCareer(c); }

// A whole battle, finished: counted in and kept. during: the medals it earned along the way (already kept, see award).
// Returns the record now, the battle as the record keeps it, and the rank before.
export function recordBattle(c0: Career, st: Stats, info: BattleInfo, end: 'won' | 'lost', real: number, during: string[]): { c: Career; battle: Battle; rankWas: number } {
  const sandbox = info.rules === 'sandbox', rankWas = rankOf(c0.xp - during.reduce((a, id) => a + MEDAL_XP[MEDAL[id].grade], 0));
  const c = withBattle(c0, st, info, end, real), k: Check = { st, info, c, end, real };
  const fresh = earnedNow(c0, k), medals = [...during, ...fresh];
  const ch = CHALLENGE[info.challenge ?? ''], cg = ch ? graded(ch, end === 'won', real) : null, chalXp = !cg ? 0 : ch!.rival ? (cg.grade && !c0.chal[ch!.id] ? 300 * (RIVALS.indexOf(ch!) + 1) : 0) : CHAL_XP[cg.grade] - CHAL_XP[c0.chal[ch!.id]?.grade ?? 0]; // (a rival pays once, more the higher up the ladder; a challenge pays for each grade the first time you reach it)
  const xp = sandbox ? 0 : battleXp(st, real, end === 'won', info.level) + medals.reduce((a, id) => a + MEDAL_XP[MEDAL[id].grade], 0) + Math.max(0, chalXp); // (what this battle earned, shown on its report)
  c.xp += xp - during.reduce((a, id) => a + MEDAL_XP[MEDAL[id].grade], 0); // (those earned along the way were given then)
  const battle: Battle = { ...info, at: Date.now(), won: end === 'won', time: Math.floor(real), kills: sum(st.slain), lost: st.lost[0], built: st.built[0], razed: st.razed[0], caps: st.caps, earned: Math.round(st.earned), peakArmy: st.peakArmy, peakLand: st.peakLand, mvp: { type: st.mvp.type, kills: st.mvp.kills, rank: st.mvp.rank }, chart: st.chart, medals: [...new Set(medals)], xp, ...(ch && cg ? { chal: { ...cg, better: beats(ch.goal, cg, c0.chal[ch.id]), first: cg.grade > 0 && !c0.chal[ch.id] } } : {}) };
  c.history = [battle, ...c.history].slice(0, HISTORY);
  saveCareer(c);
  keepForGood();
  return { c, battle, rankWas };
}
