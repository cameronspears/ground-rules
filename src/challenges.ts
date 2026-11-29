// Challenge battles: set pieces unlocked by medals (see career.ts). Each is a Standard one-on-one battle with its own
// enemy, a rule of its own (something you may not build, the enemy's head start) and a goal; how well you do earns
// bronze, silver or gold. Read by the rules (game.ts: what's barred, the goal, the time limit), so plain data only.
export interface Challenge {
  id: string; name: string; brief: string; // brief: the goal and the catch, in plain words
  level: 'easy' | 'normal' | 'hard' | 'brutal'; plan: string; // the enemy and how it plays
  bar?: string[]; // what you may not build
  foeStart?: number; // the enemy starts with this many times your money
  goal: 'win' | 'hold' | 'survive'; // win: the usual way; hold: hold the Orbital Uplink this long in all; survive: last this long
  need?: number; // seconds, for hold and survive
  limit?: number; // seconds: past this without the goal, it's lost
  grades: [number, number, number]; // bronze, silver, gold: for win and hold, the time it took at most; for survive, how long you lasted at least
  unlock: string; // the medal that opens it, or the challenge or rival you must beat first
  rival?: { title: string; says: string }; // a rival general (RIVALS): their name for themselves and a word before the battle
}
export const CHALLENGES: Challenge[] = [
  { id: 'boots', name: 'BOOTS ON THE GROUND', brief: 'WIN WITH SOLDIERS ALONE: NO VEHICLE DEPOT, NO AIRFIELD, NO PROVING GROUND.', level: 'normal', plan: 'armour', bar: ['depot', 'airfield', 'provingGround'], goal: 'win', grades: [3600, 2100, 1500], unlock: 'win1' },
  { id: 'speed', name: 'SPEED RUN', brief: 'WIN AGAINST A NORMAL ENEMY, FAST. AT 30 MINUTES IT\'S OVER.', level: 'normal', plan: 'random', goal: 'win', limit: 1800, grades: [1800, 1200, 900], unlock: 'win1' },
  { id: 'giant', name: 'GIANT SLAYER', brief: 'A HARD ENEMY SAVING UP FOR A COLOSSUS. BRING ROCKETS AND WIN.', level: 'hard', plan: 'colossus', goal: 'win', grades: [3600, 2400, 1800], unlock: 'normal' },
  { id: 'iron', name: 'IRON FIST', brief: 'WIN WITH MACHINES ALONE: NO BARRACKS, SO NO SOLDIERS.', level: 'normal', plan: 'random', bar: ['barracks'], goal: 'win', grades: [3600, 2400, 1800], unlock: 'kill1' },
  { id: 'citadel', name: 'HOLD THE CITADEL', brief: 'HOLD THE ORBITAL UPLINK IN THE MIDDLE FOR 5 MINUTES IN ALL, AGAINST A HARD ENEMY.', level: 'hard', plan: 'random', goal: 'hold', need: 300, grades: [3600, 1500, 1080], unlock: 'orbit' },
  { id: 'heart', name: 'ONE HEART', brief: 'NO NEW FIELD COMMANDS: GROW BY TAKING SITES, AND WIN AGAINST A HARD ENEMY.', level: 'hard', plan: 'random', bar: ['fieldCommand'], goal: 'win', grades: [3600, 2700, 2100], unlock: 'caps' },
  { id: 'sky', name: 'AGAINST THE SKY', brief: 'A BRUTAL ENEMY THAT BUILDS GUNSHIPS AND BOMBERS. KEEP YOUR HEAD AND WIN.', level: 'brutal', plan: 'air', goal: 'win', grades: [4800, 3000, 2100], unlock: 'hard' },
  { id: 'lastline', name: 'THE LAST LINE', brief: 'A BRUTAL ENEMY WITH THREE TIMES YOUR MONEY. LAST 20 MINUTES.', level: 'brutal', plan: 'random', foeStart: 3, goal: 'survive', need: 1200, grades: [600, 900, 1200], unlock: 'streak3' },
];
// The rivals: eight computer generals, each with a way of fighting of their own (the same rules and fog as any computer
// player: tenet 9), beaten one by one up the ladder. Each opens the next. A win is all it takes.
const RIVAL = (id: string, name: string, title: string, says: string, level: Challenge['level'], plan: string, unlock: string, foeStart?: number): Challenge =>
  ({ id, name, brief: `${title}: ${says}`, level, plan, goal: 'win', grades: [1e9, 1e9, 1e9], unlock, foeStart, rival: { title, says } });
export const RIVALS: Challenge[] = [
  RIVAL('rook', 'CAPTAIN ROOK', 'THE GREENHORN', 'FRESH FROM THE ACADEMY AND KEEN TO PROVE IT.', 'easy', 'random', 'win1'),
  RIVAL('hale', 'MAJOR HALE', 'THE WALL', 'DIGS IN AND SHELLS YOU FROM BEHIND HIS GUNS.', 'normal', 'siege', 'rook'),
  RIVAL('vass', 'COLONEL VASS', 'THE IRON TIDE', 'ROLLS TANKS AT YOU UNTIL SOMETHING BREAKS.', 'normal', 'armour', 'hale'),
  RIVAL('ibis', 'COMMANDER IBIS', 'THE STORM', 'OWNS THE SKY. GUNSHIPS FIRST, QUESTIONS LATER.', 'hard', 'air', 'vass'),
  RIVAL('odo', 'GENERAL ODO', 'THE ANVIL', 'SAVES EVERYTHING FOR ONE GIANT WALKING FORTRESS.', 'hard', 'colossus', 'ibis'),
  RIVAL('kade', 'GENERAL KADE', 'THE FOX', 'NEVER FIGHTS FAIR IN SPIRIT: STARTS WITH HALF AGAIN YOUR MONEY.', 'hard', 'random', 'odo', 1.5),
  RIVAL('sable', 'MARSHAL SABLE', 'THE BLADE', 'FAST, WIDE AWAKE AND RUTHLESS WITH ARMOUR.', 'brutal', 'armour', 'kade'),
  RIVAL('crane', 'WARLORD CRANE', 'THE LAST WORD', 'UNDEFEATED. BRUTAL, WITH TWICE YOUR MONEY. THE TOP OF THE LADDER.', 'brutal', 'random', 'sable', 2),
];
export const CHALLENGE: Record<string, Challenge> = Object.fromEntries([...CHALLENGES, ...RIVALS].map((c) => [c.id, c]));
// How a finished challenge went: its score (seconds) and its grade (0 none, 1 bronze, 2 silver, 3 gold)
export function graded(ch: Challenge, won: boolean, time: number): { score: number; grade: number } {
  if (ch.goal === 'survive') { const score = won ? ch.need ?? time : Math.min(time, ch.need ?? time); return { score, grade: ch.grades.filter((g) => score >= g).length }; } // (knocking them out counts as lasting the distance)
  if (!won) return { score: 0, grade: 0 };
  return { score: time, grade: ch.grades.filter((g) => time <= g).length };
}
