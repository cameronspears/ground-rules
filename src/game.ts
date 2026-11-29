// The game: a big painted map, pre-rendered pixel sprites, and the pixel-art interface,
// all drawn into one small frame that is blown up with hard square pixels.
import * as dm from './dmath'; // maths that comes out the same on every device (never the browser's own Math.sin and the like in the rules)
import { Terrain, KINDS, desert, SIZES, T, CELL, N, WEST, PAINTER, prairieAt, frontier, LIFT, YAW, YC, YS, SQ, SW, SH, MAP as MAPSIZE, CH, toScreen, toGround, shadeHex, MINI, VIEW, CAM, fromMini, insideMask, WATER_A } from './terrain';
import { hash3 } from './hash';
import { bake, facing, Sprite, LIT_FALL, SUNS, bakeFrames, turned } from './bake';
import { ART, CIVIC, LIFE, BASE, SWARM, pine, broadleaf, stump } from './art';
import { WILD, NATIONS, EXTRAS, saguaro, sagebrush, TITAN_STRIDE } from './west';
import { BARKS as WEST_BARKS, LINES as WEST_LINES } from './west/radio';
import { NATION_BARKS, NATION_LINES } from './west/nations-radio';
const model = (key: string, make: () => ModelDef, nation = false) => (nation && NATIONS[key]) || (WEST && WILD[key]) || make; // WILD WEST: the frontier look of a model, where it has one (the Plains Nations' own, for a side that plays them)
import { PRICE, Side, SIDE_NOTE, SWARM_ROLE, SWARM_VS, SWARM_SHORT, SWARM_SEATS, swarmUnit, swarmBuild, DRONE, NESTS } from './swarm';
import { BUILDS, DEF, POWER, Production, BuildDef, Job, UPLINK_TIME, EMP_R, EMP_STUN, CHARGE, INTERCEPT_RANGE, INTERCEPT_RELOAD, SCRAP_LOAD, HARVEST_RATE, UNLOAD_RATE, LAND_RATE, MARAUDER } from './build';
import { AI, Level, Plan, LEVELS } from './ai';
import { SAVE_VERSION, Slot, Codec, encoder, decoder, diff, patch, rle, unrle, writeSave, readSave, saveMetas, forgetSave, SaveMeta, makeBackup, readBackup, restoreBackup } from './save';
import { teamColors, TEAMS, ModelDef, VB } from './models';
import { type Pick, pickOf, randomName, kindOfPick, shines, rollMap, shareLink, recentMaps, noteRecent, savedMaps, isSaved, FEATURED, featuredFits, listOf, toggleSaved, foundKinds, noteFound, Previews, type Preview } from './maps';
import { findPath, sharedPath, roadRoute, pathStats, reachable, smooth, clear as clearLine } from './path';
import { Territory } from './territory';
import { audio, pick, useSide, type Pri } from './audio';
import { text, textWidth, TOUCH } from './font';
import { SpriteBatch, type Paint } from './sprites';
import { Surface, touch } from './surface';
import { setWords, ownWords } from './west/words';
import { LOOK, grade, exposure, setFilter } from './look';
import { WEAPONS, BLD_HP, DEFENCE, Shell, Blast, Tracer, Weapon, Armour, drawBlast, drawShell, drawTracer, ARROW_T } from './combat';
import { C, panel, rivets, inset, button, Button, cursor, bar, glass, plate } from './ui';
import { MainSide, type Internals } from './split';
import { type Career, type Battle, loadCareer, saveCareer, withBattle, earnedNow, award, recordBattle, rankOf, MEDAL_XP, RANKS, MEDALS, MEDAL, PAINTS, TRIMS, unlocked, rewardsOf, ordersNow, orderDone, ORDERS, weekNo, watchCareer, readCareer } from './career';
import { CHALLENGE, CHALLENGES, RIVALS, graded } from './challenges';
import { type View, type Toast, type Host, drawRecords, drawToasts, toastWords, drawNote, commander, chart, medalIcon, insignia, num } from './records';
import { hillRows } from './hills';
import { Hud } from './hud';

// Decoration (smoke, sparks, blasts, rubble, flares, wildlife and the people of the towns) draws its own random numbers,
// never Math.random: the rules' dice stay the same whatever is on screen, so a match plays out the same in the browser and
// in the headless simulator (tools/sim.mjs), and the simulator can skip the decoration without changing a fight.
const fx = (() => { let a = 0x9e3779b9; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
let SB = 150; // the side panel's width in panel pixels: set to fill the screen's height (see resize)
// Who beats whom, measured in equal-cost fights; shown on every tooltip so the system can be learned at a glance.
const VS: Record<string, [string, string]> = {
  rifle: ['ROCKET SOLDIERS', 'GRENADIERS, SCOUTS, QUAD GUNS, ALL ARMOUR'],
  rocket: ['VEHICLES, AIRCRAFT', 'RIFLEMEN, GRENADIERS, GUARD TOWERS'],
  grenadier: ['RIFLEMEN, ROCKET SOLDIERS, BUNKERS', 'SCOUTS, VEHICLES, AIRCRAFT'],
  scout: ['INFANTRY, FIELD GUNS, QUAD GUNS', 'ROCKETS, TANKS, GUNSHIPS, BUILDINGS'],
  tank: ['SCOUTS, INFANTRY, QUAD GUNS', 'ROCKETS, GUNSHIPS'],
  artillery: ['DEFENCES AND CROWDS, WITH A SPOTTER', 'ANYTHING THAT REACHES IT'],
  quad: ['AIRCRAFT, RIFLEMEN, GRENADIERS', 'TANKS, ROCKETS, SCOUTS'],
  gunship: ['EVERY GROUND UNIT', 'FLAK, ROCKETS'],
  bomber: ['BUILDINGS', 'FLAK, ROCKETS. CAN\'T HIT UNITS'],
  colossus: ['ARMIES AND ARMOUR', 'ROCKET SWARMS, EMPLACEMENTS'],
  harvester: ['', 'EVERYTHING. KEEP IT GUARDED'],
  builder: ['A LONE SOLDIER (SMALL GUN)', 'ANY REAL FORCE. KEEP IT GUARDED'],
  guardTower: ['INFANTRY', 'VEHICLES, ARTILLERY, BOMBERS'],
  emplacement: ['VEHICLES, EVEN THE COLOSSUS', 'INFANTRY, ARTILLERY, AIRCRAFT'],
  flakTower: ['AIRCRAFT, AND UNDER RADAR THE ORBITAL STRIKE AND EMP', 'EVERY GROUND UNIT'],
  empCannon: ['FORTRESSES, ARMOUR, AIRCRAFT (FOR 20 SECONDS)', 'INFANTRY, FLAK TOWERS UNDER RADAR'],
  wall: ['FUNNELLING ATTACKERS', 'HEAVY GUNS'],
};
// What each thing does for you, in plain words for someone who has never played a strategy game. Shown on the build
// panel's tooltip and on the card that comes up when you hold the mouse over one on the map.
const ROLE: Record<string, string> = {
  generator: 'MAKES POWER (+100). YOUR BUILDINGS NEED POWER TO WORK: WITHOUT ENOUGH, EVERYTHING SLOWS DOWN. THE POWER BAR AT THE TOP SHOWS HOW MUCH YOU HAVE SPARE.',
  scrapyard: 'MAKES MONEY. COMES WITH A SALVAGER TRUCK THAT GATHERS SCRAP FROM THE GROUND AND BRINGS IT HERE TO SELL.',
  barracks: 'TRAINS SOLDIERS. BUILD MORE TO TRAIN THEM FASTER.',
  line: 'ONE DRAG BUILDS A WHOLE DEFENCE LINE: JUST ENOUGH GUARD TOWERS, CANNONS AND FLAK THAT EVERY STRETCH IS COVERED AGAINST SOLDIERS, VEHICLES AND AIRCRAFT, SANDBAGS BETWEEN, AND A GAP WHEREVER A ROAD CROSSES (AND EVERY 20 SQUARES) SO YOUR ARMY CAN GET OUT. DEFENCES YOU ALREADY HAVE AND YOUR RADAR MEAN FEWER NEW ONES. DOUBLE FLAK ONCE YOU\'VE SEEN AIRCRAFT, DOUBLE CANNONS ONCE YOU\'VE SEEN ARMOUR.',
  wall: 'CHEAP SANDBAGS. DRAG TO LAY A LINE THAT STEERS ATTACKERS INTO YOUR GUNS. ACROSS A ROAD IT MAKES A ROADBLOCK.',
  guardTower: 'A MACHINE GUN THAT FIRES ON ITS OWN. GREAT AGAINST SOLDIERS, WEAK AGAINST TANKS. SPOTS SOLDIERS HIDING NEARBY. THREE DEFENCES CLOSE TOGETHER TAKE 25% LESS DAMAGE.',
  fieldCommand: 'YOUR HEADQUARTERS. TRAINS BUILDERS AND CLAIMS THE LAND AROUND IT (LAND EARNS MONEY). BUILDINGS INSIDE ITS CIRCLE WORK 25% FASTER. LOSE YOUR LAST ONE AND YOU HAVE A MINUTE TO BUILD ANOTHER.',
  depot: 'BUILDS VEHICLES: TANKS, TRUCKS AND MORE. BUILD MORE TO BUILD THEM FASTER.',
  workshop: 'UNLOCKS FIELD GUNS AND THE BIGGEST BUILDINGS.',
  derrick: 'BUILT ON OIL YOU HAVE STRUCK: GIVES POWER AND STEADY MONEY.',
  emplacement: 'A BIG CANNON THAT FIRES ON ITS OWN. STOPS TANKS FROM FAR AWAY, BUT SOLDIERS CAN WALK RIGHT UP TO IT. UNDER YOUR RADAR IT REACHES EVEN FURTHER, PAST ENEMY FIELD GUNS: PUT A FEW AT THE FRONT. THREE DEFENCES CLOSE TOGETHER TAKE 25% LESS DAMAGE.',
  reactor: 'MAKES A LOT OF POWER (+400). IF IT IS DESTROYED IT BLOWS UP, HURTING EVERYTHING NEARBY.',
  airfield: 'BUILDS AIRCRAFT: GUNSHIPS AND BOMBERS.',
  flakTower: 'AN ANTI-AIRCRAFT GUN THAT FIRES ON ITS OWN. IT CANNOT HIT ANYTHING ON THE GROUND. UNDER YOUR RADAR IT REACHES MUCH FURTHER, SO A FEW COVER A WHOLE BASE AND BOMBERS FALL BEFORE THEY DROP, AND IT HOLDS AN INTERCEPTOR THAT SHOOTS DOWN AN ORBITAL STRIKE OR EMP PULSE AIMED NEAR IT (IT RELOADS IN 2 MINUTES). THREE DEFENCES CLOSE TOGETHER TAKE 25% LESS DAMAGE.',
  radar: 'SHOWS EVERY ENEMY IN A WIDE CIRCLE AS A DOT ON YOUR RADAR (BUT NOT WHAT IT IS). FIELD GUNS CAN FIRE AT THOSE DOTS, YOUR CANNONS IN ITS CIRCLE REACH FAR ENOUGH TO HIT ENEMY FIELD GUNS SHELLING YOUR BASE, AND YOUR FLAK TOWERS IN IT REACH FURTHER TOO. SPOTS HIDING SOLDIERS NEARBY. NEEDS POWER.',
  provingGround: 'BUILDS THE COLOSSUS, A GIANT SUPER-UNIT.',
  empCannon: 'EVERY 4 MINUTES IT FIRES A PULSE: SELECT IT, THEN RIGHT-CLICK A TARGET. FOR 20 SECONDS EVERY VEHICLE, AIRCRAFT, DEFENCE AND RADAR THERE STOPS DEAD, YOURS TOO. SOLDIERS DON\'T NOTICE. OPEN A FORTRESS, THEN GO IN.',
  builder: 'PUTS UP YOUR BUILDINGS AND REPAIRS DAMAGE. A SMALL GUN KEEPS A LONE SOLDIER OFF IT.',
  rifle: 'A CHEAP SOLDIER. THE ONE TO CAPTURE BUILDINGS AND GO INTO BUNKERS. HIDES WHEN STANDING STILL IN WOODS.',
  rocket: 'A SOLDIER WITH ROCKETS: KILLS TANKS AND AIRCRAFT, BUT LOSES TO RIFLEMEN.',
  grenadier: 'A SOLDIER WITH GRENADES: BREAKS UP GROUPS OF SOLDIERS AND CLEARS THEM OUT OF BUNKERS.',
  scout: 'A FAST BUGGY THAT SEES FAR. HUNTS SOLDIERS, FINDS OIL, SPOTS HIDING UNITS. CARRIES 2 SOLDIERS. SCOUT (C) SENDS IT EXPLORING ON ITS OWN.',
  harvester: 'A SALVAGER TRUCK: GATHERS SCRAP FROM THE GROUND AND TAKES IT TO A SCRAPYARD FOR MONEY. KEEP IT SAFE.',
  tank: 'THE ALL-ROUND TANK. BEST AGAINST VEHICLES AND BUILDINGS. CARRIES 4 SOLDIERS ON A LONG MARCH.',
  quad: 'A HALF-TRACK WITH FOUR HEAVY MACHINE GUNS: SHOOTS DOWN AIRCRAFT AND SHREDS SOLDIERS. ARMOUR SHRUGS IT OFF. CARRIES 2 SOLDIERS.',
  bomber: 'BREAKS BUILDINGS WITH A LINE OF HEAVY BOMBS. NEARLY HARMLESS TO UNITS. ANTI-AIRCRAFT GUNS EAT IT.',
  colossus: 'A GIANT SUPER-UNIT THAT CRUSHES TANKS AND ARMIES. LOTS OF ROCKET SOLDIERS OR CANNONS ARE WHAT STOP ONE.',
  artillery: 'A LONG-RANGE GUN: HITS DEFENCES FROM BEYOND THEIR REACH. HELPLESS UP CLOSE.',
  gunship: 'AN AIRCRAFT THAT HUNTS UNITS WITH ROCKETS. WEAK AGAINST BUILDINGS.',
  bridge: 'A BRIDGE OVER THE WATER. EXPLOSIVES CAN BRING IT DOWN, AND BUILDERS CAN PUT IT BACK UP.',
};
// The word under each build button, so look-alike pictures can't be mixed up. At most 7 letters: that's all a button holds.
// what each build card says: its name if it fits the card, else a shortening of that same name (never a different word)
const SHORT: Record<string, [string, string]> = {
  fieldCommand: ['COMMAND', 'CMD'], generator: ['GENERATOR', 'GENRTR'], scrapyard: ['SCRAPYARD', 'SCRAP'], barracks: ['BARRACKS', 'BARRKS'],
  depot: ['DEPOT', 'DEPOT'], derrick: ['DERRICK', 'DERRCK'], workshop: ['ARSENAL', 'ARSENL'], radar: ['RADAR', 'RADAR'], airfield: ['AIRFIELD', 'AIRFLD'],
  reactor: ['REACTOR', 'REACTR'], provingGround: ['PROVING', 'PROVNG'], empCannon: ['EMP', 'EMP'], wall: ['SANDBAGS', 'WALL'], line: ['DEF LINE', 'LINE'],
  guardTower: ['GUARD TWR', 'GUARD'], flakTower: ['FLAK TWR', 'FLAK T'], emplacement: ['CANNON', 'CANNON'],
  builder: ['BUILDER', 'BUILDR'], harvester: ['SALVAGER', 'SALVGR'], rifle: ['RIFLEMAN', 'RIFLE'], rocket: ['ROCKET', 'ROCKET'], grenadier: ['GRENADIER', 'GRNDR'],
  scout: ['SCOUT', 'SCOUT'], quad: ['QUAD GUN', 'QUAD'], tank: ['TANK', 'TANK'], artillery: ['FIELD GUN', 'FLDGUN'],
  gunship: ['GUNSHIP', 'GUNSHP'], bomber: ['BOMBER', 'BOMBER'], colossus: ['COLOSSUS', 'COLOSS'],
};
// WILD WEST: the Plains Nations' own, for a side that plays them
const NATION_SHORT: Record<string, [string, string]> = {
  fieldCommand: ['COUNCIL', 'CAMP'], generator: ['FIRE LODGE', 'FIRE'], scrapyard: ['TRADING', 'TRADE'], barracks: ['WARRIORS', 'WARRS'],
  depot: ['CORRAL', 'CORRAL'], derrick: ['QUARRY', 'QUARRY'], workshop: ['BOW MAKER', 'BOWS'], radar: ['SIGNAL', 'SIGNAL'], airfield: ['NO AIR', 'NO AIR'],
  reactor: ['GREAT FIRE', 'BLAZE'], provingGround: ['HERD GRNDS', 'HERD'], empCannon: ['STAMPEDE', 'STMPD'], wall: ['BARRICADE', 'BRUSH'],
  guardTower: ['ARCHR PLT', 'ARCHR'], flakTower: ['SKY PERCH', 'PERCH'], emplacement: ['FIRE NEST', 'NEST'],
  builder: ['BUILDERS', 'BUILD'], harvester: ['TRADERS', 'TRADE'], rifle: ['ARCHER', 'ARCHR'], rocket: ['FIRE ARCHR', 'FIRE'], grenadier: ['SHIELDS', 'SHLD'],
  scout: ['RIDER', 'RIDER'], quad: ['SKY ARCHRS', 'SKY'], tank: ['LANCERS', 'LANCE'], artillery: ['VOLLEY', 'VOLLY'],
  colossus: ['GREAT HERD', 'HERD'],
};
// WILD WEST: the same, in the frontier's names (see west/words.ts)
if (WEST) Object.assign(SHORT, {
  fieldCommand: ['FORT', 'FORT'], generator: ['WINDMILL', 'WNDMIL'], scrapyard: ['STAMP MILL', 'MILL'], barracks: ['SALOON', 'SALOON'],
  depot: ['WAGON WKS', 'WAGONS'], derrick: ['GOLD MINE', 'MINE'], workshop: ['SMITHY', 'SMITHY'], radar: ['LOOKOUT', 'LOOKOT'], airfield: ['BALLOONS', 'BALOON'],
  reactor: ['STEAMWORKS', 'STEAM'], provingGround: ['IRONWORKS', 'IRONWK'], empCannon: ['TESLA', 'TESLA'], wall: ['BARRICADE', 'LOGS'],
  guardTower: ['RIFLE TWR', 'RIFLE'], flakTower: ['GATLNG TWR', 'GATL T'], emplacement: ['REDOUBT', 'REDOBT'],
  builder: ['PIONEER', 'PIONR'], harvester: ['PROSPECTOR', 'PRSPCT'], rifle: ['GUNSLINGER', 'GUNSLG'], rocket: ['BUFFALO', 'BUFFLO'], grenadier: ['DYNAMITER', 'DYNMTR'],
  scout: ['RIDER', 'RIDER'], quad: ['GATLING', 'GATLNG'], tank: ['WAR WAGON', 'WAGON'], artillery: ['CANNON', 'CANNON'],
  gunship: ['BALLOON', 'BALOON'], bomber: ['ZEPPELIN', 'ZEPPLN'], colossus: ['TITAN', 'TITAN'],
});
const GB = Math.ceil(N / 4); // unit-grid buckets per side
const ALT = 26; // how high aircraft fly, in screen pixels
// where smoke leaves a building: [x, z, height, puffs per second]
const VENTS: Record<string, [number, number, number, number][]> = WEST ? { // WILD WEST: coal smoke from the chimneys and stacks (the windmill has none)
  reactor: [[12, 14, 53, 2], [25, 14, 61, 3], [38, 14, 53, 2]], scrapyard: [[44, 14, 31, 2]], workshop: [[27, 32, 33, 2]], provingGround: [[21, 19, 39, 3]],
  powerPlant: [[12, 10, 47, 2]], cottage: [[10, 8, 18, 0.4]], cottage2: [[19, 9, 16, 0.4]],
} : { generator: [[8, 12, 40, 5]], scrapyard: [[9, 9, 40, 3]] };

// The map's paint workers start the moment the game's code loads, so they load their own code while
// the map is being made (instead of only starting once it's ready)
const EARLY: Worker[] = (() => { try { const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2)); return Array.from({ length: n }, () => new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module', name: PAINTER() })); } catch { return []; } })();
const CAMO = new Set(['rifle', 'rocket', 'grenadier', 'artillery']); // who can hide still in forest
const DETECT: Record<string, number> = { near: 2.5, scout: 6, guardTower: 6, radar: 12 }; // spotting reach, in squares
const NOTICE = 4; // squares past its reach that a unit on an attack order notices an enemy and turns aside to fight it
const HOME_R = 20; // squares: how far round its Field Command a builder takes work
const INTERCEPT = 9, LEASH = 12; // squares: how far off an idle unit goes out to meet an enemy it can see, and the most it strays from its spot doing it
const RADAR_R = 30, SWEEP = 1.6, TAU = Math.PI * 2, RADAR_CANNON = 320, RADAR_FLAK = 300; // RADAR_CANNON: a cannon emplacement's reach inside its side's radar cover: past field guns (240) shelling defences a few squares in front of it
const SIGHT_SCALE = 1.3; // fog of war a bit wider: everyone sees about a third further
const SIGHT: Record<string, number> = { tank: 6, builder: 7, rifle: 5, rocket: 5, grenadier: 5, wall: 1, reactor: 5, gunship: 7, quad: 6, radar: 7, flakTower: 7, airfield: 6, colossus: 8, provingGround: 5, empCannon: 5, bomber: 7, scout: 9, artillery: 4, harvester: 4, workshop: 4, fieldCommand: 8, guardTower: 7, emplacement: 7, commTower: 24, powerPlant: 4, repairYard: 4 }; // how far each thing sees, in squares
const SITE_GUNS: Record<string, number> = { uplink: 3, fuelDepot: 3, powerPlant: 2, motorPool: 2, commTower: 1, repairYard: 1, recruitOffice: 1 }; // marauder guns round each prize (town halls are left in peace)
const CAMP_BOUNTY = 1500; // paid for clearing a marauder camp
const BOOM: Record<string, [number, number]> = { derrick: [90, 1300], generator: [80, 1100] }; // what blows up when destroyed: reach in pixels, damage at the middle
const FIRE_SPREAD = 0.024; // chance each half second a burning square lights each wooded neighbour
// Soldiers that can ride on the outside of each kind of vehicle for a long march
const RETIRED: Record<string, string> = { juggernaut: 'tank', flak: 'quad' }; // units since retired or renamed: a save that has one gets this instead
const RETIRED_BLDS = ['interceptor']; // buildings since retired: a save that has one loses it (the flak tower took its job)
const RENAMED_SITES: Record<string, string> = { watchtower: 'commTower' }; // map sites since folded into another: a save's become that (in the same spot, the same size)
const SEATS: Record<string, number> = { tank: 4, scout: 2, quad: 2 };
const GROUND = ['type', 'elev', 'forest', 'occupied', 'scrap'] as const; // the map's tables that play changes
const AUTOSAVE = 180; // seconds of play between automatic saves
// the Game's own fields a save keeps (alongside units, buildings, the map's changes and the computer players)
const clockOf = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
// A battle's numbers. built, lost and razed are per side (razed[t]: buildings side t brought down); the rest are yours:
// units trained, destroyed and lost by kind, the sites, crates and drops you took, what you blew up, and a sample every
// 30 seconds of both armies' worth and land (the battle report's chart). Counted by the rules, so they cross to the page
// and save like any other field; only ever read, so they never change how a battle plays.
export function newStats() {
  return {
    built: [0, 0, 0, 0, 0, 0], lost: [0, 0, 0, 0, 0, 0], razed: [0, 0, 0, 0, 0, 0], time: 0,
    made: {} as Record<string, number>, kills: {} as Record<string, number>, slain: {} as Record<string, number>, fell: {} as Record<string, number>, // made: you trained; kills: by your kind that did it; slain: enemies by kind; fell: yours lost
    uplinkT: 0, caps: 0, crates: 0, drops: 0, bounties: 0, bridges: 0, hearts: 0, strikes: 0, pulses: 0, flanks: 0, vets: 0, elites: 0, bldsLost: 0, earned: 0, scrap: 0, // hearts: enemy Field Commands brought down; strikes: orbital, pulses: EMP
    peakArmy: 0, peakLand: 0, peakHubs: 0, low: 99, // low: your army's worth against the strongest enemy's at its worst (after minute 5)
    mvp: { type: '', kills: 0, rank: 0, id: 0 }, chart: [] as number[][], // chart: [seconds, your army's worth, the strongest enemy's, your land %, theirs]
  };
}
export type Stats = ReturnType<typeof newStats>;
const SAVED = ['time', 'stats', 'challenge', 'level', 'mode', 'ally', 'out', 'vx', 'vy', 'goalX', 'goalY', 'divisions', 'divT', 'prods', 'powers', 'seen', 'idleCycle', 'jobSeq', 'waitNo', 'placing', 'selBld', 'buildTab',
  'endCheck', 'vis', 'town', 'fort', 'fallen', 'reshaped', 'strikes', 'shells', 'crates', 'claimT', 'crateT', 'prize', 'prizeT', 'prizeN', 'claims', 'factions', 'stampedes', 'hadHub', 'lastStand', 'raided', 'lastLinked', 'lastHubs', 'cutT',
  'burning', 'fireT', 'camps', 'marauderT', 'cloakT', 'told', 'goalDone', 'idleCash', 'unlockT', 'okBefore', 'rules', 'endWhy', 'points',
  'patrols', 'lesson', 'helpT', 'fogT', 'landT', 'sampleAt', 'dangerT', 'danger', 'sighted', 'alertT', 'alertB', 'alertAt', 'chatT', 'radioNext', 'radioCheck', 'askedPrize', 'stampedeFx', 'pings']; // (guards and patrols, the lesson, and the clocks and short memories the rules keep: without them a loaded game plays on differently)
const ROOMY = 80; // squares a unit must be able to reach for its spot to count as open ground, not a pocket
// the squares a sight of r squares covers, as offsets (dx, dy, dx, dy ...), made once for each r
const DISCS: number[][] = [];
function discOf(r: number) { const d: number[] = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + r) d.push(dx, dy); return d; }
const PATH_WORK = 60000, REPLAN = 12000, SHARED_FAR = 12; // REPLAN: a quick search close by (a chase, a builder's spot) searches less; SHARED_FAR: squares off, past which a re-plan reads the shared map
const hash1 = (n: number) => { const x = dm.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }; // a steady random number for a seed
// One full day every ten minutes, starting mid-morning: the first dusk comes about four minutes in,
// and a 35-minute match sees three or four nights. Phase 0 is midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset.
// Each team's side for the kind of game in hand: the army or the Swarm in Standard, the army (as the Settlers) or the
// Plains Nations in the Wild West. (A setting from the other kind of game, or an old save's 'settlers', is the army.)
const sideFor = (v: string, west: boolean) => (west ? (v === 'nations' ? 'nations' : 'army') : v === 'swarm' ? 'swarm' : 'army');
const WEST_SIDE_NOTE: Record<string, string> = { // WILD WEST: the two sides, as the start screen describes them
  army: 'THE SETTLERS: GUNSLINGERS, IRON WAR WAGONS, CANNON AND AIRSHIPS. TOUGH AND HEAVY.',
  nations: 'THE PLAINS NATIONS: ARCHERS, SWIFT RIDERS, FIRE ARROWS AND THE GREAT HERD. FAST, HIDDEN AND FIERCE, BUT NO IRON AND NO AIRSHIPS.',
};
const WIND = 0.35; // WILD WEST: the way the prairie wind blows (radians on the ground): tumbleweeds go with it
const WILDLIFE = ['buffalo', 'buffaloCalf', 'coyote', 'jackrabbit']; // WILD WEST: the plains' own animals (models in west/extras.ts)
// WILD WEST: the Plains Nations' strengths (see TENETS): their riders are quicker; their foot troops hide in open scrub, not
// just woods (seen from four squares, not two and a half); fire arrows set wagons, balloons and buildings burning; they heal
// anywhere but enemy ground; and their Stampede Grounds drive a buffalo stampede down a line instead of a Tesla pulse.
const HORSES = new Set(['scout', 'tank', 'builder', 'harvester', 'camp']), RIDE = 1.12, HIDE_SEEN = 5, BURN_T = 6, BURN_DPS = { veh: 6, air: 12, bld: 10 }; // (tuned down after the first matches: the Nations won too easily)
const UNARMOURED: Record<string, number> = { tank: 1.08, colossus: 1.05 }; // WILD WEST: how much harder the Nations' riders and herd are hurt than iron would be
const STAMPEDE_SPEED = 150, STAMPEDE_R = 32, STAMPEDE_RUN = 10; // its pace (px/s), the half-width it tramples, and how many squares past the mark it runs
const BREAKS_STAMPEDE = new Set(['wall', 'guardTower', 'emplacement', 'flakTower', 'fieldCommand']); // what a stampede breaks against
const NATION_ROLE: Record<string, string> = { // WILD WEST: what's different about the Plains Nations' pieces, in plain words
  rocket: 'FIRE ARCHERS: STRONG AGAINST WAGONS AND AIRSHIPS. THEIR ARROWS SET WAGONS, BALLOONS AND BUILDINGS BURNING FOR A FEW SECONDS. WEAK AGAINST GUNSLINGERS.',
  rifle: 'ARCHERS: CHEAP AND QUICK. HIDE STANDING STILL IN OPEN SCRUB AS WELL AS WOODS, SEEN ONLY CLOSE UP OR BY SCOUTS AND LOOKOUTS.',
  grenadier: 'SHIELD WARRIORS: BREAK CROWDS AND STORM BLOCKHOUSES. HIDE STANDING STILL IN OPEN SCRUB.',
  scout: 'MOUNTED ARCHERS: THE FASTEST THING ON THE PLAINS, QUICKER THAN THE SETTLERS\' RIDERS. HUNTS FOOT TROOPS.',
  tank: 'LANCERS: ALL-ROUND RIDERS, QUICKER THAN WAR WAGONS. WEAK AGAINST FIRE ARCHERS AND GATLINGS.',
  empCannon: 'STAMPEDE GROUNDS: THE HERD GATHERS FOR 4 MINUTES. THEN SELECT THE GROUNDS AND RIGHT-CLICK A SPOT: THE HERD RUNS FROM HERE TO THERE AND ON PAST IT, TRAMPLING EVERYONE IN ITS PATH, FRIEND OR FOE. A BARRICADE, TOWER, REDOUBT OR FORT IN THE WAY BREAKS IT.',
  flakTower: 'SKY PERCH: THE ONE TOWER THE NATIONS BUILD. ITS ARCHERS SHOOT DOWN AIRSHIPS, AND UNDER YOUR SIGNAL FIRES IT HOLDS ONE FIRE ARROW FOR A LIGHTNING STRIKE COMING DOWN. IT CANNOT HIT ANYTHING ON THE GROUND.',
  fieldCommand: 'COUNCIL CAMP: CLAIMS THE LAND ROUND IT. PACK IT UP TO MOVE THE WHOLE CAMP SOMEWHERE SAFER OR RICHER, THEN SET IT UP AGAIN (10 SECONDS EACH WAY; IT CLAIMS NOTHING WHILE IT TRAVELS). THE PLAINS FEED THE NATIONS: NO POWER NEEDED, AND OPEN LAND PAYS A QUARTER MORE. NO FORTS (ONLY THE SKY PERCH) AND NO GOLD DIGGING.',
  barracks: 'WARRIOR LODGE: TRAINS FOOT WARRIORS. LODGES GO UP QUICKER AND CHEAPER THAN SETTLERS\' BUILDINGS.',
};
// WILD WEST: the Plains Nations play differently, not just look different. They live off the land and keep moving:
// no airships, no forts (towers, redoubts, barricades: only the Sky Perch, the one piece that stops a strike from the sky), no digging (prospectors and their camp) and no power to make
// (their camps just work). In return open land pays them a quarter more, and their lodges go up quicker and cheaper.
const NATION_NOT = new Set(['airfield', 'gunship', 'bomber', 'guardTower', 'emplacement', 'wall', 'line', 'scrapyard', 'harvester', 'generator', 'reactor']);
const NATION_NEEDS: Record<string, string[]> = { barracks: [], depot: ['barracks'] }; // (what stood in for the power and the digging camp)
const NATION_LAND = 1.25, LODGE_COST = 0.8, LODGE_SPEED = 1.5;
const PACK_T = 10; // seconds the Council Camp takes to pack up, and to set up again
const GOLD_STRIKE = [3000, 5000, 8000], CLAIM_R = 3; // WILD WEST: each gold rush's claim, worth more each time round, and its reach in squares
const DAY_LEN = 720, DAY_START = 0.32, SUN_STEPS = 200; // a full day and night: 12 minutes (a shadow moves one step every 1.8 seconds)
// the day's three suns (bake.ts SUNS) on the turned ground: toward the sun along the ground x and y, and up
const SUN_GROUND = SUNS.map((v) => [YC * v.x + YS * v.z, -YS * v.x + YC * v.z, v.y]);
const BAKED = [1 / 1.7, (0.9 / 1.7) * SQ]; // where the art's baked shadows fall: screen pixels right and down per pixel of height (see bake.ts SUN; down only SQ as far, as the ground is drawn squashed)
// The light at each time of day. sky: its overall colour (how dark it is, which says how strongly lamps burn); low and
// high: the light the world's dark and bright parts get (1 = as painted), so shadows can go cool while the sun stays
// warm, as film does; then saturation and contrast; water: the sky's colour as open water shows it. Night stays bright enough to read every unit: moonlit silver-blue,
// with the lamps showing true colour.
type Sky = [ph: number, sky: number[], low: number[], high: number[], sat: number, con: number, water: number[]];
const SKY: Sky[] = [
  [0.0, [112, 128, 186], [0.3, 0.37, 0.62], [0.56, 0.64, 0.86], 0.72, 1.06, [0.36, 0.46, 0.78]],
  [0.2, [116, 130, 188], [0.31, 0.38, 0.63], [0.58, 0.65, 0.87], 0.74, 1.06, [0.38, 0.48, 0.8]],
  [0.25, [196, 168, 196], [0.5, 0.48, 0.74], [1.12, 0.84, 0.82], 0.98, 1.06, [1.0, 0.7, 0.78]], // dawn: rose light, violet shade
  [0.3, [236, 222, 226], [0.84, 0.84, 0.98], [1.12, 1.0, 0.92], 1.08, 1.06, [0.84, 0.86, 1.0]], // morning
  [0.36, [252, 250, 255], [0.92, 0.97, 1.05], [1.06, 1.03, 0.96], 1.14, 1.06, [0.66, 0.84, 1.0]], // day: clean, the shade a touch teal, the sun a touch warm
  [0.62, [255, 254, 250], [0.92, 0.96, 1.04], [1.07, 1.03, 0.95], 1.14, 1.06, [0.68, 0.85, 1.0]],
  [0.7, [255, 230, 190], [0.8, 0.82, 1.0], [1.2, 1.02, 0.8], 1.2, 1.09, [1.0, 0.86, 0.62]], // golden hour
  [0.75, [252, 204, 178], [0.62, 0.55, 0.84], [1.28, 0.9, 0.62], 1.22, 1.1, [1.0, 0.6, 0.42]], // sunset: gold on the land, purple in the shade
  [0.785, [200, 140, 172], [0.44, 0.42, 0.72], [1.0, 0.66, 0.68], 1.02, 1.08, [0.8, 0.5, 0.72]], // dusk: rose
  [0.83, [124, 132, 190], [0.32, 0.38, 0.64], [0.6, 0.66, 0.9], 0.8, 1.06, [0.38, 0.46, 0.82]], // blue hour
  [1.0, [112, 128, 186], [0.3, 0.37, 0.62], [0.56, 0.64, 0.86], 0.72, 1.06, [0.36, 0.46, 0.78]],
];
const LAST_STAND = 60; // seconds to raise or take a Field Command after losing the last one
// Game modes, picked on New Game: STANDARD is the game as designed (and the only one the computer's fair-play promise covers);
// the others are the player's own choice for easy fun or a brutal challenge, named at the top of the sidebar all game.
// build: how much faster your side builds and trains; endless: your money never runs out; see: no fog; pace: the whole battle
// runs this many times as fast; unlock: every building from the start; clock: real seconds
// until the game ends and whoever holds the most ground wins; survive: a survival clock, the best time kept; goal: the title card as a game starts;
// earn/start/hit: enemy computers' income, starting money and damage, times this; sudden: no last stand for you.
interface Rules { name: string; tag: string; icon: string; note: string; goal: string; auto?: boolean; unlock?: boolean; clock?: number; survive?: boolean; build?: number; endless?: boolean; see?: boolean; pace?: number; earn?: number; start?: number; hit?: number; sudden?: boolean }
// AUTOPILOT's call-ins, bought with points from the fighting: POINT_SHARE of a unit's price to your troops that destroy it, and the same to you when you lose it, so the worse it goes the more you can call in
const POINT_SHARE = 0.06;
const VOLUMES: [string, number][] = [['OFF', 0], ['QUIET', 0.35], ['NORMAL', 0.8], ['LOUD', 1.25]]; // (the sound's master level; NORMAL is what it always was)
// (an exposure curve, see exposure in look.ts: black stays black, the rest brightens, the highlights ease off instead of
// burning out. The browser applies it as it shows the battlefield, so it costs nothing to draw; the panel and menus stay as they
// are. In play it rides on the colour grade's filter (grade in look.ts); on the title, with no grade, it is the filter)
const BRIGHTS: [string, number][] = [['NORMAL', 0], ['BRIGHT', 0.7], ['BRIGHTER', 1.4]];
const AUTO_EARN = 1.1; // (AUTOPILOT: the enemy earns this much more than your general, so left alone it slowly loses; 5% came out even once a computer on your side gathered before striking like the enemy, and 15% was a rout once armies doubled and the general answered its own radio questions in the enemy's favour)
const RADIO_T = 20; // seconds to answer the general before it does the safe thing
// The lesson's words where a phone's screen differs from the big one's (its clicks are already taps: see font.ts)
// A phone's round buttons, and the small marks in its chips
const GLYPHS: Record<string, string[]> = { // the small marks drawn inside chips (the round buttons have drawn pictures: see pic)
  push: ['#..#...', '.#..#..', '..#..#.', '...#..#', '..#..#.', '.#..#..', '#..#...'],
  x: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  sleep: ['......####', '........#.', '.......#..', '#####.####', '...#......', '..#.......', '.#........', '#####.....'],
};
function glyph(ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, col: string, s = 2) { // centred on cx, cy, each dot s pixels, with a dark edge
  const g = GLYPHS[name]; if (!g) return;
  const w = g[0].length * s, h = g.length * s, x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
  for (const [c, o] of [[C.ink, 1], [col, 0]] as const) { ctx.fillStyle = c; g.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (row[i] === '#') ctx.fillRect(x0 + i * s + o, y0 + j * s + o, s, s); }); }
}
function orb(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string, down: boolean) { // a round button: dark rim, lit top edge (pressed: no light, a pixel lower)
  const o = down ? 1 : 0;
  for (let dy = -r; dy <= r; dy++) { const hw = Math.floor(Math.sqrt(r * r - dy * dy)); ctx.fillStyle = C.ink; ctx.fillRect(cx - hw, cy + dy + o, hw * 2 + 1, 1); }
  for (let dy = -r + 1; dy <= r - 1; dy++) { const hw = Math.floor(Math.sqrt((r - 1) * (r - 1) - dy * dy)); ctx.fillStyle = !down && dy < -r + 4 ? 'rgba(255,255,255,0.22)' : fill; ctx.fillRect(cx - hw, cy + dy + o, hw * 2 + 1, 1); if (!down && dy < -r + 4) { ctx.fillStyle = fill; ctx.globalAlpha = 0.75; ctx.fillRect(cx - hw, cy + dy + o, hw * 2 + 1, 1); ctx.globalAlpha = 1; } }
}
// The phone's BUILD picture: a real hammer, tilted as if mid-swing, a steel head lit from above on a wooden handle (worked out
// pixel by pixel once, then copied: at this size a drawn shape reads better than a letter-like glyph)
const HAMMERS = new Map<number, { x: number; y: number; c: string }[]>();
function hammer(ctx: CanvasRenderingContext2D, cx: number, cy: number, dim: boolean, size = 1.18) { // size: 1.18 on the big button, smaller in the arc
  let HAMMER = HAMMERS.get(size);
  if (!HAMMER) {
    const k = Math.SQRT1_2, at = new Map<string, string>();
    for (let y = -19; y <= 19; y++) for (let x = -19; x <= 19; x++) {
      const px = (x + 0.5) / size - 4.5, py = (y + 0.5) / size + 4.5, u = (px + py) * k, v = (px - py) * k; // u along the head, v up the handle toward it
      let c = '';
      if (u >= -8.5 && u <= 7.5 && v >= -3 && v <= (u > 5 ? 4.2 : 3.4)) c = u > 5 ? (v > 1.5 ? '#c4c8d0' : '#7c818b') : v > 1.6 ? '#e2e5ea' : v > -0.8 ? '#a9aeb8' : '#6c717c'; // the head (its striking face a shade apart)
      else if (u >= -8.5 && u < -6 && v > -3 && v < 3.4) c = '';
      else if (Math.abs(u) <= (v < -13 ? 2.1 : 1.6) && v >= -17.5 && v < -3) c = v < -13 ? (u > 0.4 ? '#5a3a20' : '#7a5030') : u > 0.4 ? '#8a5a2c' : '#c88f4c'; // the handle, a darker grip at the end
      if (c) at.set(x + ',' + y, c);
    }
    const out: { x: number; y: number; c: string }[] = [];
    for (const key of [...at.keys()]) { const [x, y] = key.split(',').map(Number); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = (x + dx) + ',' + (y + dy); if (!at.has(n)) { at.set(n, C.ink); } } }
    for (const [key, c] of at) { const [x, y] = key.split(',').map(Number); out.push({ x, y, c }); }
    out.sort((a, b) => (a.c === C.ink ? 0 : 1) - (b.c === C.ink ? 0 : 1)); // (the outline first, the colours over it)
    HAMMER = out; HAMMERS.set(size, out);
  }
  ctx.globalAlpha = dim ? 0.5 : 1;
  for (const p of HAMMER) { ctx.fillStyle = p.c; ctx.fillRect(cx + p.x, cy + p.y, 1, 1); }
  ctx.globalAlpha = 1;
}
// The phone's round-button pictures, drawn as shapes a pixel at a time (worked out once per colour, then copied), each with a
// dark edge and a shade, and centred on its circle by what it actually covers, so nothing sits off to one side.
type Shade = 0 | 1 | 2; const sq = (v: number) => v * v; // nothing, the colour, its shade
const seg = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))); return Math.sqrt(sq(px - ax - t * dx) + sq(py - ay - t * dy)); };
const ring = (px: number, py: number, r: number) => Math.sqrt(px * px + py * py) - r;
const inPoly = (px: number, py: number, pts: number[][]) => { let in_ = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) in_ = !in_; } return in_; };
const STAR = [[0, -7], [1.8, -2.4], [6.7, -2.2], [2.9, 0.9], [4.2, 5.7], [0, 2.9], [-4.2, 5.7], [-2.9, 0.9], [-6.7, -2.2], [-1.8, -2.4]];
const PICS: Record<string, (x: number, y: number) => Shade> = {
  stop: (x, y) => (Math.max(Math.abs(x), Math.abs(y)) <= 4.6 && !(Math.abs(x) > 3.6 && Math.abs(y) > 3.6 && sq(Math.abs(x) - 3.6) + sq(Math.abs(y) - 3.6) > 1.1) ? (x + y > 2 ? 2 : 1) : 0),
  amove: (x, y) => { const d = Math.abs(ring(x, y, 5)); if (Math.sqrt(x * x + y * y) < 1.3) return 1; if (d < 0.8) return 1; if ((Math.abs(x) < 0.8 && Math.abs(y) > 2.6 && Math.abs(y) < 7.6) || (Math.abs(y) < 0.8 && Math.abs(x) > 2.6 && Math.abs(x) < 7.6)) return 1; return 0; },
  guard: (x, y) => (inPoly(x, y, [[-5.5, -5.5], [5.5, -5.5], [5.5, 0], [3.5, 4], [0, 6.8], [-3.5, 4], [-5.5, 0]]) ? (x > 0.2 ? 2 : 1) : 0),
  fallBack: (x, y) => { if (inPoly(x, y, [[0, -6.6], [6.8, -0.4], [-6.8, -0.4]])) return 1; if (Math.abs(x) <= 4.6 && y > -0.6 && y <= 5.8) return Math.abs(x) < 1.4 && y > 1.6 ? 0 : x > 1.5 ? 2 : 1; return 0; }, // home
  scout: (x, y) => { const e = Math.abs(x) <= 7 && Math.abs(y) <= 4.2 * (1 - sq(x / 7.2)); if (!e) return 0; const r = Math.sqrt(x * x + y * y); return r < 1.3 ? 0 : r < 3 ? 2 : 1; }, // an eye
  push: (x, y) => (seg(x, y, -5, -4.8, -0.6, 0) < 1.1 || seg(x, y, -0.6, 0, -5, 4.8) < 1.1 || seg(x, y, 0.6, -4.8, 5, 0) < 1.1 || seg(x, y, 5, 0, 0.6, 4.8) < 1.1 ? 1 : 0), // onward: two chevrons
  halt: (x, y) => (seg(x, y, 5, -4.8, 0.6, 0) < 1.1 || seg(x, y, 0.6, 0, 5, 4.8) < 1.1 || seg(x, y, -0.6, -4.8, -5, 0) < 1.1 || seg(x, y, -5, 0, -0.6, 4.8) < 1.1 ? 1 : 0), // call back: the chevrons turned home
  cancel: (x, y) => (seg(x, y, -4.6, -4.6, 4.6, 4.6) < 1.2 || seg(x, y, 4.6, -4.6, -4.6, 4.6) < 1.2 ? 1 : 0),
  tick: (x, y) => (seg(x, y, -6, 0.2, -2, 4.4) < 1.7 || seg(x, y, -2, 4.4, 6.4, -5) < 1.7 ? 1 : 0),
  empty: (x, y) => { if (Math.abs(x + 3) <= 3.4 && Math.abs(y) <= 5.4 && !(Math.abs(x + 3) <= 1.9 && y > -3.8)) return 2; if (seg(x, y, -1, 0, 5.4, 0) < 0.9 || seg(x, y, 6, 0, 2.6, -3.4) < 0.9 || seg(x, y, 6, 0, 2.6, 3.4) < 0.9) return 1; return 0; }, // out of the door
  pack: (x, y) => (Math.abs(x) <= 5.4 && Math.abs(y) <= 4.6 ? (Math.abs(x) < 0.8 || Math.abs(y + 1.6) < 0.7 ? 2 : 1) : 0), // a crate, taped
  pitch: (x, y) => (inPoly(x, y, [[0, -6.4], [6.6, 5.2], [-6.6, 5.2]]) ? (inPoly(x, y, [[0, -0.6], [2.4, 5.4], [-2.4, 5.4]]) ? 0 : x > 0 ? 2 : 1) : 0), // a lodge
  sell: (x, y) => { const r = Math.sqrt(x * x + y * y); if (r > 6.4) return 0; if (r > 5.2) return 2; const S = ['.###.', '#.#..', '.###.', '..#.#', '.###.']; const i = Math.floor(x + 2.5), j = Math.floor((y + 3.2) / 1.3); return i >= 0 && i < 5 && j >= 0 && j < 5 && S[j][i] === '#' ? 2 : 1; }, // a coin
  ask: (x, y) => (seg(x, y, -3, -2.6, -2, -4.6) < 1.1 || seg(x, y, -2, -4.6, 1.6, -4.8) < 1.1 || seg(x, y, 1.6, -4.8, 3, -2.6) < 1.1 || seg(x, y, 3, -2.6, 0, 0.2) < 1.1 || seg(x, y, 0, 0.2, 0, 1.8) < 1.1 || Math.sqrt(x * x + sq(y - 4.8)) < 1.3 ? 1 : 0),
  star: (x, y) => (inPoly(x, y, STAR) ? (x > 0 ? 2 : 1) : 0),
  train: (x, y) => (y <= 1.2 && x * x + sq(y - 1.2) <= 38 ? (x > 1.6 ? 2 : 1) : y > 1.2 && y <= 3 && Math.abs(x) <= 7.6 ? 2 : y > 3 && y <= 5.6 && Math.abs(Math.abs(x) - 4.6) < 0.8 ? 1 : 0), // a soldier's helmet: train troops
};
const picCache = new Map<string, { x: number; y: number; c: string }[]>();
function pic(ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, col: string, shade: string, k = 1) { // k: how much bigger (worked out afresh at that size, not blown up)
  const key = name + col + shade + k; let pts = picCache.get(key);
  if (!pts) {
    const f = PICS[name] ?? PICS.stop, at = new Map<string, string>();
    const m = Math.ceil(9 * k); for (let y = -m; y < m; y++) for (let x = -m; x < m; x++) { const v = f((x + 0.5) / k, (y + 0.5) / k); if (v) at.set(x + ',' + y, v === 2 ? shade : col); }
    for (const k of [...at.keys()]) { const [x, y] = k.split(',').map(Number); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1]]) { const n = (x + dx) + ',' + (y + dy); if (!at.has(n)) at.set(n, C.ink); } } // a dark edge, a little heavier below and right
    const all = [...at].map(([k, c]) => { const [x, y] = k.split(',').map(Number); return { x, y, c }; });
    const x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x)), y0 = Math.min(...all.map((p) => p.y)), y1 = Math.max(...all.map((p) => p.y));
    const ox = Math.round((x0 + x1 + 1) / 2), oy = Math.round((y0 + y1 + 1) / 2); // (centred by what it covers)
    pts = all.map((p) => ({ x: p.x - ox, y: p.y - oy, c: p.c })).sort((a, b) => (a.c === C.ink ? 0 : 1) - (b.c === C.ink ? 0 : 1));
    picCache.set(key, pts);
  }
  for (const p of pts) { ctx.fillStyle = p.c; ctx.fillRect(cx + p.x, cy + p.y, 1, 1); }
}
const PHONE_SAY: [RegExp, string][] = [[/IN THE PANEL ON THE RIGHT/, 'UNDER BUILD, THE BIG BUTTON BOTTOM RIGHT'], [/NOW CLICK ON OPEN GROUND NEAR YOUR BUILDER TO PUT IT THERE\./, 'SLIDE IT ONTO OPEN GROUND NEAR YOUR BUILDER, THEN TAP THE TICK.'],
  [/CLICK GENERATOR, THEN CLICK THE GROUND TO PLACE IT/, 'TAP BUILD, GENERATOR, THEN SLIDE IT INTO PLACE AND TAP THE TICK'], [/AT THE TOP RIGHT/, 'AT THE TOP LEFT'], [/OPEN THE ARMY TAB AND CLICK/, 'TAP IT, THEN TAP'],
  [/CARD ON THE RIGHT/g, 'CARD ON THE LEFT'], [/OR DRAG A BOX AROUND THEM/, 'OR HOLD, THEN DRAG A BOX ROUND THEM'], [/ \(HOLD THE MOUSE OVER ANYTHING TO SEE WHAT IT DOES\.\)/, ' (HOLD A FINGER ON ANYTHING TO SEE WHAT IT DOES.)']];
function wrapTo(str: string, w: number) { const out: string[] = []; let line = ''; for (const word of str.split(' ')) { const t = line ? line + ' ' + word : word; if (line && textWidth(t) > w) { out.push(line); line = word; } else line = t; } if (line) out.push(line); return out; }
const CALLS: Record<string, { name: string; cost: number; note: string }> = {
  reinforce: { name: 'REINFORCE', cost: 1200, note: '2 TANKS, 2 RIFLEMEN AND 2 ROCKET SOLDIERS ARRIVE AT ONCE AT YOUR MOST FORWARD SITE.' },
  barrage: { name: 'BARRAGE', cost: 1500, note: 'CLICK IT, THEN CLICK THE MAP: SHELLS RAIN ON THE SPOT FOR A FEW SECONDS. DEADLY TO AN ENEMY CROWD.' },
  orbital: { name: 'ORBITAL STRIKE', cost: 4000, note: 'CLICK IT, THEN CLICK THE MAP: A HUGE BLAST FROM ORBIT A FEW SECONDS LATER. IT ONLY DENTS A FIELD COMMAND.' },
};
const MODES: Record<string, Rules> = {
  standard: { name: 'STANDARD', tag: 'THE FULL WAR', icon: 'fieldCommand', note: 'THE GAME AS DESIGNED. SUGGESTED.', goal: 'KNOCK DOWN THEIR FIELD COMMANDS. KEEP YOURS.' },
  sandbox: { name: 'SANDBOX', tag: 'BUILD ANYTHING', icon: 'builder', note: 'EASY FUN: ENDLESS MONEY, INSTANT BUILDING, EVERY BUILDING UNLOCKED AND THE WHOLE MAP IN VIEW. BUILD ANYTHING.', goal: 'ENDLESS MONEY. BUILD ANYTHING.', build: 20, endless: true, see: true, unlock: true },
  blitz: { name: 'BLITZ', tag: '10-MINUTE WAR', icon: 'scout', note: 'A 10-MINUTE WAR: EVERYTHING RUNS THREE TIMES AS FAST FOR EVERY SIDE, AND WHOEVER HOLDS THE MOST GROUND WHEN THE CLOCK RUNS OUT WINS.', goal: 'MOST GROUND IN 10 MINUTES WINS', pace: 3, clock: 600 },
  autopilot: { name: 'AUTOPILOT', tag: 'YOU COMMAND', icon: 'fieldCommand', note: 'A COMPUTER GENERAL RUNS YOUR SIDE, BUT THE ENEMY EARNS MORE: LEFT ALONE, YOU LOSE. YOU MAKE THE BIG CALLS: ITS PLAN AND STANCE, ITS QUESTIONS ON THE RADIO, AND THE CALL-INS AND STRIKES ONLY YOU CAN USE.', goal: 'YOUR GENERAL FIGHTS. YOU MAKE THE BIG CALLS.', auto: true, earn: AUTO_EARN },
  west: { name: 'WILD WEST', tag: 'GOLD AND GUNS', icon: 'rifle', note: 'THE FULL WAR ON THE FRONTIER: PRAIRIE AND DESERT AND GOLD RUSHES. PLAY THE SETTLERS (FORTS, GOLD AND STEAM) OR THE PLAINS NATIONS (QUICK RIDERS WHO LIVE OFF THE LAND), AGAINST EITHER.', goal: 'KNOCK DOWN THEIR FIELD COMMANDS. KEEP YOURS.' },
  nightmare: { name: 'NIGHTMARE', tag: 'SURVIVE', icon: 'colossus', note: 'HOW LONG CAN YOU LAST? THE ENEMY EARNS TRIPLE, HITS HALF AGAIN AS HARD, AND YOU GET NO LAST STAND. YOUR BEST TIME IS KEPT.', goal: 'SURVIVE AS LONG AS YOU CAN', survive: true, earn: 3, start: 2, hit: 1.5, sudden: true },
};
// How each mode's card looks on the New Game page: its sky (top band first), its ground (fill, top edge) and its colour
const MODE_LOOK: Record<string, { sky: string[]; ground: [string, string]; glow: string; accent: string }> = {
  standard: { sky: ['#3a2c3c', '#6a3c3a', '#a0503a', '#c8703a'], ground: ['#3a3424', '#5a5034'], glow: 'rgba(255,210,110,0.55)', accent: '#f0c030' },
  sandbox: { sky: ['#3a78b8', '#4a8ac8', '#62a0d4', '#82b8e0'], ground: ['#3c6a2c', '#5a8a3c'], glow: 'rgba(255,255,230,0.45)', accent: '#7ee08a' },
  blitz: { sky: ['#a03a18', '#c85820', '#e07c28', '#f0a038'], ground: ['#4a3420', '#6a4a2c'], glow: 'rgba(255,230,140,0.5)', accent: '#ffb030' },
  west: { sky: ['#4a2a3a', '#8a3a2a', '#c8602a', '#e8a048'], ground: ['#8a5a32', '#b8824a'], glow: 'rgba(255,200,120,0.55)', accent: '#e8a048' },
  autopilot: { sky: ['#14303a', '#1e4450', '#2e5e66', '#4a7e7a'], ground: ['#1c2a24', '#3e5446'], glow: 'rgba(170,255,230,0.35)', accent: '#5ae0c0' },
  nightmare: { sky: ['#0c0a18', '#141028', '#1e1636', '#2a1a3c'], ground: ['#120e14', '#24182a'], glow: 'rgba(190,110,255,0.4)', accent: '#c070ff' },
};
// Who stands in each mode's card picture: a model, where it stands (across and down, in model pixels from the middle; the
// further back, the smaller (size) and the more it fades into the haze: 0 to 1), and its side and heading when not ours heading right. They're
// scaled together to fit FIT (the picture's most width and height, in screen pixels; MODE_FIT for a mode that differs).
interface Cast { m: string; x: number; y: number; haze?: number; size?: number; team?: number; left?: boolean } // (size: smaller further back)
const cast = (m: string, x: number, y: number, haze?: number, o: Partial<Cast> = {}): Cast => ({ m, x, y, haze, ...o });
const MODE_CAST: Record<string, Cast[]> = {
  // the whole war: your field command with the base behind it and a tank in front
  standard: [cast('barracks', -50, -12, 0.25, { size: 0.6 }), cast('depot', 50, -12, 0.25, { size: 0.6 }), cast('fieldCommand', 0, -4), cast('tank', 26, 8, 0, { size: 1.2 })],
  // a builder in front of a street of different buildings
  sandbox: [cast('generator', -46, -14, 0.2, { size: 0.55 }), cast('barracks', -16, -16, 0.2, { size: 0.55 }), cast('radar', 16, -16, 0.2, { size: 0.55 }), cast('workshop', 46, -14, 0.2, { size: 0.55 }), cast('builder', 0, 6, 0, { size: 1.6 })],
  // horsemen riding in under a desert sunset, a gunslinger standing ready
  west: [cast('scout', -40, -10, 0.25, { size: 0.7 }), cast('scout', -12, -2, 0.1, { size: 1 }), cast('scout', 22, 4, 0, { size: 1.35 }), cast('rifle', 46, 8, 0, { size: 2 })],
  // scouts racing in, one after another
  blitz: [cast('scout', -34, -10, 0.25, { size: 0.6 }), cast('scout', -14, -5, 0.1, { size: 0.85 }), cast('scout', 12, 0, 0, { size: 1.25 })],
  // your base running itself: a builder at work, an army heading out, a gunship overhead
  autopilot: [cast('radar', -40, -12, 0.2, { size: 0.6 }), cast('fieldCommand', -4, -10, 0.1, { size: 0.7 }), cast('builder', -26, 6), cast('tank', 18, 4), cast('tank', 40, 8, 0, { size: 0.9 })],
  // the enemy's Colossus looming over one of your tanks
  nightmare: [cast('colossus', 18, -4, 0, { team: 1, left: true }), cast('tank', -46, 8)],
};
MODE_CAST.armoury = [cast('generator', -10, -16, 0, { size: 0.55 }), cast('tank', -8, 2, 0, { size: 1.15 }), cast('scout', 24, 10, 0, { size: 1.1 })]; // (the ARMOURY's paint cards: your army in each paint)
MODE_CAST.armourySmall = MODE_CAST.armoury;
const MODE_FIT: Record<string, [number, number]> = { armoury: [120, 70], armourySmall: [96, 40], standard: [400, 46], sandbox: [400, 46], blitz: [92, 42], autopilot: [400, 44], nightmare: [400, 58] }, FIT: [number, number] = [80, 44]; // (most fit by height and may run off both sides)
// AUTOPILOT: the big calls you can give your general
const STANCE: Record<'hold' | 'own' | 'attack', { label: string; tip: string; said: string }> = {
  hold: { label: 'BUILD', tip: 'BUILD UP: YOUR GENERAL EXPANDS AS FAST AS IT CAN: NEW FIELD COMMANDS SOONER, MORE BUILDERS AND SALVAGERS, AND THE ARMY GUARDS ALL YOUR LAND AND BUILDERS. NO ATTACKS ON THEIR BASE (ONE UNDER WAY COMES HOME).', said: 'Understood. We grow, and hold what\'s ours.' },
  own: { label: 'AUTO', tip: 'YOUR GENERAL DECIDES WHEN TO ATTACK, THE WAY THE ENEMY\'S DOES.', said: 'Leave it with me.' },
  attack: { label: 'ATTACK', tip: 'ATTACK NOW: EVERYTHING READY GOES IN AT ONCE, AND EVERY NEW WAVE FOLLOWS AS SOON AS IT\'S READY. A BEATEN WAVE STILL PULLS BACK TO REPAIR, THEN GOES STRAIGHT BACK IN.', said: 'All units, attack!' },
};
// How your money gets spent (the row over the build cards)
type Spend = 'hand' | 'smart';
const SPEND: Record<Spend, { label: string; title: string; tip: string; said: string }> = {
  hand: { label: 'BY HAND', title: 'SPEND BY HAND', tip: 'YOU CHOOSE EVERY BUILDING AND UNIT. A FACTORY STOPS WHEN ITS QUEUE RUNS OUT, UNLESS YOU SET IT TO REPEAT (SELECT IT, THEN REPEAT OVER ITS UNITS).', said: 'Factories stop when their queues run out.' },
  smart: { label: 'SMART', title: 'SMART SPEND', tip: 'A GENERAL SPENDS YOUR MONEY FOR YOU: POWER, SCRAPYARDS, FACTORIES, DEFENCES, BUILDERS, SALVAGERS, AND AN ARMY MIX THAT ANSWERS WHAT THE ENEMY FIELDS. YOU STILL COMMAND THE ARMY, AND YOU CAN STILL BUILD WHAT YOU LIKE.', said: 'Smart spend: I\'ll handle the money. The army is yours.' },
};
// The card pictures are seen from low down, nearly side-on, to stand in front of a horizon (the game's own view looks down
// at 45 degrees, which looked wrong against a sky): every model turned to head right, a little towards you, and tipped
// towards the camera
const CARD_YAW = Math.PI * 0.12, CARD_TILT = -0.42;
const CO_SIZE = 8, DIV_SIZE = 32, CO_KIND: Record<string, string> = { barracks: 'INF', depot: 'ARM', airfield: 'AIR', provingGround: 'SUP' }; // companies of up to 8; a division takes 4 full ones, then the next starts
const TOWN = 9, FORT = 6; // town-centre reach and fortified-line spacing, in squares
const LINE_DEPTH = 2, LINE_GATE = 20, LINE_MAX = 240; // a defence line: under fire 2 squares before the line, a 2-square gate after 20 solid ones, 240 squares at most
const STEP = 1 / 20; // seconds of play in one step of the battle's rules
const WORDS = 40, PUFFS = 15000; // at most so many FLANKED words on screen, and so many puffs of smoke, dust and sparks in the air (the oldest go first)
const DOT = ['#6ab8ff', '#ff5a40', '#d8d4c8', '#7ad860', '#ffc040', '#d07ae0']; // each side's colour on the radar and icons
const FLAG = [['#5a8ac0', '#3a5a80'], ['#c85040', '#8a3428'], ['#d8d4c8', '#9a968a'], ['#5a9a40', '#3a6a28'], ['#d0a038', '#8a6a20'], ['#a060b0', '#6a3a78']];
// how many sides and whether it's teams, read before the map is made (the map's symmetry depends on it)
function storedPlayers() { try { const n = Number(localStorage.getItem('conquer-players')); return n >= 2 && n <= 4 ? n : 2; } catch { return 2; } }
const CAR_PAINT = [0xc8a840, 0x5a7a9a, 0x8a3a2a, 0xd8d4c8].map(teamColors);
const SHIRTS = [0xa86a3a, 0x6a8a5a, 0xc8c0a8].map(teamColors);
// What each capturable site does once your infantry take it.
const HIGH: Record<string, Weapon> = Object.fromEntries(Object.entries(WEAPONS).map(([k, w]) => [k, { ...w, range: w.range * 1.15 }])); // a weapon fired from a plateau: 15% more reach
const GLOW_T = 2.5; // seconds newly won ground glows
const BODY_T = 12; // seconds a fallen soldier lies on the ground (the last two fading)
const SITE_REACH = 7; // a captured site's own reach: it claims the land round it and links your buildings nearby
const CAPTURE: Record<string, { name: string; tip: string; garrison?: number }> = {
  motorPool: { name: 'Motor Pool', tip: 'CAPTURE IT WITH SOLDIERS: IT HANDS YOU A TANK, THEN ANOTHER EVERY 90 SECONDS.' },
  recruitOffice: { name: 'Recruiting Office', tip: 'CAPTURE IT WITH SOLDIERS: IT HANDS YOU 3 RIFLEMEN, THEN 2 MORE EVERY MINUTE.' },
  bunker: { name: 'Bunker', tip: 'SEND UP TO 3 SOLDIERS INSIDE AND THEY SHOOT FROM COVER.', garrison: 3 },
  fuelDepot: { name: 'Fuel Depot', tip: 'CAPTURE IT WITH SOLDIERS: IT PAYS YOU $8 A SECOND WHILE YOU HOLD IT.' },
  uplink: { name: 'Orbital Uplink', tip: 'CAPTURE AND HOLD IT WITH SOLDIERS: IT CHARGES AN ORBITAL STRIKE EVERY 3 MINUTES. THEN SELECT IT AND RIGHT-CLICK A TARGET.' },
  townHall: { name: 'Town Hall', tip: 'CAPTURE IT WITH SOLDIERS: THE TOWN TRADES WITH YOU, $5 A SECOND.' },
  powerPlant: { name: 'Power Plant', tip: 'CAPTURE IT WITH SOLDIERS: +250 FREE POWER WHILE YOU HOLD IT.' },
  commTower: { name: 'Comm Tower', tip: 'CAPTURE IT WITH SOLDIERS: YOU SEE FAR ACROSS THE MAP.' },
  repairYard: { name: 'Repair Yard', tip: 'CAPTURE IT WITH SOLDIERS: IT REPAIRS YOUR UNITS PARKED NEARBY.' },
};

interface UnitDef {
  name: string; hp: number; speed: number; turn: number; radius: number; crush: boolean; vehicle: boolean; facings: number; track: number; weapon?: string; air?: boolean; weapon2?: string; // weapon2: a second gun that fires on its own
  barks: { select: string[]; move: string[]; attack?: string[] }; // attack: what it shouts when sent at the enemy (else a general line)
}
const DEFS: Record<string, UnitDef> = {
  tank: {
    name: 'Battle Tank', hp: 400, speed: 36, turn: 2.2, radius: 10, crush: true, vehicle: true, facings: 32, track: 5, weapon: 'cannon',
    barks: { select: ['Armour\'s warm.', 'Point me at something.', 'Forty tons of opinion.', 'Tank crew. Mostly awake.', 'Loaded and waiting.', 'Turret\'s oiled.', 'We go through, not around.', 'Who ordered the big gun?'], move: ['Rolling.', 'Out of my way, scenery.', 'Mind the paint.', 'Shortcut. Through that wall.', 'Treads moving.', 'Mud? What mud?', 'Rolling heavy.', 'Making new roads.'], attack: ['Firing!', 'On the way!', 'Knock knock!', 'Reload, fire again!', 'Eat steel!', 'Ding! Next!'] },
  },
  harvester: {
    name: 'Salvager', hp: 600, speed: 22, turn: 1.6, radius: 11, crush: true, vehicle: true, facings: 32, track: 5,
    barks: { select: ['Scrap is money.', 'One man\'s wreck...', 'Back in my day, we walked.', 'Bins are empty, sonny.', 'Where\'s the junk?', 'Junk is my business.', 'Treasure is treasure.', 'Got rust? I want it.'], move: ['Heavy load, slow road.', 'Moving out.', 'Off to dig.', 'My knees say no. Going anyway.', 'Hauling.', 'Junkyard bound.', 'Smells like money.', 'Loaded and lumbering.'] },
  },
  builder: {
    name: 'Builder', hp: 500, speed: 22, turn: 1.8, radius: 10, crush: true, vehicle: true, facings: 32, track: 5, weapon2: 'sidearm',
    barks: { select: ['Hard hat on.', 'What are we building?', 'Got plans, sonny?', 'Builder here. Talk slow.', 'Seen worse. Built worse.', 'Coffee first? No? Fine.', 'Forty years of building.', 'Pass me that hammer.'], move: ['On my way.', 'Bringing the toolbox.', 'Mind the scaffolding.', 'Hold your horses, going.', 'These old legs still work.', 'Off to fix something.', 'Back aches, boots move.', 'Shortcut through the mud.'] },
  },
  rocket: {
    name: 'Rocket Soldier', hp: 50, speed: 21, turn: 12, radius: 3, crush: false, vehicle: false, facings: 8, track: 0, weapon: 'rocket',
    barks: { select: ['Tube\'s loaded.', 'Seen any armour?', 'I eat tanks.', 'Show me steel.', 'Got a tin can for me?', 'Armour-piercing mood.', 'Point me at metal.', 'Love the smell of exhaust.'], move: ['Hauling the tube.', 'Heavy tube, short legs.', 'Relocating.', 'Tanks fear me. Rightly.', 'Moving.', 'Tube\'s heavy. Moving.', 'Shoulder hurts. Going.', 'Hunting metal.'], attack: ['Rocket away!', 'Backblast clear!', 'Crack that shell!', 'Scratch one tank!', 'Hello, tin can!', 'Tube\'s hot!'] },
  },
  scout: {
    name: 'Scout Buggy', hp: 180, speed: 52, turn: 4, radius: 8, crush: false, vehicle: true, facings: 32, track: 2, weapon: 'mg',
    barks: { select: ['Engine\'s warm.', 'Fastest thing out here.', 'Where we headed?', 'Need eyes? I got two.', 'Wheels up!', 'Gas tank\'s full.', 'I go fast, you stay safe.', 'Wheels, wheels, wheels.'], move: ['Floor it!', 'Hold on to something.', 'Seatbelts are optional.', 'Gone.', 'Back before you miss me.', 'Zooming!', 'Hang on to your hat.', 'Speed is armour.'], attack: ['Hit and run!', 'Drive-by!', 'Too fast for \'em!', 'Keep moving, keep shooting!', 'Pew pew!', 'Drive by and wave!'] },
  },
  artillery: {
    name: 'Field Gun', hp: 200, speed: 24, turn: 1.4, radius: 10, crush: false, vehicle: true, facings: 32, track: 4, weapon: 'howitzer',
    barks: { select: ['Give me coordinates.', 'Long way to be dangerous.', 'Gun crew standing by.', 'Distance is a feeling.', 'Range it for me.', 'Kettle\'s on, gun\'s hot.', 'Pick a hill. Any hill.', 'We reach out and touch.'], move: ['Relocating the gun.', 'Slow and steady.', 'Keep the scouts close.', 'Hitching the gun.', 'Mind my good gun.', 'Mind the wheels.', 'Packing up the gun.', 'Old gun, old legs.'], attack: ['Shot out!', 'Adjust fire!', 'Splash incoming!', 'Rounds downrange!', 'Fire for effect!', 'Shell out, cover ears!'] },
  },
  grenadier: {
    name: 'Grenadier', hp: 70, speed: 21, turn: 12, radius: 3, crush: false, vehicle: false, facings: 8, track: 0, weapon: 'grenade',
    barks: { select: ['Who\'s hiding?', 'Got a present for them.', 'Pin\'s in. For now.', 'Bang, coming up.', 'Knock knock.', 'Got pins, got problems.', 'Boom is my love language.', 'Need a door opened?'], move: ['Mind the satchel.', 'Right behind you.', 'Keeping low.', 'Satchel\'s heavy. Don\'t ask.', 'On my way.', 'Sneaking.', 'Clink clink, moving.', 'Mind the boom bag.'], attack: ['Frag out!', 'Smoke \'em out!', 'Catch!', 'Out the windows!', 'Fire in the hole!', 'Duck and cover!'] },
  },
  gunship: {
    name: 'Gunship', hp: 280, speed: 80, turn: 3, radius: 9, crush: false, vehicle: true, facings: 32, track: 0, weapon: 'gunrockets', air: true,
    barks: { select: ['Rotors turning.', 'Where do you want the rain?', 'Eyes in the sky.', 'Gunship on station.', 'Fuelled and angry.', 'Chopper ready.', 'Air support, at your service.', 'Blades spinning.'], move: ['Inbound.', 'Low and fast.', 'Over the river we go.', 'Banking now. Hold your lunch.', 'On approach.', 'Skimming the trees.', 'Nose down, going.', 'Rotor wash coming.'], attack: ['Guns, guns, guns!', 'Rockets away!', 'Strafing run!', 'Here comes the rain!', 'Hosing them down!', 'Bringing the thunder!'] },
  },
  quad: {
    name: 'Quad Gun', hp: 260, speed: 36, turn: 1.8, radius: 12, crush: true, vehicle: true, facings: 32, track: 5, weapon: 'quad', weapon2: 'flak',
    barks: { select: ['Watching the skies.', 'Anything with rotors.', 'Flak ready.', 'Sky\'s mine.', 'Birds, beware.', 'Clouds look suspicious.', 'Eyes up, always.', 'Nothing flies today.'], move: ['Rolling.', 'Keeping up.', 'Moving the guns.', 'Repositioning.', 'Covering you.', 'Guns up, moving.', 'Following the sky.', 'Truck rolling.'], attack: ['Air contact!', 'Fill the sky!', 'Flak up!', 'Bring it down!', 'Clear the skies!', 'Swat it!'] },
  },
  bomber: {
    name: 'Bomber', hp: 420, speed: 66, turn: 1.6, radius: 12, crush: false, vehicle: true, facings: 32, track: 0, weapon: 'bombs', air: true,
    barks: { select: ['Bomb bay loaded.', 'Mark the target.', 'Heavy payload.', 'Bomber on station.', 'Point me at a building.', 'Bombs are polished.', 'Big bird ready.', 'Need a parking lot made?'], move: ['Holding course.', 'On the bomb run.', 'Inbound.', 'Steady... steady.', 'Course set.', 'Climbing.', 'Lining up.', 'Cruising altitude.'], attack: ['Bombs away!', 'Special delivery!', 'Doors open!', 'Drop, drop, drop!', 'Rain it down!', 'Bombs gone!'] },
  },
  colossus: {
    name: 'Colossus', hp: 12000, speed: 18, turn: 0.8, radius: 22, crush: true, vehicle: true, facings: 32, track: 9, weapon: 'colossus', weapon2: 'colossusFlak',
    barks: { select: ['The earth trembles.', 'Point. I will flatten.', 'Colossus stands.', 'I am the siege.', 'Speak, small one.', 'Tiny commander. Speak.', 'I cast a long shadow.', 'Mountains envy me.'], move: ['Onward.', 'Nothing stands.', 'Make way.', 'Mind your toes.', 'Advancing.', 'Step. Step. Step.', 'Pardon the crater.', 'The earth complains.'], attack: ['Erase it.', 'Bring it down.', 'Fall.', 'Ruin.', 'Be dust.', 'Kneel.'] },
  },
  rifle: {
    name: 'Rifleman', hp: 75, speed: 24, turn: 12, radius: 3, crush: false, vehicle: false, facings: 8, track: 0, weapon: 'rifle',
    barks: { select: ['Still breathing.', 'What\'s the job?', 'Boots laced.', 'Rifleman here.', 'Point and I\'ll walk.', 'Locked and loaded.', 'Ready, sir!', 'Who are we shooting?'], move: ['Moving.', 'On the double.', 'Hoofing it.', 'Are we there yet?', 'Eyes up, moving.', 'Feet hurt. Moving.', 'Double time!', 'Following orders.'], attack: ['Contact!', 'Light \'em up!', 'Put rounds on it!', 'Open fire!', 'Hit the deck and fire!', 'Suppressing!'] },
  },
};
// WILD WEST: the Plains Nations' Council Camp packed up and on the move: no weapon, slow, the heart of its side while it travels
DEFS.camp = { name: 'Council Camp', hp: BLD_HP.fieldCommand, speed: 16, turn: 1.4, radius: 14, crush: false, vehicle: true, facings: 32, track: 3,
  barks: { select: ['The camp is ready to move.', 'Where do the herds go?', 'Lead on.', 'The people follow.'], move: ['We move.', 'Breaking trail.', 'The camp follows.', 'On to new grass.'] } };
if (WEST) { for (const [k, b] of Object.entries(WEST_BARKS)) if (DEFS[k]) DEFS[k].barks = b; DEFS.colossus.track = 0; } // WILD WEST: each unit's frontier lines (west/radio.ts); the Titan walks, it leaves no tread

// SWARM: a Swarm side's own numbers (see swarm.ts); the army's are DEF and DEFS
const SDEFS: Record<string, UnitDef> = { ...Object.fromEntries(Object.entries(DEFS).map(([k, d]) => [k, swarmUnit(k, d)])), drone: DRONE, hiveDrone: { ...DRONE, weapon: 'hiveDrone' } }; // (a Hive's drone is drawn as any drone, with its own payload)
const SDEF: Record<string, BuildDef> = Object.fromEntries(Object.entries(DEF).map(([k, d]) => [k, swarmBuild(d)]));
const SBUILDS = BUILDS.map((d) => SDEF[d.key]);
// what split.ts needs of this file: the Unit class, a fresh unit to read its fields from (made without using up an id), the classes kept with their methods
export function internals(): Internals { return { Unit, sample: () => { const u = new Unit('rifle', DEFS.rifle, 0, 0, 0); nextId--; return u; }, classes: { Production } as Record<string, new () => object> }; }

let nextId = 1;
class Unit {
  mother: Unit | null = null; brood = -1; nest = 0; idleT = 0; // SWARM: a drone's truck; a drone truck's time towards its next drone (-1: not yet stocked) and the drones home in its cells; how long a drone has been without a target
  stun = 0; // switched off by an EMP until then (vehicles and aircraft)
  burn = 0; // (WILD WEST) on fire from a fire arrow until then
  base: Bld | null = null; // a builder's home: the Field Command it works for (it takes jobs round there, and goes back when idle)
  post: [number, number] | null = null; // where an idle unit stood before it went out to meet an enemy (it comes back here)
  cant = new Map<Bld, number>(); siteTries = 0; // builders: sites this one couldn't get to (until when it leaves them be), and tries at the current one
  id = nextId++; gone = false; hp: number; heading = Math.PI * 1.75; tHead = Math.PI * 1.75;
  path: [number, number][] = []; goal: [number, number] | null = null;
  squeeze = 0; // until when it's squeezing past someone in a tight spot
  rejoined = false; // its last hold-up was met by finding its way back onto its route (another, with no headway since, plans afresh)
  lc = -1; // the square it was last seen on (on entering a new one it checks the way to its next point is still open)
  selected = false; moving = false; trackAcc = 0; stuck = 0; bob = 0; scan = 0; scanTo = 0; dust = 0; enter: Bld | null = null;
  cargo = 0; unloading = false; // salvagers
  revT = -99; // when its engine was last heard (builders and salvagers rumble now and then as they drive)
  home: [number, number] | null = null; // marauders: the spot they guard and drift back to
  hitAt = -99; // when it last took damage (home ground repairs only out of the fight)
  queue: [number, number][] = []; pace = 0; avoid = 0; progT = 0; px0 = 0; py0 = 0; pw: [number, number] | null = null; pd = 0; // progT: watching for a unit that has a route but isn't getting anywhere (from where it stood, px0 py0, and how far it was then, pd, from its next point, pw) // avoid: times it gave up on a goal
  strike: Unit | Bld | null = null; // marching on this target, to hit it once there
  spot: [number, number] | null = null; // riding: its own place at the end of the march (once off, it walks there, into the soldiers' row)
  ride: Unit | null = null; seat = 0; riders: Unit[] = []; wave: { members: Unit[]; first: number } | null = null; mopUp: [number, number] | null = null; gather: { members: Unit[]; first: number; go: [number, number]; released: boolean } | null = null; // infantry riding on a vehicle for a long march (and the vehicle's passengers)
  buildSite: Bld | null = null; hold = false; rest = 0; moved = false; // builders: the construction site they're working on; hold: sent somewhere by you, so it rests there a while (until rest) before taking the next job // waypoints still to visit; group pace (0 = own speed)
  flashAt = -99; stepN = 0; // when a blast last hit it (it flashes white); the Colossus's footstep count
  px = NaN; py = NaN; qx = NaN; qy = NaN; // where it stood when the last two steps finished (drawn sliding from one to the other: see render)
  lx = NaN; ly = NaN; fwd = 0; lurch = 0; lurchV = 0; // vehicles (looks only): where it was last frame, its speed ahead, and the hull rocking on its springs (pixels along its heading)
  cloak = 0; firedAt = -99; // cloak: which alliances can't see it right now (a bit each); firedAt: when it last shot
  face: number | null = null; // the way to turn once it arrives (the front of its formation)
  xp = 0; kills = 0; reload2 = 0; target2: Unit | Bld | null = null; // kills: enemies it has destroyed (the battle report's best unit)
  turret: boolean | null = null; // whether its model has a turret that swings on its own (see turreted) // veterancy: the damage it has dealt; the second gun
  get rank() { if (this.mother) return 0; const m = Math.max(this.def.hp, (DEF[this.type]?.cost ?? 0) * 2); return this.xp >= m * 8 ? 3 : this.xp >= m * 3 ? 2 : this.xp >= m ? 1 : 0; } // a rank for dealing its own health (or its price, if that's more) in damage, then three and eight times it (kills went only to the last hit, so 95% of units never ranked)
  fallBack = false; scouting = false; flankT = 0; // falling back: running home, not shooting, harder to hit; flankT: when 'FLANKED' last showed over it
  target: Unit | Bld | null = null; forced = false; amove = false; reload = 0; scanT = Math.random() * 0.3; chase = 0; chaseTo: [number, number, [number, number] | undefined] | null = null; // combat (chaseTo: the target's spot when its chase route was planned, and that route's end)
  constructor(public type: string, public def: UnitDef, public team: number, public x: number, public y: number) { this.hp = def.hp; }
}
interface Tree { x: number; y: number; v: number; fall: number; dir: number; i: number } // i: its place in the map's own list (for saving)
interface Bld { inside?: { type: string; hp: number; xp: number; kills: number }[]; gone?: boolean; job?: number; failedBy?: Set<Unit>; blocked?: number; type: string; team: number; cx: number; cy: number; w: number; h: number; name: string; garrison: number; timer: number; rise: number; rally: [number, number] | null; pw?: number;
  hp: number; max: number; reload: number; tHead: number; target: Unit | Bld | null; dying: number; seen?: boolean;
  cleared?: boolean; drive?: boolean; holder?: number; ammo?: number; idle?: number; hitAt?: number; stun?: number; burn?: number; camp?: 'packing' | 'pitching' } // hitAt: when a blast last hit it (it shudders) // idle: seconds a marked site has waited for a builder // interceptors in stock
// Civilians, cars and animals going about their day.
interface Division { units: Unit[]; fresh: Unit[]; since: number; feed: boolean; companies: Unit[][]; attack?: boolean } // attack: pushing on the enemy on its own (ATK) // companies: its units in groups of up to 8, by the kind of factory that made them
interface Agent { kind: string; x: number; y: number; heading: number; look: Sprite[]; speed: number; home: [number, number]; goal: [number, number] | null; wait: number; scared: number; route?: [number, number][]; ri?: number; dir?: number; step: number; hidden?: number; shelter?: boolean; doors?: [number, number][]; streets?: (ax: number, ay: number, bx: number, by: number) => [number, number][]; stuckT?: number; tries?: number; lx?: number; ly?: number } // hidden: sheltering indoors; shelter: running for a door
type Look = { body: Sprite[]; turret?: Sprite[]; def: ModelDef; frames?: Sprite[][] }; // frames: the body through its loop (legs walking, a wheel turning: see west/pose.ts)
// The picture for a moment of a loop counted in radians (a unit's bob, an animal's step): one frame per share of a full turn
const frameAt = (frames: Sprite[][], phase: number) => frames[Math.floor((phase * frames.length) / (Math.PI * 2)) % frames.length];

// Each unit's symbol at the furthest zoom, as rectangles (x, y, w, h, ...) about its middle: soldiers a dot, scouts a small
// diamond, tanks and quads a diamond, the Colossus a huge one, artillery a triangle, aircraft an arrow, workers a square
const ICON_SHAPES = { dot: [-1, -1, 2, 2], square: [-2, -2, 4, 4], smallDiamond: [-1, -2, 2, 4, -2, -1, 4, 2], diamond: [-1, -3, 2, 6, -2, -2, 4, 4, -3, -1, 6, 2], huge: [-2, -6, 4, 12, -4, -4, 8, 8, -6, -2, 12, 4], triangle: [-1, -3, 2, 2, -2, -1, 4, 2, -3, 1, 6, 2], arrow: [-1, -3, 2, 2, -3, -1, 6, 2, -3, 1, 2, 2, 1, 1, 2, 2] };
const ICONS: Record<string, number[]> = { rifle: ICON_SHAPES.dot, rocket: ICON_SHAPES.dot, grenadier: ICON_SHAPES.dot, scout: ICON_SHAPES.smallDiamond, tank: ICON_SHAPES.diamond, quad: ICON_SHAPES.diamond, colossus: ICON_SHAPES.huge, bomber: ICON_SHAPES.arrow, artillery: ICON_SHAPES.triangle, harvester: ICON_SHAPES.square, builder: ICON_SHAPES.square, gunship: ICON_SHAPES.arrow };

// A unit's symbol in one colour, drawn once into a little picture (ICON_O: where its middle is): a dark edge round its
// rectangles, then the colour, then rocket soldiers' and quads' dark pip (anti-armour, anti-air) and workers' gold
const ICON_O = 7, iconCache = new Map<string, HTMLCanvasElement>();
function iconOf(type: string, colour: string) {
  const key = type + colour; let c = iconCache.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = ICON_O * 2 + 1;
    const g = c.getContext('2d')!, pts = ICONS[type] ?? ICONS.rifle, O = ICON_O;
    g.fillStyle = C.ink; for (let k = 0; k < pts.length; k += 4) g.fillRect(O + pts[k] - 1, O + pts[k + 1] - 1, pts[k + 2] + 2, pts[k + 3] + 2);
    g.fillStyle = colour; for (let k = 0; k < pts.length; k += 4) g.fillRect(O + pts[k], O + pts[k + 1], pts[k + 2], pts[k + 3]);
    if (type === 'rocket' || type === 'quad') { g.fillStyle = C.ink; g.fillRect(O, O, 1, 1); }
    if (type === 'harvester' || type === 'builder') { g.fillStyle = C.gold; g.fillRect(O - 1, O - 1, 2, 2); }
    iconCache.set(key, c);
  }
  return c;
}

// Smoke, dust and sparks: a big battle has tens of thousands in the air at once, so they're kept in flat lists (a number
// each, side by side), not one little object apiece; added one at a time as objects, as everywhere always has (push).
type Puff = { x: number; y: number; vx: number; vy: number; t: number; life: number; c: string; s: number; g?: number };
export class Puffs {
  n = 0; x = new Float64Array(256); y = new Float64Array(256); vx = new Float32Array(256); vy = new Float32Array(256); t = new Float32Array(256); life = new Float32Array(256); g = new Float32Array(256);
  s = new Uint8Array(256); c = new Uint16Array(256); glow = new Uint8Array(256); // c: which colour (cols); glow: a muzzle flash or spark, which light up round them
  cols: string[] = []; private colIx = new Map<string, number>();
  push(...ps: Puff[]) {
    for (const p of ps) {
      if (this.n >= PUFFS) this.drop(PUFFS >> 3); // (at the ceiling: the oldest eighth, the most faded, makes way)
      if (this.n === this.x.length) for (const k of ['x', 'y', 'vx', 'vy', 't', 'life', 'g', 's', 'c', 'glow'] as const) { const a = this[k], b = new (a.constructor as Float64ArrayConstructor)(a.length * 2); b.set(a); (this as Record<string, unknown>)[k] = b; }
      let ci = this.colIx.get(p.c); if (ci === undefined) { ci = this.cols.length; this.cols.push(p.c); this.colIx.set(p.c, ci); }
      const i = this.n++;
      this.x[i] = p.x; this.y[i] = p.y; this.vx[i] = p.vx; this.vy[i] = p.vy; this.t[i] = p.t; this.life[i] = p.life; this.g[i] = p.g ?? 0; this.s[i] = p.s; this.c[i] = ci;
      this.glow[i] = p.life <= 0.06 || p.c === '#ff9a30' ? 1 : 0;
    }
    return this.n;
  }
  get length() { return this.n; }
  private drop(k: number) { for (const a of [this.x, this.y, this.vx, this.vy, this.t, this.life, this.g, this.s, this.c, this.glow]) a.copyWithin(0, k, this.n); this.n -= k; }
  // a step of their lives: drifting, falling where they fall, and the spent ones dropped (the rest keep their order)
  age(dt: number) {
    const { x, y, vx, vy, t, life, g, s, c, glow } = this; let k = 0;
    for (let i = 0; i < this.n; i++) {
      const ti = t[i] + dt; if (ti >= life[i]) continue;
      if (g[i]) vy[i] += g[i] * dt;
      x[k] = x[i] + vx[i] * dt; y[k] = y[i] + vy[i] * dt; vx[k] = vx[i]; vy[k] = vy[i]; t[k] = ti; life[k] = life[i]; g[k] = g[i]; s[k] = s[i]; c[k] = c[i]; glow[k] = glow[i]; k++;
    }
    this.n = k;
  }
}

// A small picture written pixel by pixel: px(w) clears it to w by w and hands back its pixels (one number each, as
// rgba32 makes them), done() puts them on the picture to draw
function pixelLayer() {
  const c = document.createElement('canvas'); let img: ImageData | null = null, px = new Uint32Array(0), was = new Uint32Array(0);
  return {
    px(w: number) { if (c.width !== w) { c.width = c.height = w; img = null; } if (!img) { img = c.getContext('2d')!.createImageData(w, w); px = new Uint32Array(img.data.buffer); was = new Uint32Array(0); } px.fill(0); return px; },
    done() { // (sent to the graphics card only when a dot moved: most frames none has, and sending it was most of the side panel's time)
      let same = was.length === px.length; for (let i = 0; same && i < px.length; i++) if (px[i] !== was[i]) same = false;
      if (!same) { c.getContext('2d')!.putImageData(img!, 0, 0); was = px.slice(); }
      return c;
    },
  };
}
const RGBA32 = new Map<string, number>();
function rgba32(hex: string) { // '#rrggbb' as one pixel's number (the bytes go red, green, blue, alpha in memory)
  let v = RGBA32.get(hex);
  if (v === undefined) { const n = parseInt(hex.slice(1), 16); v = ((255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0; RGBA32.set(hex, v); }
  return v;
}

// Things to draw, nearest last: sorted by depth (y), ties kept in the order given, exactly as sorting the things
// themselves would, and many times faster (a big war has tens of thousands of things to draw). Each depth, rounded
// to a millionth of a pixel, is packed with the thing's place in the list into one number and those are sorted as
// plain numbers; then the few runs that rounded alike are put in their exact order.
const DEPTH_IX = 1 << 18, DEPTH_FRAC = 1 << 20, DEPTH_LOW = -2048, DEPTH_HIGH = 30000; // (2^18 things at most; depths beyond the range sort exactly, just slower)
let depthKeys = new Float64Array(0);
function byDepth<T extends { y: number }>(items: T[]): T[] {
  const n = items.length, dy = (t: T) => (t.y === t.y ? t.y : Infinity); // (no depth: last)
  if (n >= DEPTH_IX) return [...items].sort((a, b) => dy(a) - dy(b));
  if (depthKeys.length < n) depthKeys = new Float64Array(n * 2);
  const k = depthKeys.subarray(0, n);
  for (let i = 0; i < n; i++) k[i] = Math.round((Math.min(DEPTH_HIGH, Math.max(DEPTH_LOW, dy(items[i]))) - DEPTH_LOW) * DEPTH_FRAC) * DEPTH_IX + i;
  k.sort();
  const out = new Array<T>(n);
  for (let i = 0; i < n; i++) out[i] = items[k[i] % DEPTH_IX];
  for (let a = 0; a < n; ) { // runs that rounded to the same depth: in exact order (insertion sort keeps equals in list order)
    const q = Math.floor(k[a] / DEPTH_IX); let b = a + 1;
    while (b < n && Math.floor(k[b] / DEPTH_IX) === q) b++;
    for (let i = a + 1; i < b; i++) { const t = out[i], y = dy(t); let j = i - 1; while (j >= a && dy(out[j]) > y) { out[j + 1] = out[j]; j--; } out[j + 1] = t; }
    a = b;
  }
  return out;
}

export class Game {
  canvas = document.createElement('canvas'); // the battlefield (a WebGL surface: see drawFrame)
  over = document.createElement('canvas'); overCtx = this.over.getContext('2d')!; // a clear canvas laid over it, for what's drawn after the fog
  surface: Surface | null = null; // (made at the first frame drawn: the simulator draws none)
  ctx: CanvasRenderingContext2D = this.overCtx; // what the drawing code draws on just now: the surface, the canvas over it, or the side panel (see withHud)
  // the interface has its own layer and pixel size, independent of the battlefield's zoom
  hud = document.createElement('canvas');
  hctx = this.hud.getContext('2d')!;
  kH = 3; HW = 640; HH = 360;
  // The map: its name (three words, as maps.ts makes them, or whatever words or number it came from) and its 64-bit seed.
  // A new map every game; ?seed= in the address picks one (a number or words); a save being loaded, a restart or the map
  // picker hands its own over
  seedName: string = (() => { let s = ''; try { s = sessionStorage.getItem('conquer-seed') ?? ''; sessionStorage.removeItem('conquer-seed'); } catch {} return pickOf(s || new URLSearchParams(location.search).get('seed') || randomName()).name; })();
  seed: string = pickOf(this.seedName).seed;
  players = storedPlayers();
  terrain = ((t0) => { const t = new Terrain(this.seed, this.players); genMs = Math.round(performance.now() - t0); return t; })(performance.now());
  ground0 = GROUND.map((k) => this.terrain[k].slice()); // the map's tables as made: a save keeps only what play changed
  // Every unit on the field. A unit taken off (drop) is only marked: the list is rebuilt without the marked ones the next
  // time anyone reads it, once for all the step's dead (a big battle loses dozens a step, and each rebuilt all ten thousand)
  private all: Unit[] = []; private culled = false;
  get units(): Unit[] { if (this.culled) { this.culled = false; this.all = this.all.filter((o) => !o.gone); } return this.all; }
  set units(v: Unit[]) { this.all = v; this.culled = false; }
  trees: Tree[][] = Array.from({ length: N }, () => []); // by cell row
  blds: Bld[] = [];
  // Baked pictures. Only what the title screen shows is baked before it; the rest bakes in the
  // background while you're on the menu, and anything asked for before its turn is baked there and then.
  bakeLater = new Map<string, () => void>(); // a picture's name -> the job that bakes it
  private lazy<V>(pre = ''): Record<string, V> { const o: Record<string, V> = {}; return new Proxy(o, { get: (_, k) => { if (typeof k === 'string' && !(k in o)) this.bakeLater.get(pre + k)?.(); return o[k as string]; }, has: (_, k) => { if (typeof k === 'string' && !(k in o)) this.bakeLater.get(pre + k)?.(); return k in o; } }); }
  looks: Record<string, Look> = this.lazy<Look>();
  treeLooks: { stand: Sprite; fall: Sprite[][] }[] = [];
  stumpLook: Sprite;
  lifeLooks: Record<string, Sprite[]> = {}; lifeWalk = new Map<Sprite[], Sprite[][]>(); // lifeWalk: an animal's or a person's steps, by its standing look
  agents: Agent[] = [];
  birds: { x: number; y: number; vx: number; vy: number; n: number; seed: number }[] = [];
  hoverBld: Bld | null = null;
  FW = 640; FH = 360; k = 3; zoomStep = Number(this.setting('zoom', '0')) || 0;
  vx = 0; vy = 0; goalX = 0; goalY = 0;
  state: 'loading' | 'title' | 'play' | 'paused' | 'won' | 'lost' = 'loading';
  level: Level = (() => { try { return (localStorage.getItem('conquer-level') as Level) || 'easy'; } catch { return 'easy'; } })(); // (until you pick one: a first game is against easy, as tenet 2 promises a beginner can win)
  // skirmish settings, kept between games
  setting(k: string, d: string) { try { return localStorage.getItem('conquer-' + k) ?? d; } catch { return d; } }
  store(k: string, v: string) { try { localStorage.setItem('conquer-' + k, v); } catch {} }
  mode = this.setting('mode', 'ffa'); size = ((v) => (SIZES.includes(v) ? v : N))(Number(this.setting('size', String(N)))); money = Number(this.setting('money', '6000')); plan = this.setting('plan', 'random'); hints = this.setting('hints', 'on') === 'on';
  // who you play and who the enemy plays (allies play your side): in Standard the army or the Swarm, in the Wild West the
  // Settlers (the army, redrawn) or the Plains Nations. Kept as chosen; sideFor reads it for the kind of game in hand.
  side = this.setting('side', 'army'); foe = this.setting('foe', 'army');
  factions: string[] = []; // each team's side, set as the game starts (a save brings its own)
  nations(team: number) { return WEST && this.factions[team] === 'nations'; }
  // which look a tree has: any of them; on the Wild West map, cottonwoods and sagebrush out on the prairie, saguaros and sagebrush in the desert
  treeLook(i: number, x: number, y: number) {
    if (!WEST) return (hash1(i) * this.treeLooks.length) | 0;
    const h = hash1(i), grass = prairieAt(x, y) > 0.5;
    return (grass ? (h < 0.6 ? 8 + ((h * 5) | 0) % 3 : 2 + ((h * 37) | 0) % 6) : (h < 0.25 ? (h * 8) | 0 : 2 + ((h * 37) | 0) % 6)) % this.treeLooks.length; // (the simulator keeps fewer looks: any will do there)
  }
  speedOf(u: Unit) { return u.def.speed * (this.nations(u.team) && HORSES.has(u.type) ? RIDE : 1); } // (WILD WEST: the Nations' horses are quicker)
  barred(key: string, team: number) { return (this.nations(team) && NATION_NOT.has(key)) || (team === 0 && !!CHALLENGE[this.challenge]?.bar?.includes(key)); } // (WILD WEST: what the Nations never build; a challenge battle: what it bars you)
  challenge = ''; // a challenge battle being fought (challenges.ts), or ''
  short(key: string) { return (this.nations(0) && NATION_SHORT[key]) || (this.swarm(0) && SWARM_SHORT[key]) || SHORT[key]; } // a build card's name: yours
  needsOf(key: string, team: number) { const n = this.catalog(team)[key]?.needs ?? []; return this.nations(team) ? NATION_NEEDS[key] ?? n : n; } // what has to stand first
  sideName(v: string, west = this.rules === 'west') { const s = sideFor(v, west); return west ? (s === 'nations' ? 'NATIONS' : 'SETTLERS') : s.toUpperCase(); }
  sideNote(v: string, west = this.rules === 'west') { const s = sideFor(v, west); return west ? WEST_SIDE_NOTE[s] : SIDE_NOTE[s as Side]; }
  rules = ((v) => (v in MODES ? v : 'standard'))(this.setting('rules', 'standard')); // the game mode (MODES); a save keeps its own
  get R() { return MODES[this.rules] ?? MODES.standard; }
  ai: AI | null = null; ais: AI[] = []; out = new Set<number>(); // computer players; sides knocked out
  menuRects: { id: string; x: number; y: number; w: number; h: number }[] = [];
  // Your service record (career.ts), on the page only: the record itself; the medals this battle has earned so far and
  // their toasts; once it ends, its report; and the SERVICE RECORD screen when it's open over the title or the end
  // screen (view: null when closed; BACK closes it, where you were).
  service = { career: loadCareer() as Career, during: [] as string[], orders: [] as string[], toasts: [] as Toast[], checkAt: 0, report: null as null | { battle: Battle; rankWas: number; at: number }, view: null as View | null };
  loadStep = 0; loadTotal = 1;
  mouse = { x: 0, y: 0, hx: 0, hy: 0, down: false, sx: 0, sy: 0, drag: false, mid: false, last: 0, lx: 0, ly: 0, in: false, onMap: false, rdown: false, rsx: 0, rsy: 0 }; // rdown, rsx, rsy: a right-drag and where it began (map pixels)
  keys = new Set<string>();
  divisions: (Division | null)[] = [{ units: [], fresh: [], since: 0, feed: true, companies: [] }, null, null, null, null]; divT = 0; // up to five standing divisions, on keys 1-5. The 1st starts empty and takes every new fighting unit, so your army is one card from the first soldier
  prods = [0, 1, 2, 3, 4, 5].map(() => new Production()); // per side (2, neutral, is unused)
  get prod() { return this.prods[0]; }
  powers = [0, 1, 2, 3, 4, 5].map(() => ({ made: 0, used: 0 }));
  // how well a side's power covers what it uses: short of power, everything runs that much slower
  powerEff(team: number) { if (this.nations(team)) return 1; const p = this.powers[team]; // (WILD WEST: the Nations need no power)
     return p.used <= p.made ? 1 : Math.max(0.25, p.made / p.used); }
  get power() { return this.powers[0]; }
  pathBudget = 30; // routes that may be planned this frame
  linePath: [number, number][] = []; // a defence line being dragged: the squares the cursor has passed over
  lineCache: { at: number; n: number; plan: ReturnType<Game['linePlan']> } | null = null;
  sighted = { air: 0, armour: 0 }; // enemy aircraft and armour you've seen lately: a defence line's mix follows it
  planFrom: [number, number] | null = null; // the planner: the ground point where a drag of wall or buildings started
  seen = { x0: 0, y0: 0, x1: -1, y1: -1 }; // the box (in squares) round all the ground you've ever seen: the camera keeps to it
  placeWhy = ''; // why the building in hand can't go where the cursor is
  idleCycle = 0; sellArm: Bld | null = null; sellT = 0; helpT = 0; jobSeq = 0; waitNo = new Map<Bld, number>(); // waitNo: each waiting job's place in line (shown on its site)
  placing: BuildDef | null = null;  // a finished structure waiting to be put down
  selBld: Bld | null = null;
  icons: Record<string, Sprite> = this.lazy<Sprite>('icon:');
  buildTab: 'structure' | 'unit' = 'structure';
  slots: { def: BuildDef; x: number; y: number; w: number; h: number }[] = [];
  tabs: { id: 'structure' | 'unit' | 'general' | 'build' | 'train'; x: number; y: number; w: number; h: number }[] = [];

  gushers: { x: number; y: number; t: number; big: boolean }[] = [];
  shells: Shell[] = []; blasts: Blast[] = []; tracers: Tracer[] = []; fires: { x: number; y: number; t: number; s: number }[] = [];
  aiming: null | 'attack' | 'guard' | 'barrage' | 'orbital' = null; // a click on the map is waited for: where to attack-move, or what to guard
  guardFrom: [number, number] | null = null; // guard aiming: where the press was (a drag is a patrol line)
  endCheck = 1;
  vis = new Uint8Array(N * N); // your side's view: 0 never seen, 1 seen before, 2 in sight now
  lit: number[] = []; litOf: Uint8Array | null = null; // the squares of vis updateFog lit last time (all the 2s, unless litOf isn't vis)
  fogT = 0; fogMini = document.createElement('canvas');
  town = new Set<Bld>(); fort = new Set<Bld>(); // town centre and fortified line bonuses (see updateLand)
  territory = new Territory(); landT = 0; landMini = document.createElement('canvas'); // who owns what, and its picture on the radar
  stats = newStats(); // the battle's numbers, for the end screen, the battle report and the medals (see newStats)
  private _bark: { who: string; line: string; t: number; pri?: Pri } = { who: '', line: '', t: 0 };
  get bark() { return this._bark; }
  set bark(b) { const L = this.nations(0) ? NATION_LINES : WEST_LINES; if (WEST && L[b.line]) b = { ...b, line: L[b.line] }; this._bark = b; if (b.t > 0) audio.voice(b.who, b.line, b.pri); } // every line on screen comes over the radio (pri: 0 a unit answering a click, 1 answering an order, else news)
  markers: { x: number; y: number; t: number }[] = [];
  words: { x: number; y: number; t: number; s: string }[] = []; // short words rising off the battlefield (FLANKED)
  gained: { cells: number[]; t: number; x: number; y: number; pay: number }[] = []; // ground you just won: it glows and says what it earns
  buttons: Button[] = [];
  // The menu for the current screen: title, pause, or the end of a battle.
  // The title is one screen: the modes, the new game's choices (each explained as you point at it), START, and beside it
  // the likeliest other step (carry on, or learn to play); the rest as links. In a game the menu only holds what makes
  // sense there: no changing the money mid-war.
  titlePage: 'home' | 'setup' | 'map' = (() => { try { const p = sessionStorage.getItem('conquer-page'); sessionStorage.removeItem('conquer-page'); return p === 'setup' || p === 'map' ? p : 'home'; } catch { return 'home'; } })(); // the title's pages: the front page, the new game's settings, and the map picker (opened from the settings)
  // The map picker (maps.ts): the maps you've flicked through (trail, oldest first: the ones you last played, then this
  // one, then each new one), which one is showing (at: the map START will play), the next new one already rolled (ahead,
  // so its picture is made before you ask), the type you asked for ('' any, 'featured' the hand-picked maps, 'saved' your saved maps, or a type's id),
  // a name being typed (null: not typing), the last cheer for a rare find (name, when, and whether it's a new type), the
  // map whose picture was last shown (shown, last: kept up while the next one is made), a passing word (note), and a
  // press on the picture that may yet be a swipe (swipe)
  picker = ((now: Pick) => { const trail = [...recentMaps().filter((p) => p.seed !== now.seed), now]; return { trail, at: trail.length - 1, ahead: rollMap(), filter: '', typing: null as string | null, cheer: { name: '', t: -9, first: false }, shown: '', last: null as Preview | null, note: { text: '', t: -9 }, swipe: null as { x: number; id: string } | null }; })(pickOf(this.seedName));
  previews: Previews | null = null; // the pictures of the maps (made off the page while the picker is open)
  get chosen(): Pick { return this.picker.trail[this.picker.at]; }
  // load the page again on the same map (a new size or number of sides, or a restart), or on another seed (a name or number)
  reload(seed: string, skip: boolean, page?: 'setup' | 'map') { try { sessionStorage.setItem('conquer-seed', String(seed)); sessionStorage.setItem('conquer-skip', skip ? '1' : ''); if (page) sessionStorage.setItem('conquer-page', page); } catch {} location.reload(); }
  sizeName() { return ({ [SIZES[0]]: 'MEDIUM', [SIZES[1]]: 'LARGE', [SIZES[2]]: 'HUGE' } as Record<number, string>)[this.size] ?? 'LARGE'; }
  learned() { try { return localStorage.getItem('conquer-learned') === '1'; } catch { return false; } }
  get menuItems(): { id: string; label: string; note?: string }[] {
    if (this.service.view) return [{ id: 'rec:back', label: 'BACK' }]; // (the service record answers clicks itself; Enter and Escape go back)
    const sound = { id: 'sound', label: `SOUND: ${VOLUMES[this.volume][0]}`, note: 'HOW LOUD THE GAME IS: OFF, QUIET, NORMAL OR LOUD.' };
    const bright = { id: 'brightness', label: `BRIGHTNESS: ${BRIGHTS[this.brightness][0]}`, note: 'BRIGHTER IF YOUR SCREEN OR ROOM MAKES THE BATTLEFIELD HARD TO SEE.' };
    if (this.state === 'title') {
      const LEVEL_NOTE: Record<string, string> = { easy: 'A GENTLE ENEMY: SMALL ATTACKS NOW AND THEN, FROM MINUTE 10. SUGGESTED FOR YOUR FIRST GAMES.', normal: 'A REAL OPPONENT: IT ATTACKS EVERY FEW MINUTES WITH EVERYTHING IT HAS.', hard: 'FAST AND WIDE AWAKE: IT FLANKS, ANSWERS EVERY RAID AND PRESSES WHEN IT SEES YOU WEAK.', brutal: 'RELENTLESS AND RUTHLESS. FOR WHEN HARD IS EASY.' };
      const PLAN_NOTE: Record<string, string> = { random: 'THE ENEMY PICKS ITS OWN WAY TO WIN: YOU FIND OUT WHEN IT ARRIVES.', armour: 'THE ENEMY BUILDS TANKS.', air: 'THE ENEMY BUILDS GUNSHIPS AND BOMBERS: HAVE ANTI-AIRCRAFT READY.', siege: 'THE ENEMY BUILDS FIELD GUNS TO BREAK DEFENCES: A RADAR LETS YOUR CANNONS ANSWER.', colossus: 'THE ENEMY SAVES UP FOR A GIANT SUPER-UNIT.' };
      const learn = { id: 'learn', label: 'LEARN TO PLAY', note: `A GUIDED FIRST GAME AGAINST AN ENEMY THAT WAITS: BUILD, TRAIN, TAKE GROUND, FIGHT. ABOUT TEN MINUTES.${this.learned() ? '' : ' SUGGESTED: START HERE.'}` };
      const deploy = { id: 'deploy', label: this.rules === 'standard' ? 'START' : `START ${this.R.name}`, note: '' }, newHere = !this.learned() && !this.loadItems().length;
      if (this.titlePage === 'map') return [{ id: 'map:back', label: 'BACK', note: 'BACK TO THE SETTINGS, WITH THIS MAP CHOSEN.' }, { ...deploy, label: 'PLAY THIS MAP' }]; // (the picker's own buttons and keys: see drawMapPage)
      if (this.titlePage === 'setup') return [ // the settings page: what matters most first
        { id: 'level', label: `ENEMY: ${this.level.toUpperCase()}`, note: LEVEL_NOTE[this.level] },
        { id: 'players', label: `OPPONENTS: ${storedPlayers() - 1}`, note: 'HOW MANY COMPUTER ENEMIES. MORE MEANS A BIGGER, LONGER WAR. ONE IS SUGGESTED TO START.' },
        ...(storedPlayers() === 4 ? [{ id: 'mode', label: `TEAMS: ${this.mode === 'teams' ? '2 V 2' : 'FREE FOR ALL'}`, note: this.mode === 'teams' ? 'YOU AND AN ALLY AGAINST TWO ENEMIES.' : 'EVERYONE FOR THEMSELVES.' }] : []),
        { id: 'plan', label: `ENEMY PLAN: ${this.plan.toUpperCase()}`, note: PLAN_NOTE[this.plan] },
        { id: 'side', label: `YOUR SIDE: ${this.sideName(this.side)}`, note: this.sideNote(this.side) },
        { id: 'foe', label: `ENEMY SIDE: ${this.sideName(this.foe)}`, note: this.sideNote(this.foe) },
        { id: 'size', label: `MAP: ${this.sizeName()}`, note: 'A BIGGER MAP MEANS MORE ROOM AND MORE TIME BEFORE THE FIRST FIGHT. LARGE IS SUGGESTED.' },
        ...(this.R.endless ? [] : [{ id: 'money', label: `MONEY: $${this.money}`, note: 'WHAT EVERY SIDE STARTS WITH. MORE MONEY MEANS A FASTER, BIGGER START FOR EVERYONE.' }]), // (SANDBOX never runs out)
        { id: 'hints', label: `HINTS: ${this.hints ? 'ON' : 'OFF'}`, note: 'THE NEXT-STEPS LIST AND TIPS WHILE YOU PLAY. SUGGESTED ON UNTIL YOU KNOW YOUR WAY ROUND.' },
        { id: 'map:open', label: `THE MAP: ${kindOfPick(this.chosen).name}`, note: `${this.chosen.name}: ${shines(kindOfPick(this.chosen)) ? kindOfPick(this.chosen).rare + '. ' : ''}${kindOfPick(this.chosen).note} CLICK TO SEE IT AND CHOOSE ANOTHER.` },
        sound, bright,
        { id: 'home', label: 'BACK', note: 'BACK TO THE FRONT PAGE. YOUR SETTINGS ARE KEPT.' }, deploy,
      ];
      return [ // the front page: start, the likeliest other step, and the rest one click away
        ...(newHere ? [learn] : []), // (new here: learning comes first, lit and suggested)
        deploy,
        ...this.loadItems(),
        { id: 'setup', label: 'SETTINGS', note: 'WHO YOU FIGHT AND HOW MANY, YOUR SIDE, THE MAP, THE MONEY AND HINTS.' },
        { id: 'records', label: 'SERVICE RECORD', note: 'YOUR RANK AND MEDALS, EVERY BATTLE\'S REPORT, RIVAL GENERALS TO BEAT, CHALLENGE BATTLES, THIS WEEK\'S ORDERS, AND THE CAMO THEY UNLOCK.' },
        ...(newHere ? [] : [learn]),
      ];
    }
    if (this.state === 'paused') return [{ id: 'resume', label: 'RESUME', note: 'BACK TO THE BATTLE.' }, { id: 'save', label: this.saveNote(), note: 'SAVE THIS BATTLE TO CARRY ON LATER (IT ALSO SAVES ITSELF NOW AND THEN).' }, { id: 'restart', label: 'RESTART', note: 'START THIS BATTLE AGAIN FROM THE BEGINNING.' }, sound, bright, { id: 'quit', label: 'QUIT TO TITLE', note: 'LEAVE THE BATTLE FOR THE FRONT DOOR.' }];
    const here = pickOf(this.seedName); // (the end: this map again, a new one, or keep this one for later)
    return [{ id: 'restart', label: 'PLAY AGAIN' }, { id: 'newmap', label: 'NEW MAP' }, ...(this.phone ? [] : [{ id: 'map:save', label: isSaved(here) ? 'MAP SAVED *' : 'SAVE THIS MAP' }]), { id: 'records', label: 'SERVICE RECORD' }, { id: 'quit', label: 'TITLE SCREEN' }];
  }
  inMenu() { return this.state === 'title' || this.state === 'paused' || this.state === 'won' || this.state === 'lost' || !!this.service.view; }
  // How your money gets spent: by hand, each factory repeating its last unit, or SMART SPEND (a computer general spends
  // it all: buildings, builders, salvagers and a sensible army that answers what the enemy fields; the army's orders stay
  // yours). Worked out from what's actually running, so it can't disagree with itself.
  get spend(): Spend { return this.ais.some((a) => a.me === 0 && a.role === 'spend') ? 'smart' : 'hand'; }
  setSpend(sp: Spend) {
    this.ais = this.ais.filter((a) => !(a.me === 0 && a.role === 'spend'));
    if (sp === 'smart') { const a = new AI(this, 'hard', 0, 'armour'); a.role = 'spend'; this.ais.push(a); } // (as quick and thorough as a hard enemy: it's on your side)
  }
  get general() { return this.R.auto ? this.ais.find((a) => a.me === 0) ?? null : null; } // AUTOPILOT: the computer general running your side
  // Who moves your side's army: you, or a computer (AUTOPILOT's general, or a computer playing blue in a test match).
  // Rules that tell your orders from the computer's ask this, never 'is it side 0?': asking that sent a computer playing blue into every attack one by one
  get computerLeads() { return this.ais.some((a) => a.me === 0 && a.role === 'all'); }
  // two settings, a few fixed steps each (no sliders): how loud, and how bright the whole screen is
  volume = Math.max(0, Math.min(VOLUMES.length - 1, Math.round(Number(this.setting('volume', '2')) || 0)));
  brightness = Math.max(0, Math.min(BRIGHTS.length - 1, Math.round(Number(this.setting('brightness', '0')) || 0)));
  get sound() { return this.volume > 0; }
  menuHot = 0; menuOver: string | null = null; time = 0; // menuOver: what the pointer is on, for the blip
  loadReport: Record<string, unknown> = {}; // how long loading took, for keeping it fast
  workerFirst: number[] = []; loadFirst = 0; // when each paint worker first answered; how many chunks the title waited for
  puffs: Puffs | Puff[] = new Puffs(); // (the simulator and the rules' thread swap in a plain list that keeps nothing: see headless-core, split)
  shakeAt = 0;
  bodies: { x: number; y: number; s: Sprite; t: number; k?: string; h?: number }[] = []; // fallen soldiers (map screen point), lying a while before they fade (k, h: whose look and which way he faced, to draw him again)
  clouds: HTMLCanvasElement | ImageBitmap = makeClouds();
  dotLayer = pixelLayer();
  split: MainSide | null = null; // the rules' own thread, when they run on one
  iconBatch: SpriteBatch | null = null; // (made at the first frame drawn: the simulator draws none)

  // opts.worker: the battle's rules run on a thread of their own (see split.ts); this Game then only draws and listens
  constructor(host: HTMLElement, opts: { worker?: boolean } = {}) {
    if (opts.worker && typeof Worker !== 'undefined') this.split = new MainSide(this, internals(), audio);
    this.wear(); // (your paint before anything is baked)
    host.append(this.canvas, this.over, this.hud);
    for (const c of [this.over, this.hud]) Object.assign(c.style, { position: 'fixed', left: '0', top: '0', pointerEvents: 'none' });
    this.resize();
    addEventListener('resize', () => this.resize());
    this.bindInput();
    addEventListener('visibilitychange', () => { if (!document.hidden) return; if (this.phone && this.state === 'play') { this.state = 'paused'; this.menuHot = 0; } void this.saveGame('auto'); }); // leaving the page (or switching away) keeps the battle (a phone's call or another app: it waits, paused, for you)
    watchCareer((c) => { this.service.career = c; }); // (two tabs open: each battle and medal lands in the one record)
    this.load();
    (window as any).game = this;
    // the pictures drawn many times a frame, kept on the graphics card: drawn from a canvas, each draw copied its pixels over again
    if (typeof createImageBitmap === 'function') for (const k of ['clouds', 'glow', 'beam'] as const) createImageBitmap(this[k], { premultiplyAlpha: 'premultiply' }).then((b) => { this[k] = b; }, () => {});
  }

  // ------------------------------------------------------------------ loading
  async load() {
    const t = this.terrain;
    let slot: Slot | null = null, saved: any = null, readMs = 0;
    try { slot = sessionStorage.getItem('conquer-load') as Slot | null; sessionStorage.removeItem('conquer-load'); } catch {}
    if (slot) {
      const t0 = performance.now(); this.resuming = true;
      saved = await readSave(slot).then((r) => r.data, () => null);
      if (saved && (saved.seed !== this.seed || saved.size !== N || saved.players !== this.players)) saved = null;
      if (saved) { try { this.applyGround(saved); } catch { saved = null; } }
      if (!saved) { this.loadNote = 'THAT SAVE COULD NOT BE LOADED'; forgetSave(slot); }
      readMs = Math.round(performance.now() - t0);
    }
    this.split?.boot(saved); // (the rules' thread makes the same map meanwhile, and loads the same save)
    const jobs: (() => void)[] = [], later: { keys: string[]; run: () => void }[] = []; // later: baked after the title (or when first asked for)
    for (const key of [...Object.keys(ART), ...Object.keys(SWARM).filter((k) => !ART[k]), ...(WEST ? ['camp'] : [])]) // (camp: WILD WEST, the Plains Nations' Council Camp on the move)
      for (const team of ['tank', 'colossus'].includes(key) ? [...this.sides, 2] : ['rifle', 'rocket', 'scout'].includes(key) ? [...this.sides, MARAUDER] : this.sides) later.push({ keys: [key + team, ...(key === 'fieldCommand' && team === 0 ? ['icon:' + key] : [])], run: () => this.bakeUnit(key, team) });
    const variants: ModelDef[] = WEST ? [saguaro(1), saguaro(2), ...[3, 4, 5, 6, 7, 8].map(sagebrush), broadleaf(5), broadleaf(6), broadleaf(9)] : [pine(1), pine(2), pine(3), pine(4), broadleaf(5), broadleaf(6)]; // (WILD WEST: see treeLook)
    for (const def of variants) jobs.push(() => {
      const fall: Sprite[][] = [];
      for (let dir = 0; dir < 4; dir++) {
        const a = (dir * Math.PI) / 2 + YAW, axis = { x: dm.sin(a), y: 0, z: -dm.cos(a) }; // fall directions on the turned map
        fall.push([0.5, 1.0, 1.5].map((ang) => bake(def, 'body', { tilt: { axis, angle: ang } })[0]));
      }
      this.treeLooks.push({ stand: bake(def, 'body', { lit: true })[0], fall });
    });
    jobs.push(() => { this.stumpLook = bake(stump(), 'body')[0]; });
    for (const [key, make] of Object.entries(CIVIC)) jobs.push(() => {
      const def = model(key, make)(), teams = CAPTURE[key] ? [...this.sides, 2] : [2];
      for (const team of teams) { const o = { team: TEAMS[team], yaw: YAW, lit: true }; const body = bake(def, 'body', o); this.looks[key + team] = { def, body, frames: bakeFrames(def, body, o) }; }
    });
    for (const [key, make] of Object.entries(BASE)) later.push({ keys: [...(['guardTower', 'emplacement'].includes(key) ? [...this.sides, MARAUDER] : this.sides).map((tm) => key + tm), 'icon:' + key], run: () => {
      const def = model(key, make)(), nat = model(key, make, true)(); // (the Plains Nations' look too, for a side that plays them)
      for (const team of ['guardTower', 'emplacement'].includes(key) ? [...this.sides, MARAUDER] : this.sides) { const d = this.nations(team) ? nat : def, o = { team: TEAMS[team], yaw: YAW, lit: true }; const body = bake(d, 'body', o); this.looks[key + team] = { def: d, body, turret: d.turret ? bake(d, 'turret', { facings: 32, team: TEAMS[team] }) : undefined, frames: bakeFrames(d, body, o) }; } // guns that turn
      this.icons[key] = bake(this.nations(0) ? nat : def, 'body', { team: TEAMS[0], yaw: YAW, scale: 0.3 })[0];
    } });
    jobs.push(() => {
      const life = (def: ModelDef, o: Parameters<typeof bake>[2]) => { const look = bake(def, 'body', o), walk = bakeFrames(def, look, o); if (walk) this.lifeWalk.set(look, walk); return look; };
      for (const kind of ['car', 'pickup']) CAR_PAINT.forEach((paint, i) => { this.lifeLooks[kind + i] = life(model(kind, LIFE[kind])(), { facings: 16, team: paint }); });
      SHIRTS.forEach((shirt, i) => { this.lifeLooks['civilian' + i] = life(model('civilian', LIFE.civilian)(), { facings: 8, team: shirt }); });
      for (const kind of ['cow', 'deer']) this.lifeLooks[kind] = life(model(kind, LIFE[kind])(), { facings: 8 });
      if (WEST) for (const kind of WILDLIFE) if (EXTRAS[kind]) this.lifeLooks[kind] = life(EXTRAS[kind](), { facings: 8 }); // WILD WEST: buffalo, coyotes, jackrabbits
      if (WEST && EXTRAS.stagecoach) CAR_PAINT.forEach((paint, i) => { this.lifeLooks['stage' + i] = life(EXTRAS.stagecoach(), { facings: 16, team: paint }); }); // ...and stagecoaches
      if (WEST && EXTRAS.tumbleweed) this.lifeLooks.tumbleweed = life(EXTRAS.tumbleweed(), { facings: 8 });
      if (WEST && EXTRAS.locomotive) for (const [kind, key] of [['loco', 'locomotive'], ['railcar', 'railcar'], ['boxcar', 'boxcar']]) CAR_PAINT.slice(0, 2).forEach((paint, i) => { if (EXTRAS[key]) this.lifeLooks[kind + i] = life(EXTRAS[key](), { facings: 32, team: paint }); }); // ...and the train
    });
    // every later job, filed under the names of the pictures it makes (icons as 'icon:<key>')
    for (const job of later) { let done = false; const go = () => { if (done) return; done = true; for (const k of job.keys) this.bakeLater.delete(k); job.run(); }; for (const k of job.keys) this.bakeLater.set(k, go); }
    this.loadTotal = t.chunkCount + jobs.length;
    // the map is painted by background workers while the sprites are baked here
    const t0 = performance.now();
    let mapAt = 0;
    const painting = this.paintInWorkers(saved && typeof saved.G.vx === 'number' ? [saved.G.vx + this.worldW() / 2, saved.G.vy + this.FH / 2] : undefined).then(() => { mapAt = performance.now() - t0; });
    const slow: [number, number][] = [];
    for (let j = 0; j < jobs.length; j++) { const s = performance.now(); jobs[j](); slow.push([j, performance.now() - s]); this.loadStep++; await nextFrame(); }
    const spritesAt = performance.now() - t0;
    this.buildMountains(); // (while the painters finish: it needs only the map, and the title waits on them anyway)
    const mountainsMs = performance.now() - t0 - spritesAt;
    while (!mapAt && this.bakeLater.size) { this.bakeLater.values().next().value!(); await nextFrame(); } // and the pictures for after the title, while the painters still work: fewer left to bake once it's up
    await painting;
    t.finish();
    slow.sort((a, b) => b[1] - a[1]);
    this.loadReport = { totalMs: Math.round(performance.now() - t0), spritesMs: Math.round(spritesAt), mapMs: Math.round(mapAt), slowestJobs: slow.slice(0, 5).map(([j, ms]) => `${j}:${Math.round(ms)}`), jobs: jobs.length, jobsMs: Math.round(slow.reduce((a, b) => a + b[1], 0)), mountainsMs: Math.round(mountainsMs), firstChunks: this.loadFirst, workerFirstMs: this.workerFirst, genMs, sincePageStart: Math.round(performance.now()) };
    this.populate();
    this.state = 'title';
    if (saved) {
      const t0 = performance.now();
      try { this.restore(saved); Object.assign(this.loadReport, { readSaveMs: readMs, restoreMs: Math.round(performance.now() - t0) }); }
      catch (e) { console.error(e); forgetSave(slot!); try { sessionStorage.setItem('conquer-note', 'THAT SAVE COULD NOT BE LOADED'); } catch {} location.reload(); return; } // half-restored is no good: start clean
    }
    void this.bakeRest();
    let skip = false;
    try { skip = sessionStorage.getItem('conquer-skip') === '1'; sessionStorage.removeItem('conquer-skip'); } catch {}
    let chal = ''; try { chal = sessionStorage.getItem('conquer-challenge') ?? ''; sessionStorage.removeItem('conquer-challenge'); } catch {}
    let learn = false; try { learn = sessionStorage.getItem('conquer-learn') === '1'; sessionStorage.removeItem('conquer-learn'); } catch {}
    if (chal) this.menu('challenge:' + chal); // (a challenge started or restarted, once the map was made again)
    else if (learn) this.menu('learn'); // (the lesson, picked from the Wild West's front page)
    else if (skip) this.menu('deploy'); // 'restart' goes straight back into battle
    try { const tab = sessionStorage.getItem('conquer-records'); sessionStorage.removeItem('conquer-records'); if (tab) this.service.view = tab === 'restored' ? { tab: 'overview', sel: 0, keep: { step: 'said', text: 'BACKUP RESTORED. WELCOME BACK, COMMANDER.', t: this.time } } : { tab: tab as View['tab'], sel: 0 }; } catch {} // (back where you were after a new paint or a restore)
  }

  // The pictures not yet baked, a few at a time between frames, while you're on the menu
  async bakeRest() {
    const t0 = performance.now();
    while (this.bakeLater.size) {
      const s = performance.now();
      while (this.bakeLater.size && performance.now() - s < 12) this.bakeLater.values().next().value!();
      await new Promise((r) => setTimeout(r, 0));
    }
    this.loadReport.bakeRestMs = Math.round(performance.now() - t0);
  }

  paintInWorkers(focus?: [number, number]): Promise<void> { // focus: the middle of the opening view, in map pixels (your base, or where a loaded save was looking)
    const t = this.terrain, n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2)); // leave a core or two for the game itself
    return new Promise((done) => {
      const [bx, by] = focus ?? toScreen(t.bases[0][0] * CELL, t.bases[0][1] * CELL), todo = t.neededChunks(bx, by);
      // start once the chunks the opening view can show are painted (with a margin); the rest carries on in the background
      const vw = this.worldW() + CH * 2, vh = this.FH + CH * 2, near = todo.filter((i) => { const cx = (i % t.cw) * CH, cy = Math.floor(i / t.cw) * CH - 24; return cx < bx + vw / 2 && cx + CH > bx - vw / 2 && cy < by + vh / 2 && cy + CH > by - vh / 2; });
      const first = new Set(near.length ? near : todo.slice(0, 12)); this.loadFirst = first.size;
      let left = first.size, started = false;
      const map = t.toData();
      this.loadTotal += first.size - t.chunkCount;
      try {
        // one shared queue, the opening view's chunks first: each worker takes the next as it finishes
        // one (this Mac's kind of chip mixes fast and slow cores: fixed shares left the title waiting on the slowest)
        const queue = [...todo.filter((i) => first.has(i)), ...todo.filter((i) => !first.has(i))];
        for (let w = 0; w < n && queue.length; w++) {
          const worker = EARLY.shift() ?? new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module', name: PAINTER() });
          const born = performance.now();
          // chunks handed to it and not yet back. Past the opening view's, it has one in hand and one waiting, so it never stands idle
          // while this thread is busy (baking) and slow to hand over the next; the opening view's go one at a time, to whoever's free
          let busy = 1;
          const more = () => { while (queue.length && busy < (first.has(queue[0]) ? 1 : 2)) { busy++; worker.postMessage({ chunks: [queue.shift()!], keep: true }); } };
          worker.onmessage = (e) => {
            if (this.workerFirst[w] === undefined) this.workerFirst[w] = Math.round(performance.now() - born); // (for the load report)
            t.putChunk(e.data.i, e.data.d);
            if (first.has(e.data.i)) { this.loadStep++; if (--left === 0 && !started) { started = true; done(); } }
            busy--; more();
            if (!busy) worker.terminate();
          };
          worker.postMessage({ seed: t.seed, players: t.players, chunks: [queue.shift()!], map, keep: true });
          more();
        }
        for (const w of EARLY.splice(0)) w.terminate(); // (any not needed)
      } catch {
        // no workers: paint here instead
        t.prepare();
        for (const i of todo) { t.paintChunk(i); this.loadStep++; }
        done();
      }
    });
  }

  // Each bridge is a neutral structure over its deck: anyone may blow it (on purpose), and it falls
  // into the river taking whatever is on it; any side's builders may rebuild it where it stood.
  lookKey(b: Bld) { return b.type + b.team; } // which baked picture a building uses
  addBridges() {
    const t = this.terrain;
    for (const bx of t.bridgeCols) {
      let y0 = N, y1 = -1; for (let y = 0; y < N; y++) if (t.type[t.idx(bx, y)] === T.BRIDGE) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (y1 < 0) continue;
      this.addBld('bridge', 2, bx, y0, 2, y1 - y0 + 1, 'Bridge');
      for (let y = y0; y <= y1; y++) for (const x of [bx, bx + 1]) t.occupied[t.idx(x, y)] = 0; // a deck you drive over, not a block in the way
      t.changed(bx, y0, bx + 1, y1);
    }
  }
  fallen: { cx: number; cy: number; w: number; h: number; cells: [number, number][] }[] = []; repaintVer = 0; chunkVer: number[] = [];
  reshaped = new Map<number, number>(); // squares whose ground changed in play (fallen bridges), for the painters
  breakBridge(b: Bld) {
    audio.fx('bridge', (b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL);
    const t = this.terrain, cells: [number, number][] = [];
    for (let y = b.cy; y < b.cy + b.h; y++) {
      const wet = t.type[t.idx(b.cx - 1, y)] === T.WATER || t.type[t.idx(b.cx + b.w, y)] === T.WATER;
      for (let x = b.cx; x < b.cx + b.w; x++) { const i = t.idx(x, y); t.type[i] = wet ? T.WATER : T.DIRT; t.occupied[i] = 0; cells.push([i, t.type[i]]); }
      t.changed(b.cx, y, b.cx + b.w - 1, y);
    }
    const lost = new Set(cells.filter(([, ty]) => ty === T.WATER).map(([i]) => i));
    for (const u of [...this.units]) if (!u.def.air && lost.has(t.idx(t.cellOf(u.x), t.cellOf(u.y)))) {
      const [sx, sy] = this.scr(u); for (let k = 0; k < 8; k++) this.puffs.push({ x: sx + (fx() - 0.5) * 12, y: sy - 2, vx: (fx() - 0.5) * 30, vy: -20 - fx() * 20, t: 0, life: 0.7, c: '#d8ecf4', s: 1, g: 60 });
      this.killUnit(u);
    }
    this.fallen.push({ cx: b.cx, cy: b.cy, w: b.w, h: b.h, cells });
    for (const [i, ty] of cells) this.reshaped.set(i, ty);
    this.repaintSquares(cells.map(([i]) => i), [{ cx: b.cx, cy: b.cy, w: b.w, h: b.h }]);
    this.landT = 0;
    this.warn('A bridge has fallen into the river!', this.posOf(b));
  }
  timbers(b: { cx: number; cy: number; w: number; h: number }) { // broken timbers left standing on each bank
    if (!this.fallen.some((o) => o.cx === b.cx && o.cy === b.cy)) return; // already rebuilt
    for (const y of [b.cy, b.cy + b.h - 1]) for (let x = b.cx; x < b.cx + b.w; x++) for (let k = 0; k < 3; k++) {
      const [sx, sy] = toScreen((x + 0.25 + k * 0.25) * CELL, (y + 0.5) * CELL), h = 3 + ((x * 7 + k * 3 + y) % 4);
      for (let j = 0; j < h; j++) for (const o of [0, 1]) this.terrain.dot(Math.round(sx + o), Math.round(sy - j), j === h - 1 ? '#8a6a44' : o ? '#3a2a1c' : '#5a4430');
    }
  }
  mendBridge(b: Bld) {
    const t = this.terrain, f = this.fallen.find((o) => o.cx === b.cx && o.cy === b.cy); if (!f) return;
    for (const [i] of f.cells) { t.type[i] = T.BRIDGE; this.reshaped.delete(i); }
    for (let y = b.cy; y < b.cy + b.h; y++) for (let x = b.cx; x < b.cx + b.w; x++) t.occupied[t.idx(x, y)] = 0;
    t.changed(b.cx, b.cy, b.cx + b.w - 1, b.cy + b.h - 1);
    this.fallen = this.fallen.filter((o) => o !== f);
    b.team = 2; b.hp = b.max; this.eyesStale = true;
    this.repaintSquares(f.cells.map(([i]) => i));
    this.landT = 0;
    if (this.sees(...this.posOf(b))) this.bark = { who: 'Builder', line: 'The bridge is back up.', t: 3 };
  }
  // repaint a few squares (and their banks) as they are now, in the background
  repaintSquares(cells: number[], timbers: { cx: number; cy: number; w: number; h: number }[] = []) { // timbers: broken bridges to put back their stumps on, once painted
    const t = this.terrain, mask = new Set<number>();
    for (const i of cells) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x = (i % N) + dx, y = Math.floor(i / N) + dy; if (t.inside(x, y)) mask.add(t.idx(x, y)); }
    const changed = [...this.reshaped], chunks = t.chunksOver((i) => mask.has(i)), ver = ++this.repaintVer;
    for (const i of chunks) this.chunkVer[i] = ver; // only the newest repaint of a piece counts (an older one may arrive later)
    try {
      const worker = new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module', name: PAINTER() });
      worker.onmessage = (e) => { if (this.chunkVer[e.data.i] === ver) t.putLayer(e.data.i, e.data.d); if (e.data.i === chunks[chunks.length - 1]) { worker.terminate(); for (const f of timbers) this.timbers(f); } }; // baked in
      worker.postMessage({ seed: t.seed, players: t.players, chunks, mode: 'patch', cells: changed, mask: [...mask] });
    } catch { /* no workers: it still happens, just isn't drawn */ }
  }
  fallenAt(gx: number, gy: number) { const cx = this.terrain.cellOf(gx), cy = this.terrain.cellOf(gy); return this.fallen.find((f) => cx >= f.cx && cx < f.cx + f.w && cy >= f.cy && cy < f.cy + f.h && !this.blds.some((b) => b.type === 'bridge' && b.cx === f.cx && b.cy === f.cy)); }
  rebuildBridge(f: { cx: number; cy: number; w: number; h: number }, team: number, crew: Unit[]) {
    this.addBld('bridge', team, f.cx, f.cy, f.w, f.h, 'Bridge');
    const b = this.blds[this.blds.length - 1]; this.startSite(b);
    for (let y = f.cy; y < f.cy + f.h; y++) for (let x = f.cx; x < f.cx + f.w; x++) this.terrain.occupied[this.terrain.idx(x, y)] = 0;
    this.terrain.changed(f.cx, f.cy, f.cx + f.w - 1, f.cy + f.h - 1);
    for (const u of crew) this.assignSite(u, b);
    return b;
  }
  populate() {
    const t = this.terrain, pt: Record<string, number> = {}; let pm = performance.now(); const mark = (k: string) => { const n = performance.now(); pt[k] = Math.round(n - pm); pm = n; }; // (step times, for the load report)
    t.trees.forEach(([x, y], i) => this.trees[Math.floor(y / CELL)].push({ x, y, v: this.treeLook(i, x, y), fall: -1, dir: 0, i }));
    for (const row of this.trees) row.sort((a, b) => a.y - b.y);
    mark('trees');
    if (!this.factions.length) this.setFactions(); // (who's who before anything is drawn: a save brings its own)
    for (const team of this.sides) { const [bx, by] = t.bases[this.baseOf(team)]; this.addUnit('builder', team, bx * CELL, by * CELL); } // every side starts with one Builder and its credits
    for (const u of this.units) if (u.team !== 0) u.heading = u.tHead = Math.PI * 0.75;
    for (const st of t.sites) this.addBld(st.kind, 2, st.cx, st.cy, st.w, st.h, CAPTURE[st.kind]?.name ?? 'House');
    mark('sites');
    t.driveable(); // (worked out on the map as made, before play or a save changes it)
    t.hideOil(); // (before the marauders: their camps look for oil nearby, and found none while it was hidden after them)
    mark('oil');
    const wells = t.oil.flatMap((o) => { const out: number[] = []; for (let y = o.cy - 1; y <= o.cy + 1; y++) for (let x = o.cx - 1; x <= o.cx + 1; x++) if (!t.occupied[t.idx(x, y)]) out.push(t.idx(x, y)); return out; });
    for (const i of wells) t.occupied[i] = 1; // (kept clear while the guns go down: a derrick goes over each well)
    this.placeMarauders();
    for (const i of wells) t.occupied[i] = 0;
    mark('marauders');
    this.addBridges();
    mark('bridges');
    for (let k = 0; k < 3; k++) this.dropCrates(k === 0);
    mark('crates');
    this.spawnLife();
    mark('life');
    const [bx, by] = t.bases[0];
    this.centre(bx * CELL, by * CELL); this.vx = this.goalX; this.vy = this.goalY;
    this.loadReport.populate = pt;
  }

  // Put a structure down on the nearest free, level ground to a cell (used to set up bases).
  // Land pays two and a half times as much at the start, easing to its usual rate by minute 8: the opening is about
  // getting going, not waiting for money (the same for everyone)
  landRate(team = 0) { return LAND_RATE * (1 + 1.5 * Math.max(0, 1 - this.stats.time / 480)) * (this.nations(team) ? NATION_LAND : 1); } // (WILD WEST: open land feeds the Nations)
  // Every side starts with its Field Command, Generator and Scrapyard standing (and the Scrapyard's Salvager), as most
  // strategy games do: the first three minutes used to be putting those up, with no choices in it.
  readyBase() {
    // The first base is laid out, and every other is its exact twin (turned or mirrored as the map is): laid out one by one,
    // rounding and search order put one side's scrapyard 3 squares from its scrap and the other's 5
    const t = this.terrain, order = [...this.sides].sort((a, b) => this.baseOf(a) - this.baseOf(b)), laid: [string, number, number][] = [];
    const twin = (key: string, cx: number, cy: number, j: number): [number, number, boolean] => { // the footprint's copy round the orbit (j: which twin), and whether it's the same shape
      const d = DEF[key], cells = [[cx, cy], [cx + d.w! - 1, cy + d.h! - 1]].map(([x, y]) => t.orbit([x, y])[j]), x0 = Math.min(cells[0][0], cells[1][0]), y0 = Math.min(cells[0][1], cells[1][1]);
      return [x0, y0, Math.abs(cells[0][0] - cells[1][0]) + 1 === d.w && Math.abs(cells[0][1] - cells[1][1]) + 1 === d.h];
    };
    for (const team of order) {
      const j = this.baseOf(team), lead = j === 0, [bx, by] = t.bases[j], toMid = dm.atan2(N / 2 - by, N / 2 - bx), ax = dm.cos(toMid), ay = dm.sin(toMid);
      const twinOk = !lead && t.orbit(t.bases[0])[j]?.[0] === bx && t.orbit(t.bases[0])[j]?.[1] === by;
      let k = 0;
      const put = (key: string, gx: number, gy: number) => { // the lead base finds its spot; the others take the lead's, copied
        const mine = laid[k++];
        if (twinOk && mine && DEF[mine[0]].w === DEF[key].w && DEF[mine[0]].h === DEF[key].h) {
          const [x, y, same] = twin(key, mine[1], mine[2], j);
          if (same && this.fits(key, x, y)) { this.addBld(key, team, x, y, DEF[key].w!, DEF[key].h!, DEF[key].name); return true; }
          if (!same) { gx = x; gy = y; } // (a building that isn't square can't turn: as near the turned spot as it fits)
        }
        if (!this.autoPlace(key, team, gx, gy)) { if (lead) laid.push([key, NaN, NaN]); return false; } // (kept in step: the twins then find their own spot)
        if (lead) { const b = this.blds[this.blds.length - 1]; laid.push([key, b.cx, b.cy]); }
        return true;
      };
      put('fieldCommand', Math.round(bx - ax * 5 - 1), Math.round(by - ay * 5 - 1));
      if (this.nations(team)) put('barracks', Math.round(bx - ay * 5), Math.round(by + ax * 5)); // (WILD WEST: no power and no digging: a warrior lodge instead)
      else {
      put('generator', Math.round(bx - ay * 5), Math.round(by + ax * 5));
      let sx = bx + ay * 5, sy = by - ax * 5, sd = 1e9; // the Scrapyard by the nearest scrap
      for (let y = by - 14; y <= by + 14; y++) for (let x = bx - 14; x <= bx + 14; x++) if (t.inside(x, y) && t.scrap[t.idx(x, y)] > 0) { const d = dm.hypot(x - bx, y - by); if (d > 5 && d < sd) { sd = d; sx = x - Math.sign(x - bx) * 3; sy = y - Math.sign(y - by) * 3; } }
      if (put('scrapyard', Math.round(sx), Math.round(sy))) { const b = this.blds[this.blds.length - 1], [ex, ey, ox, oy] = this.door(b, true), u = this.addUnit('harvester', team, ex, ey); u.heading = u.tHead = dm.atan2(oy, ox); }
      }
      const hq = this.hq(team); // a squad at the door from the first second (four riflemen and a scout), so the race to the first crates and sites starts at once
      if (hq) ['rifle', 'rifle', 'scout', 'rifle', 'rifle'].forEach((k, i) => { this.turnOut(DEF[k], team, hq, i - 2); this.stats.built[team]--; if (team === 0) this.stats.made[k]--; });
    }
    this.landT = 0;
  }
  autoPlace(key: string, team: number, cx0: number, cy0: number, rising = false): boolean {
    const d = DEF[key];
    for (let r = 0; r < 8; r++) for (let a = 0; a < 16; a++) {
      const cx = Math.round(cx0 + dm.cos((a / 16) * Math.PI * 2) * r), cy = Math.round(cy0 + dm.sin((a / 16) * Math.PI * 2) * r);
      if (this.fits(key, cx, cy)) { this.addBld(key, team, cx, cy, d.w!, d.h!, d.name); if (rising) this.blds[this.blds.length - 1].rise = 0; return true; }
    }
    return false;
  }
  // Would this building fit exactly here? (open, level ground; a square's gap from other buildings)
  fits(key: string, cx: number, cy: number) {
    const d = DEF[key], t = this.terrain;
    let e = -1;
    for (let y = cy - 1; y <= cy + d.h!; y++) for (let x = cx - 1; x <= cx + d.w!; x++) {
      if (!t.inside(x, y)) return false;
      const i = t.idx(x, y), inside = x >= cx && x < cx + d.w! && y >= cy && y < cy + d.h!;
      if (t.occupied[i]) return false;
      if (inside && WEST && this.railroad().cells.has(i)) return false; // (WILD WEST: the tracks stay clear)
      if (inside && (t.elev[i] === 1 || (t.type[i] !== 0 && t.type[i] !== 1))) return false; // forest is fine: the builder clears it
      if (inside) { if (e < 0) e = t.elev[i]; else if (t.elev[i] !== e) return false; }
    }
    return true;
  }

  // How many squares a unit standing here can get to, counting up to `cap` (a few squares sealed in by cliffs, rock or buildings is a trap)
  room(cx: number, cy: number, crush: boolean, cap = ROOMY) {
    const t = this.terrain, seen = new Set([t.idx(cx, cy)]), q = [cx, cy];
    for (let k = 0; k < q.length && seen.size < cap; k += 2) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = q[k] + dx, y = q[k + 1] + dy;
      if (!t.inside(x, y) || seen.has(t.idx(x, y)) || !t.step(q[k], q[k + 1], x, y, crush)) continue;
      seen.add(t.idx(x, y)); q.push(x, y);
    }
    return seen.size;
  }
  // Where a new unit comes out of a building: the open side nearest its front (the bottom), as long as there's room to go anywhere from it.
  // Returns the spot and the way out (a unit for the direction).
  door(b: Bld, crush: boolean): [number, number, number, number] {
    const t = this.terrain, mx = b.cx + b.w / 2, my = b.cy + b.h / 2, spots: [number, number][] = [];
    for (let y = b.cy - 1; y <= b.cy + b.h; y++) for (let x = b.cx - 1; x <= b.cx + b.w; x++) if (x < b.cx || y < b.cy || x >= b.cx + b.w || y >= b.cy + b.h) spots.push([x, y]);
    spots.sort((p, q) => dm.hypot(p[0] + 0.5 - mx, p[1] - b.cy - b.h) - dm.hypot(q[0] + 0.5 - mx, q[1] - b.cy - b.h));
    const at = spots.find(([x, y]) => t.inside(x, y) && t.open(x, y, crush) && this.room(x, y, crush) >= ROOMY);
    if (!at) return [mx * CELL, (b.cy + b.h + 0.6) * CELL, 0, 1];
    const ox = at[0] + 0.5 - mx, oy = at[1] + 0.5 - my, l = dm.hypot(ox, oy) || 1;
    return [(at[0] + 0.5) * CELL, (at[1] + 0.5) * CELL, ox / l, oy / l];
  }
  // A ground unit that gives up on getting somewhere checks whether it's sealed in a pocket (a building put up across its only way out,
  // cliffs and rock all round): if it is, it scrambles out to the nearest open ground, rather than sit there for the rest of the game.
  climbOut(u: Unit) {
    const t = this.terrain, cx = t.cellOf(u.x), cy = t.cellOf(u.y);
    if (u.def.air || u.enter || this.room(cx, cy, u.def.crush) >= ROOMY) return false;
    for (let r = 1; r <= 10; r++) {
      let best: [number, number] | null = null, bd = 1e9;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || !t.inside(x, y) || !t.open(x, y, u.def.crush)) continue;
        const dd = dm.hypot(x - cx, y - cy); if (dd < bd && this.room(x, y, u.def.crush) >= ROOMY) { bd = dd; best = [x, y]; }
      }
      if (!best) continue;
      const dust = () => { const [sx, sy] = this.scr(u); for (let k = 0; k < 8; k++) this.puffs.push({ x: sx + (fx() - 0.5) * 12, y: sy - 2, vx: (fx() - 0.5) * 16, vy: -6 - fx() * 6, t: 0, life: 0.9, c: '#9a8664', s: 1 }); };
      dust(); u.x = (best[0] + 0.5) * CELL; u.y = (best[1] + 0.5) * CELL; this.placed(u); dust();
      u.path = []; u.stuck = 0; u.progT = 0; u.px0 = u.x; u.py0 = u.y;
      return true;
    }
    return false;
  }
  addUnit(type: string, team: number, x: number, y: number) { const u = new Unit(type, this.unitDef(type, team), team, x, y); this.units.push(u); return u; }
  addBld(type: string, team: number, cx: number, cy: number, w: number, h: number, name: string) {
    const hp = BLD_HP[type] ?? 0; // civilian and capturable buildings can't be destroyed (hp 0)
    this.blds.push({ type, team, cx, cy, w, h, name, garrison: 0, timer: 0, rise: 1, rally: null, hp, max: hp, reload: 0, tHead: Math.PI * 0.75, target: null, dying: -1 });
    this.eyesStale = true;
    for (let y = cy; y < cy + h; y++) for (let x = cx; x < cx + w; x++) {
      const i = this.terrain.idx(x, y);
      this.terrain.occupied[i] = 1; this.terrain.forest[i] = 0;
    }
    this.terrain.changed(cx, cy, cx + w - 1, cy + h - 1);
  }

  // ------------------------------------------------------------------ saving
  // See save.ts. What's kept: the map's changes, every unit and building, and the fields below.
  // Pictures, effects and anything worked out afresh each second (territory, the unit grid) are not.
  loadNote = (() => { try { const n = sessionStorage.getItem('conquer-note') ?? ''; sessionStorage.removeItem('conquer-note'); return n; } catch { return ''; } })(); // why a save didn't load (shown on the title)
  saving = false; resuming = false; savedAt = -99; nextAuto = AUTOSAVE; saveReport: Record<string, number> = {};
  newestSave(): Slot | null { const m = saveMetas(); return m.save && (!m.auto || m.save.at >= m.auto.at) ? 'save' : m.auto ? 'auto' : null; }
  loadItems() {
    const m = saveMetas(), newest = this.newestSave(), clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    if (!newest) return [];
    const mode = (s: SaveMeta) => (s.rules && MODES[s.rules] ? MODES[s.rules].name + ' ' : ''); // (saves from before modes were kept say only the time)
    return [{ id: 'continue', label: `CONTINUE ${mode(m[newest]!)}${clock(m[newest]!.time)}`, note: `CARRY ON WHERE YOU LEFT OFF: YOUR ${mode(m[newest]!) || 'LAST '}BATTLE, ${clock(m[newest]!.time)} IN.` }, ...(m.save && newest !== 'save' ? [{ id: 'loadsave', label: `LOAD SAVE: ${mode(m.save)}${clock(m.save.time)}`, note: `THE ${mode(m.save)}BATTLE YOU SAVED YOURSELF.` }] : [])];
  }
  saveNote() { return this.saving ? 'SAVING...' : this.time - this.savedAt < 2 ? 'GAME SAVED' : 'SAVE GAME'; }
  codec(units: Map<number, object>): Codec {
    const consts = new Map<object, string>(), t = this.terrain as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(DEF)) consts.set(v, 'D' + k);
    for (const [k, v] of Object.entries(DEFS)) consts.set(v, 'U' + k);
    for (const [k, v] of Object.entries(SDEF)) if (v !== DEF[k]) consts.set(v, 'S' + k);
    for (const [k, v] of Object.entries(SDEFS)) consts.set(v, 'V' + k);
    for (const [k, v] of Object.entries(LEVELS)) consts.set(v, 'L' + k);
    for (const [k, v] of Object.entries(WEAPONS)) consts.set(v, 'W' + k);
    for (const [k, v] of Object.entries(t)) if (k !== 'oil' && Array.isArray(v) && v.length < 5000) v.forEach((x, i) => { if (x && typeof x === 'object') consts.set(x, `T${k}.${i}`); }); // the map's own pieces (sites, bases...)
    return { isUnit: (v) => v instanceof Unit, unitId: (v) => (v as Unit).id, units, blds: this.blds, consts, byConst: new Map([...[...consts].map(([o, k]) => [k, o] as [string, object]), ['Dflak', DEF.quad], ['Uflak', DEFS.quad]]) /* (the quad gun was 'flak' in older saves) */, classes: { Production } as Record<string, new () => object> };
  }
  snapshot() {
    const t = this.terrain, { enc, body } = encoder(this.codec(new Map())), me = this as unknown as Record<string, unknown>;
    const present = new Uint8Array(t.trees.length), fell: number[] = [];
    for (const row of this.trees) for (const tr of row) { present[tr.i] = 1; if (tr.fall >= 0) fell.push(tr.i, Math.round(tr.fall * 100) / 100, tr.dir); }
    return {
      v: SAVE_VERSION, seed: this.seed, players: this.players, size: N,
      ground: GROUND.map((k, j) => diff(t[k], this.ground0[j])), trees: { r: rle(present), fell },
      U: this.units.map((u) => body(u, ['def'])),
      B: this.blds.map((b) => body(b)),
      G: Object.fromEntries([...SAVED.map((k) => [k, enc(me[k])]), ['oil', enc(t.oil)]]),
      AI: this.ais.map((ai) => body(ai, ['g'])),
    };
  }
  applyGround(s: any) { // the map's tables as play left them
    const t = this.terrain;
    GROUND.forEach((k, j) => patch(t[k], this.ground0[j], s.ground[j])); t.changed();
    if (s.showIce) for (let i = 0; i < t.type.length; i++) if (t.type[i] === T.FORD && this.ground0[0][i] === T.WATER) t.type[i] = T.WATER; // a save from before winter was cut, made while the rivers were frozen: they thaw
  }
  restore(s: any) {
    const t = this.terrain, me = this as unknown as Record<string, unknown>;
    this.applyGround(s); // (again: setting up the map's sites and bridges marked it)
    this.factions = (Array.isArray(s.G.factions) && s.G.factions.length ? s.G.factions : [0, 1, 2, 3, 4, 5].map(() => 'army')).map((v: string) => sideFor(v, WEST)); // (before the units: their numbers depend on it; a save from before sides is all army)
    const units = new Map<number, Unit>();
    this.units = s.U.map((f: any) => { if (!(DEFS[RETIRED[f.type] ?? f.type] ?? SDEFS[f.type])) throw new Error('unknown unit ' + f.type); f.type = RETIRED[f.type] ?? f.type; const u = new Unit(f.type, this.unitDef(f.type, f.team), f.team, 0, 0); units.set(f.id, u); return u; });
    nextId = Math.max(nextId, ...s.U.map((f: any) => f.id + 1));
    this.blds = s.B.map(() => ({}));
    const { dec, fill } = decoder(this.codec(units));
    s.U.forEach((f: any, i: number) => fill(this.units[i], f));
    for (const u of this.units) this.droneDef(u); // (a Hive's drones keep their own payload: the save leaves out the def)
    s.B.forEach((f: any, i: number) => fill(this.blds[i], f));
    for (const k of SAVED) if (k in s.G) me[k] = dec(s.G[k]);
    this.stats = { ...newStats(), ...this.stats }; // (a save from before a number was counted)
    if (!(this.rules in MODES)) this.rules = 'standard'; // (a mode since retired, such as OUTNUMBERED: carry on as the game as designed)
    for (const p of this.prods) { for (const k of Object.keys(new Production().queues)) p.queues[k] = (p.queues[k] ?? []).filter((j) => j.def); for (const k in p.last) if (!p.last[k]) delete p.last[k]; } // a save from before a factory line existed (salvagers at the scrapyard), or with a unit since retired on order
    for (const b of this.blds.filter((o) => RETIRED_BLDS.includes(o.type))) this.dropBld(b); // a building since retired (its job folded into another)
    for (const b of this.blds) if (RENAMED_SITES[b.type]) { b.type = RENAMED_SITES[b.type]; b.name = CAPTURE[b.type].name; b.garrison = 0; } // (its soldiers inside are gone: none can sit in a comm tower)
    t.oil = dec(s.G.oil);
    this.ais = s.AI.map((f: any) => fill(new AI(this, this.level, f.me), f)); this.ai = this.ais.find((a) => a.me === 1) ?? this.ais[0] ?? null;
    const present = unrle('Uint8Array', s.trees.r), fell = new Map<number, number>();
    for (let k = 0; k < s.trees.fell.length; k += 3) fell.set(s.trees.fell[k], k);
    for (let r = 0; r < N; r++) this.trees[r] = this.trees[r].filter((tr) => { const k = fell.get(tr.i); if (k !== undefined) { tr.fall = s.trees.fell[k + 1]; tr.dir = s.trees.fell[k + 2]; if (present[tr.i]) this.fallingRows.add(r); } return present[tr.i]; });
    this.treeCells = null; // (made afresh from what's standing)
    // the pictures play had painted onto the map: stumps, struck oil, fallen bridges
    t.trees.forEach(([x, y], i) => { if (present[i] || t.type[t.idx(t.cellOf(x), t.cellOf(y))] === T.WATER) return; const s2 = this.treeLooks[this.treeLook(i, x, y)].fall[i % 4][2], st = this.stumpLook, [sx, sy] = toScreen(x, y); t.stamp(Math.round(sx), Math.round(sy), (ctx, px, py) => { ctx.drawImage(s2.img, Math.round(px - s2.ax), Math.round(py - s2.ay)); ctx.drawImage(st.img, Math.round(px - st.ax), Math.round(py - st.ay)); }); });
    for (const o of t.oil) if (o.found) t.oilPool(o.cx, o.cy, o.big);
    if (this.reshaped.size) this.repaintSquares([...this.reshaped.keys()], this.fallen);
    this.updateLand(); // (the borders as they stood, worked out before play resumes: done after, all your ground lit up as newly won)
    this.nextAuto = this.stats.time + AUTOSAVE; this.state = 'play'; this.ticking = null; this.shownAt = 0;
    this.banner = { title: 'GAME LOADED', sub: `MINUTE ${Math.floor(this.stats.time / 60)}`, t: 3, c: C.cream };
  }
  async saveGame(slot: Slot) {
    if (this.saving || (this.state !== 'play' && this.state !== 'paused')) return;
    this.saving = true;
    try {
      const t0 = performance.now(), json = JSON.stringify(this.snapshot()), t1 = performance.now();
      const bytes = await writeSave(slot, { v: SAVE_VERSION, seed: this.seed, name: this.seedName, players: this.players, size: N, rules: this.rules, west: WEST, time: this.stats.time, at: Date.now() }, json);
      this.saveReport = { snapshotMs: Math.round(t1 - t0), totalMs: Math.round(performance.now() - t0), jsonKB: Math.round(json.length / 1024), savedKB: Math.round(bytes / 1024) };
      if (slot === 'save') this.savedAt = this.time;
    } catch (e) { console.error(e); if (slot === 'save') this.bark = { who: 'Quartermaster', line: 'Could not save the game.', t: 3 }; }
    this.saving = false;
  }

  // ------------------------------------------------------------------ frame size
  resize() {
    if (!innerWidth || !innerHeight) return; // a hidden or minimised window can report no size: keep the last one (a zero-size frame made the shadow layer zero-size, and drawing it stopped the game)
    const dpr = devicePixelRatio, dw = innerWidth * dpr, dh = innerHeight * dpr;
    // The battlefield's zoom: whole pixels only (a part pixel would make the art shimmer); - and + zoom from there, remembered between games
    // A phone on its side gets its own layout (see drawPhone): the battlefield the whole screen, and, while playing, the interface
    // drawn twice the size, so its words read and every button takes a thumb. It starts a step closer in, too.
    this.phone = TOUCH && innerHeight < 560; this.look = this.phoneLook();
    const base = this.phone ? Math.max(2, Math.round(dpr * 1.4)) : Math.max(2, Math.round(dw / 1000)); // (3 on a laptop's retina screen: about 1,000 map pixels across)
    this.kBase = base; this.k = this.kFor(this.zoomStep); // the furthest zoom goes down to real pixels: a commander's view
    this.FW = Math.floor(dw / this.k); this.FH = Math.floor(dh / this.k);
    this.canvas.width = this.FW; this.canvas.height = this.FH;
    this.canvas.style.width = (this.FW * this.k) / dpr + 'px'; setFilter(this.canvas, exposure(BRIGHTS[this.brightness][1])); audio.setLevel(VOLUMES[this.volume][1]);
    this.canvas.style.height = (this.FH * this.k) / dpr + 'px';
    this.sizeOver(); setFilter(this.over, exposure(BRIGHTS[this.brightness][1]));
    this.overCtx.imageSmoothingEnabled = false;
    this.kH = this.look === 'play' ? Math.max(2, Math.round(dpr * 2)) : this.look === 'menu' ? Math.max(2, Math.round(dpr * 4 / 3)) : this.look === 'record' ? Math.max(2, Math.round(dpr)) : Math.max(2, Math.round(dw / 720) - 1); // (a phone's menus: a point and a third to the pixel, so their words read and their buttons take a thumb; see phoneTitle)
    this.HW = Math.floor(dw / this.kH); this.HH = Math.floor(dh / this.kH);
    this.hud.width = this.HW; this.hud.height = this.HH;
    this.hud.style.width = (this.HW * this.kH) / dpr + 'px'; this.hud.style.height = (this.HH * this.kH) / dpr + 'px';
    // The side panel is as wide as the screen's height allows (up to 210): the radar fills its width, and the
    // build grid goes four across so the longest list fits with no gaps. Short screens keep the narrow panel.
    const most = Math.max(BUILDS.filter((d) => d.kind === 'structure').length, BUILDS.filter((d) => d.kind === 'unit').length);
    SB = this.phone ? 0 : 150; // (a phone has no side panel: its pieces float over the battlefield)
    if (!this.phone) for (let w = 210; w >= 180; w -= 2) if (58 + (w - 20) + 8 + 46 + 5 + 14 + Math.ceil(most / 4) * 36 + 36 + 44 <= this.HH) { SB = w; break; }
    const mini = this.phone ? 64 : SB - 22;
    if (MINI.s !== mini) { MINI.s = mini; if (this.terrain?.minimap) this.terrain.paintMinimap(); }
    this.hctx.imageSmoothingEnabled = false;
  }
  zoom(step: number) {
    const cx = this.vx + this.FW / 2, cy = this.vy + this.FH / 2;
    const s = Math.max(-3, Math.min(3, this.zoomStep + step));
    if (s === this.zoomStep) return;
    this.zoomStep = s; this.store('zoom', String(s)); this.resize();
    this.goalX = this.vx = cx - this.FW / 2; this.goalY = this.vy = cy - this.FH / 2;
  }

  // ------------------------------------------------------------------ input
  framePos(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect(), dpr = devicePixelRatio;
    this.mouse.hx = (e.clientX * dpr) / this.kH; this.mouse.hy = (e.clientY * dpr) / this.kH; // panel pixels
    return [((e.clientX - r.left) / r.width) * this.FW, ((e.clientY - r.top) / r.height) * this.FH];
  }
  // the part of the screen that shows the battlefield (left of the side panel)
  worldW() { return this.FW - (SB * this.kH) / this.k; }
  worldH() { return this.FH; }
  inView(_y?: number) { return this.mouse.hx < this.HW - SB; }

  bindInput() {
    const M = this.mouse, el = this.canvas;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (this.sound) audio.start(); // (browsers allow sound only after a click or a key: either one switches it on)
      const P = this.picker;
      if (P.typing !== null && this.state === 'title') { // typing a map's name: letters, numbers and spaces; Enter shows that map, Esc leaves it be
        e.preventDefault();
        if (e.code === 'Enter' || e.code === 'NumpadEnter') { const t = P.typing.trim(); P.typing = null; this.showMap(t ? pickOf(t) : rollMap()); }
        else if (e.code === 'Escape') { P.typing = null; audio.bloop(); }
        else if (e.code === 'Backspace') P.typing = P.typing.slice(0, -1);
        else if (e.key.length === 1 && /[a-z0-9 -]/i.test(e.key) && P.typing.length < 24) { P.typing += e.key.toUpperCase(); audio.blip(); }
        return;
      }
      if (this.state === 'title' && this.titlePage === 'map' && !this.service.view) { // the map picker: left and right flick through maps
        const k = ({ ArrowLeft: 'map:prev', ArrowRight: 'map:next', KeyA: 'map:prev', KeyD: 'map:next', KeyS: 'map:save', KeyT: 'map:type', Escape: 'map:back', Backspace: 'map:back', Enter: 'deploy', NumpadEnter: 'deploy', Space: 'map:next' } as Record<string, string>)[e.code];
        if (k) { e.preventDefault(); this.menu(k); }
        else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') this.menu('map:filter' + (e.code === 'ArrowUp' ? '<' : ''));
        return;
      }
      if (this.inMenu()) {
        const n = this.menuItems.length;
        if (e.code === 'Escape' && this.service.view) { this.menu('rec:back'); return; }
        if (this.state === 'title' && this.titlePage === 'home' && !this.service.view && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) { const order = Object.keys(MODES); this.menu('mode:' + order[(order.indexOf(this.rules) + order.length + (e.code === 'ArrowRight' ? 1 : -1)) % order.length]); }
        if (e.code === 'ArrowDown') { this.menuHot = (this.menuHot + 1) % n; audio.blip(); }
        if (e.code === 'ArrowUp') { this.menuHot = (this.menuHot + n - 1) % n; audio.blip(); }
        if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); const m = this.menuItems[Math.min(this.menuHot, n - 1)]; if (m) this.menu(m.id); } // (the lit one may be from a longer menu)
        if ((e.code === 'Escape' || e.code === 'KeyP') && this.state === 'paused') this.menu('resume');
        if ((e.code === 'Escape' || e.code === 'Backspace') && this.state === 'title' && this.titlePage === 'setup') this.menu('home');
        return;
      }
      if (this.state !== 'play') return;
      if (e.code === 'KeyP' || (e.code === 'Escape' && !this.placing && !this.aiming && !this.selected().length && !this.selBld)) { this.state = 'paused'; this.menuHot = 0; audio.click(); return; }
      const m = /^Digit(\d)$/.exec(e.code);
      if (m && +m[1] >= 1 && +m[1] <= 5 && !e.ctrlKey && !e.metaKey) this.pickDivision(+m[1] - 1); // divisions: the number picks it
      if (e.code === 'KeyS') this.order('stop');
      if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) this.order('fallBack'); // R: retreat
      if (e.code === 'KeyC' && !e.ctrlKey && !e.metaKey) this.order('scout');
      if (e.code === 'KeyG' && !e.ctrlKey && !e.metaKey) this.order('guard');
      if ((e.code === 'Delete' || e.code === 'Backspace') && this.selBld && this.selBld.team === 0) { if (!this.selBld.camp) this.order(this.selBld.rise < 1 ? 'cancel' : 'sell'); }
      if (e.code === 'Period') this.order('idleBuilder');
      if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey) this.order(e.shiftKey ? 'idleArmy' : 'army');
      if (e.code === 'KeyT') { const types = new Set(this.selected().map((u) => u.type)); if (types.size) this.select(this.units.filter((u) => u.team === 0 && types.has(u.type)), false); }
      if (e.code === 'KeyA' && !e.ctrlKey && !e.metaKey) this.order('amove');
      if (e.code === 'KeyE') this.order('empty');
      if (e.code === 'KeyX') this.order('scatter');
      if (e.code === 'KeyH') this.order('home');
      if (e.code === 'Space') { e.preventDefault(); this.order('alert'); }
      if (e.code === 'Tab') { e.preventDefault(); this.buildTab = this.buildTab === 'structure' ? 'unit' : 'structure'; this.selBld = null; audio.click(); }
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.zoom(-1);
      if (e.code === 'Equal' || e.code === 'NumpadAdd') this.zoom(1);
      if (e.code === 'Escape') { if (this.aiming) { this.aiming = null; this.guardFrom = null; return; } if (this.placing) { this.placing = null; this.planFrom = null; } else { this.select([], false); this.selBld = null; } }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') { e.preventDefault(); this.select(this.units.filter((u) => u.team === 0), false); }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    el.addEventListener('mouseenter', () => (M.in = true));
    el.addEventListener('mouseleave', () => (M.in = false));
    el.addEventListener('pointerdown', (e) => {
      const T = this.tch, finger = e.pointerType === 'touch';
      if (finger) {
        T.at.set(e.pointerId, [e.clientX, e.clientY]); this.fling = null;
        if (T.at.size > 1) { this.pinchStart(); return; }
        T.mode = 'mouse'; this.goFullscreen();
      }
      [M.x, M.y] = this.framePos(e);
      M.in = true;
      if (this.sound) audio.start();
      if (this.inMenu()) { const hit = this.menuHit(); if (hit === 'map:prev' || hit === 'map:next') { this.picker.swipe = { x: e.clientX, id: hit }; return; } if (hit) { this.menuOver = hit.replace(/<$/, ''); if (finger) { const r = this.menuRects.find((q) => q.id === hit)!; this.flash = { ...r, t: performance.now() }; this.buzz(8); } this.menu(hit); } return; } // (menuOver: a finger has no hover, so what it last touched is what's explained)
      if (this.state !== 'play') return;
      if (e.button === 1) { M.mid = true; e.preventDefault(); return; }
      const slot = finger && this.slots.find((sl) => M.hx > sl.x && M.hx < sl.x + sl.w && M.hy > sl.y && M.hy < sl.y + sl.h);
      if (slot) { T.mode = 'slot'; T.slot = slot.def; T.t0 = performance.now(); this.flash = { x: slot.x, y: slot.y, w: slot.w, h: slot.h, t: T.t0 }; this.buzz(8); return; } // a build button: a tap adds one, a hold takes one off
      if (this.uiClick(e.button)) return;
      const arrow = !this.placing && !this.aiming ? this.arrowHit() : null;
      if (arrow) { // an edge arrow: a click looks there; a right-click sends what's selected (soldiers take the site it points at)
        const [sx, sy] = toScreen(arrow.at[0], arrow.at[1]);
        if (e.button === 2 && this.selected().length) { this.command(sx, sy, false, undefined, this.bldAtScreen(sx, sy)); this.markers.push({ x: arrow.at[0], y: arrow.at[1], t: 0 }); } else if (e.button === 0) this.centre(arrow.at[0], arrow.at[1]);
        audio.click(); return;
      }
      if (finger && this.phone && this.placing && this.placing.key !== 'wall' && this.placing.key !== 'line') { T.mode = 'aim'; T.t0 = performance.now(); T.x0 = e.clientX; T.y0 = e.clientY; this.aimFinger(e, true); return; } // a phone moves the ghost, and BUILD lays it
      if (finger && !this.placing && !this.aiming) { T.mode = 'tap'; T.t0 = T.last = performance.now(); T.vx = T.vy = 0; T.x0 = e.clientX; T.y0 = e.clientY; return; } // a finger on the battlefield: wait to see if it taps, drags or holds
      if (this.placing) { if (e.button === 0) { if (this.placing.key === 'derrick') this.orderBlock([this.placeAt(this.placing)]); else this.planFrom = this.groundAt(M.x + this.vx, M.y + this.vy); } else if (this.planFrom) this.planFrom = null; else this.placing = null; return; } // press, drag to plan a line of wall or a block of buildings, let go to order it (a click is one)
      if (this.aiming === 'attack') { if (e.button === 0) this.command(M.x + this.vx, M.y + this.vy, true, undefined, this.bldAtScreen(M.x + this.vx, M.y + this.vy)); this.aiming = null; return; }
      if (this.aiming === 'barrage' || this.aiming === 'orbital') { if (e.button === 0) this.callIn(0, this.aiming, ...this.groundAt(M.x + this.vx, M.y + this.vy)); this.aiming = null; return; } // (AUTOPILOT's call-ins)
      if (this.aiming === 'guard') { if (e.button === 0) this.guardFrom = this.groundAt(M.x + this.vx, M.y + this.vy); else this.aiming = null; return; } // press: a click guards, a drag patrols
      if (e.button === 0) { M.down = true; M.sx = M.x; M.sy = M.y; M.drag = false; }
      if (e.button === 2) {
        if (this.intent(M.x + this.vx, M.y + this.vy).kind === 'move') { M.rdown = true; M.rsx = M.x + this.vx; M.rsy = M.y + this.vy; } // a move waits for the release: it may be a drag
        else this.rightClick(M.x + this.vx, M.y + this.vy);
      }
    });
    addEventListener('pointermove', (e) => {
      const T = this.tch;
      if (e.pointerType === 'touch') {
        const was = T.at.get(e.pointerId); if (!was) return;
        T.at.set(e.pointerId, [e.clientX, e.clientY]);
        if (T.mode === 'pinch') { this.pinchMove(); return; }
        if (T.mode === 'aim') { this.aimFinger(e, true); return; }
        if (T.mode === 'tap' && dm.hypot(e.clientX - T.x0, e.clientY - T.y0) > 10) T.mode = 'pan';
        if (T.mode === 'pan') { // the map follows the finger, and remembers how fast it went for the flick
          const s = this.FW / this.canvas.getBoundingClientRect().width, dx = (was[0] - e.clientX) * s, dy = (was[1] - e.clientY) * s, now = performance.now(), dt = Math.max(0.004, (now - T.last) / 1000);
          this.pan(dx, dy); this.vx = this.goalX; this.vy = this.goalY;
          T.vx = T.vx * 0.6 + (dx / dt) * 0.4; T.vy = T.vy * 0.6 + (dy / dt) * 0.4; T.last = now;
          [M.x, M.y] = this.framePos(e); return;
        }
        if (T.mode === 'tap') return;
      }
      const [x, y] = this.framePos(e);
      if (M.mid) { this.pan(M.x - x, M.y - y); this.vx = this.goalX; this.vy = this.goalY; }
      M.x = x; M.y = y;
      this.traceLine();
      if (M.down && dm.hypot(M.x - M.sx, M.y - M.sy) > 3) M.drag = true;
      if (M.down && M.onMap) this.minimapJump();
      if (this.inMenu()) { const hit = this.menuHit(); if (hit !== this.menuOver) { this.menuOver = hit; if (hit) audio.blip(); } if (hit) { const i = this.menuItems.findIndex((m) => m.id === hit); if (i >= 0) this.menuHot = i; } } // (a mode card isn't in the list: pointing at one leaves the keyboard's place) // (a blip as the pointer reaches something new)
    });
    addEventListener('pointercancel', (e) => { // the phone took the touch away (a call, a system swipe): drop it, do nothing
      const T = this.tch;
      if (e.pointerType !== 'touch' || !T.at.delete(e.pointerId) || T.at.size) return;
      if (T.mode === 'pinch') for (const c of [this.canvas, this.over]) c.style.transform = '';
      T.mode = 'none'; M.in = false; M.down = false; M.drag = false; M.onMap = false; this.planFrom = null; this.guardFrom = null;
    });
    addEventListener('pointerup', (e) => {
      const T = this.tch, sw = this.picker.swipe;
      if (sw) { this.picker.swipe = null; const dx = e.clientX - sw.x; this.menu(Math.abs(dx) > 24 ? (dx < 0 ? 'map:next' : 'map:prev') : sw.id); } // (the map picker's picture: a tap on either half, or a swipe, flicks)
      if (e.pointerType === 'touch') {
        if (!T.at.delete(e.pointerId) || T.at.size) return; // (a pinch ends when the last finger lifts)
        const mode = T.mode; T.mode = 'none'; M.in = false; queueMicrotask(() => { M.hx = M.hy = -1e4; }); // (no hover with no finger: the edge of the screen mustn't scroll the map, nor a tip stay up)
        if (mode === 'pinch') { this.pinchEnd(); return; }
        if (mode === 'none') return;
        if (mode === 'aim') { if (performance.now() - T.t0 < 250 && dm.hypot(e.clientX - T.x0, e.clientY - T.y0) < 10) this.aimFinger(e, false); return; } // (a quick tap puts it right there; a slide leaves it where it was shown)
        if (mode === 'pan') { if (performance.now() - T.last < 80 && dm.hypot(T.vx, T.vy) > 60) this.fling = [T.vx, T.vy]; return; }
        [M.x, M.y] = this.framePos(e);
        if (mode === 'tap') { this.tapAt(); return; }
        if (mode === 'slot') { if (T.slot) this.buildClick(T.slot, 0); return; }
        if (mode === 'hold' && !M.drag) { M.down = false; this.rightClick(M.x + this.vx, M.y + this.vy); return; }
        // 'mouse', or a hold that dragged a box: the mouse's own release below
      }
      if (e.button === 0 && this.planFrom && this.placing) { const d = this.placing, from = this.planFrom; if (d.key === 'line') this.orderLine(); /* (while the drag is still known) */ this.planFrom = null; if (d.key === 'line') return; if (d.key === 'wall') { const [ax, ay] = this.placeAt(d, from); this.orderWall([ax, ay], this.placeAt(d)); } else this.orderBlock(this.blockAt(d, from)); }
      if (e.button === 0 && this.aiming === 'guard' && this.guardFrom) {
        const from = this.guardFrom, to = this.groundAt(M.x + this.vx, M.y + this.vy), [ax, ay] = toScreen(from[0], from[1]), [bx, by] = toScreen(to[0], to[1]);
        this.aiming = null; this.guardFrom = null;
        if (dm.hypot(bx - ax, by - ay) > 16) this.guardWith(from, null, [from, to]);
        else { const b = this.bldAtScreen(M.x + this.vx, M.y + this.vy); this.guardWith(to, b && b.team === 0 && b.dying < 0 ? b : null, null); }
        return;
      }
      if (e.button === 1) M.mid = false;
      if (e.button === 2 && M.rdown) { const d = this.dragLine(); M.rdown = false; this.command(M.rsx, M.rsy, false, d?.line, this.bldAtScreen(M.rsx, M.rsy)); return; }
      if (e.button !== 0 || !M.down) return;
      M.down = false;
      if (M.onMap) { M.onMap = false; return; }
      if (M.drag) {
        const x0 = Math.min(M.sx, M.x) + this.vx, x1 = Math.max(M.sx, M.x) + this.vx, y0 = Math.min(M.sy, M.y) + this.vy, y1 = Math.max(M.sy, M.y) + this.vy;
        this.select(this.units.filter((u) => { const [sx, sy] = this.scr(u); return u.team === 0 && sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1; }), e.shiftKey);
      } else this.clickAt(e.shiftKey);
    });
    // Two-finger swipe (or the mouse wheel) slides the map. Pinching does nothing, so the view
    // never jumps by accident; zoom is on the - and = keys.
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.state !== 'play' || e.ctrlKey) return;
      const f = e.deltaMode === 1 ? 16 : 1; // some mice report lines, not pixels
      this.pan((e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * f * 0.5, e.shiftKey ? 0 : e.deltaY * f * 0.5);
    }, { passive: false });
    addEventListener('gesturestart', (e) => e.preventDefault()); // Safari's own pinch-to-zoom
  }

  // a left-click at the pointer: pick your own unit (twice quickly: all of its kind on screen) or building, or nothing
  clickAt(shift: boolean, u = this.unitAt(this.mouse.x + this.vx, this.mouse.y + this.vy)) {
    const M = this.mouse, now = performance.now();
    if (u && u.team === 0) {
      if (now - M.last < 320 && dm.hypot(M.x - M.lx, M.y - M.ly) < 16) this.select(this.units.filter((o) => o.team === 0 && o.type === u.type && this.onScreen(o)), shift); // (twice in the same spot: two quick taps in different places are two picks)
      else if (shift && u.selected) u.selected = false;
      else this.select([u], shift);
    } else {
      if (!shift) this.select([], false);
      const b = this.bldAtScreen(M.x + this.vx, M.y + this.vy);
      this.selBld = b && b.team === 0 && (!CAPTURE[b.type] || b.garrison > 0 || b.type === 'uplink') ? b : null; // (the uplink, held, can be aimed even empty)
      if (this.selBld) audio.click();
    }
    M.last = now; M.lx = M.x; M.ly = M.y;
  }
  // a right-click at this map point, short of a drag: a selected building aims its strike or sets where its units gather; units take the order
  rightClick(px: number, py: number) {
    const b = this.selBld;
    if (b && b.team === 0 && !this.selected().length) {
      const [gx, gy] = this.groundAt(px, py);
      if (!CHARGE[b.type]) { this.setRally(b, gx, gy); this.markers.push({ x: gx, y: gy, t: 0 }); audio.click(); }
      else if (!this.launch(b, gx, gy)) this.bark = { who: b.name, line: `Not ready yet: ${Math.floor(((b.timer ?? 0) / CHARGE[b.type]) * 100)}% charged.`, t: 2.5 };
      else this.markers.push({ x: gx, y: gy, t: 0 });
    } else this.command(px, py, false, undefined, this.bldAtScreen(px, py));
  }

  // ------------------------------------------------------------------ touch
  // A finger is not a mouse, so on the battlefield it gets its own grammar. One finger: a tap picks your own unit
  // (twice: all of its kind on screen), or sends what's selected there, as a right-click would (move, attack, capture,
  // build; a plain move onto your own building picks the building instead); a drag slides the map and a flick carries on;
  // a press held still until its ring fills, then dragged, boxes units in, or let go, is a right-click (a rally point, a
  // strike). Two fingers slide the map and pinch to zoom. On the side panel, and while aiming, it's a left button; placing a
  // building on a phone, it slides the ghost (just above it, so it shows) and BUILD lays it ('aim'); a wall or a line is dragged.
  tch = { moved: 0, r: 1, k0: 2, mode: 'none' as 'none' | 'mouse' | 'tap' | 'pan' | 'hold' | 'pinch' | 'slot' | 'aim', slot: null as BuildDef | null, at: new Map<number, [number, number]>(), t0: 0, x0: 0, y0: 0, last: 0, vx: 0, vy: 0, d0: 0, mx: 0, my: 0 };
  fling: [number, number] | null = null; // the map still sliding after a flick (map pixels a second)
  tapAt() {
    if (this.tray) { this.tray = null; return; } // (a tap beside the open tray puts it away, and does nothing else)
    const px = this.mouse.x + this.vx, py = this.mouse.y + this.vy, b = this.bldAtScreen(px, py), kind = this.intent(px, py).kind;
    const u = this.unitAt(px, py, this.fingertip(), 0) ?? this.unitAt(px, py); // a fingertip is wide: your own units answer to a near miss
    const job = kind === 'capture' || kind === 'enter' || kind === 'build' || kind === 'repair'; // (your soldier standing in front of a building: the tap is for the building)
    const strike = !this.selected().length && this.selBld?.team === 0 && CHARGE[this.selBld.type] && u?.team !== 0 && b?.team !== 0; // (a selected uplink, EMP or herd: picked to be aimed, so the tap aims it)
    const ring = (c: string) => { this.taps.push({ x: px, y: py, t: performance.now(), c }); this.buzz(c === C.gold ? 6 : 10); };
    if (strike) { this.rightClick(px, py); ring(C.bad); }
    else if (!this.selected().length || (u?.team === 0 && !job) || (kind === 'move' && b?.team === 0)) { this.clickAt(false, u); if (u?.team === 0 || this.selBld) ring(C.gold); }
    else { this.command(px, py, false, undefined, b); ring(kind === 'attack' ? C.bad : C.ok); }
  }
  fingertip() { return Math.max(9, (22 * devicePixelRatio) / this.k); } // a fingertip's reach in map pixels: about 22 points, half a fingertip
  // a held finger that hasn't moved becomes a box (or a right-click, if let go); on a build button, it takes one off: called every frame
  touchHold() {
    const T = this.tch, M = this.mouse;
    if ((T.mode !== 'tap' && T.mode !== 'slot') || performance.now() - T.t0 < 420) return;
    if (T.mode === 'slot') { T.mode = 'mouse'; if (T.slot) this.buildClick(T.slot, 2); navigator.vibrate?.(12); return; }
    T.mode = 'hold'; M.down = true; M.sx = M.x; M.sy = M.y; M.drag = false;
    navigator.vibrate?.(12);
  }
  // a building being placed on a phone: its ghost sits just above the finger, so the finger never hides it
  aimFinger(e: PointerEvent, lifted: boolean) {
    const [x, y] = this.framePos(e), s = this.FW / this.canvas.getBoundingClientRect().width;
    this.aimAt = this.groundAt(x + this.vx, y - (lifted ? 34 * s : 0) + this.vy);
  }
  aimAt: [number, number] | null = null; // where a phone's building ghost was left (ground pixels)
  // Two fingers: the map follows them, and pinching scales the picture smoothly under them (stretched for the moment); let go
  // and it settles on the nearest whole zoom (part pixels would make the art shimmer), the ground between them staying put. A
  // quick two-finger tap that hardly moves is BACK: put the building away, close the tray, or let go of what's picked.
  pinchStart() {
    const T = this.tch, M = this.mouse, [[ax, ay], [bx, by]] = [...T.at.values()];
    M.down = false; M.drag = false; M.onMap = false; this.planFrom = null; this.guardFrom = null; // (a box or a plan half-drawn is dropped: two fingers mean the map)
    T.mode = 'pinch'; T.d0 = dm.hypot(bx - ax, by - ay); T.mx = (ax + bx) / 2; T.my = (ay + by) / 2; T.t0 = performance.now(); T.moved = 0; T.r = 1; T.k0 = this.k;
  }
  // Each move: the ground that was under the fingers goes under them again, at the zoom they ask for. That zoom is drawn at
  // the nearest whole zoom below it and stretched the rest of the way, so the picture never shrinks away from the screen's edges.
  pinchMove() {
    const T = this.tch, [[ax, ay], [bx, by]] = [...T.at.values()], mx = (ax + bx) / 2, my = (ay + by) / 2, d = dm.hypot(bx - ax, by - ay);
    const at = this.groundUnder(T.mx, T.my);
    T.moved += dm.hypot(T.mx - mx, T.my - my); T.mx = mx; T.my = my;
    const lo = this.kFor(-3) / T.k0, hi = this.kFor(3) / T.k0, r = d / T.d0;
    T.r = r < lo ? lo - (lo - r) * 0.25 : r > hi ? hi + (r - hi) * 0.25 : r; // (past the last zoom it gives a little, then stops)
    const want = T.k0 * T.r; let st = -3; for (let k = -3; k <= 3; k++) if (this.kFor(k) <= want) st = k;
    this.pinchShow(at, mx, my, st, want);
  }
  pinchEnd() { // let go: settle on the nearest whole zoom
    const T = this.tch, quick = performance.now() - T.t0 < 300 && T.moved < 12 && Math.abs(T.r - 1) < 0.08, want = T.k0 * T.r;
    const off = (st: number) => Math.max(this.kFor(st) / want, want / this.kFor(st)); // (how far a zoom is from the stretch, as a ratio)
    let best = this.zoomStep; for (let st = -3; st <= 3; st++) if (off(st) < off(best)) best = st;
    this.pinchShow(this.groundUnder(T.mx, T.my), T.mx, T.my, best, this.kFor(best));
    for (const c of [this.canvas, this.over]) c.style.transform = '';
    if (quick) this.back();
  }
  groundUnder(cx: number, cy: number): [number, number] { const r = this.canvas.getBoundingClientRect(), s = this.FW / r.width; return [this.vx + (cx - r.left) * s, this.vy + (cy - r.top) * s]; } // (screen point -> battlefield frame pixels, as shown, stretch and all)
  pinchShow(at: [number, number], mx: number, my: number, st: number, want: number) {
    for (const c of [this.canvas, this.over]) c.style.transform = '';
    if (st !== this.zoomStep) this.zoom(st - this.zoomStep);
    const r = this.canvas.getBoundingClientRect(), s = this.FW / r.width;
    this.goalX = this.vx = at[0] - (mx - r.left) * s; this.goalY = this.vy = at[1] - (my - r.top) * s;
    for (const c of [this.canvas, this.over]) { c.style.transformOrigin = `${mx}px ${my}px`; c.style.transform = `scale(${want / this.k})`; }
  }
  kFor(step: number) { return Math.max(step <= -1 ? 1 : 2, this.kBase + step); } // the battlefield's zoom at a zoom step (see resize)
  kBase = 2;
  back() { // BACK: undo the last thing in hand
    if (this.placing) { this.placing = null; this.aimAt = null; } else if (this.tray) this.tray = null; else if (this.aiming) { this.aiming = null; this.guardFrom = null; } else { this.select([], false); this.selBld = null; }
    audio.click(); this.buzz(8);
  }
  buzz(ms: number) { if (TOUCH) navigator.vibrate?.(ms); } // a small knock in the hand (phones that allow it)
  // what a touch did, answered where it landed: a ring on the battlefield (gold: picked; green: sent; red: attack), a flash on a button
  taps: { x: number; y: number; t: number; c: string }[] = []; flash: { x: number; y: number; w: number; h: number; t: number } | null = null;
  goFullscreen() { // a phone's browser bars take a fifth of a short screen: the first touch asks for all of it, sideways (where the phone allows)
    if (this.askedFull || !matchMedia('(pointer: coarse)').matches) return;
    this.askedFull = true;
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => {});
  }
  askedFull = false;
  alertSeen = ''; alertAt0 = 0;
  bannerAt = 0; replied = ''; goalSeen = ''; goalAt0 = 0; // bannerAt: when the banner was last drawn; replied: a unit's last reply (a phone doesn't print it); goalSeen, goalAt0: the step a phone's NEXT line shows, and since when
  capLine = ''; capT = 0; // the radio line on show, and since when (a phone pages through a long one)
  phone = false; look: '' | 'play' | 'menu' | 'record' = ''; // phone: a phone on its side, with its own layout; look: the size its interface is drawn at, see phoneLook
  // A phone's interface size: in a battle two points to the pixel, so every button takes a thumb; the menus a point and a
  // third (they're laid out for a thumb at that size, see phoneTitle); the service record a point (its pages are big ones)
  phoneLook() { return !this.phone ? '' : this.service.view ? 'record' : this.state === 'play' ? 'play' : 'menu'; }

  setRally(b: Bld, gx: number, gy: number) { b.rally = [gx, gy]; }
  menu(id: string) {
    const back = id.endsWith('<'); if (back) id = id.slice(0, -1); // a setting turned back a step ('level<'), not on (a phone's tiles: their left end)
    const turn = <T,>(order: T[], now: T) => order[(order.indexOf(now) + (back ? order.length - 1 : 1)) % order.length];
    if (id === 'records' || id.startsWith('rec:')) { audio.start(); audio.bloop(); this.serviceMenu(id); return; }
    if (id.startsWith('map:')) { audio.start(); this.mapMenu(id); return; }
    audio.start(); if (id === 'deploy' || id === 'continue' || id === 'loadsave' || id === 'learn') audio.fanfare(); else audio.bloop();
    this.picker.typing = null;
    if (id === 'learn' && WEST) { // the lesson is always Standard: the Wild West's map is its own, so a fresh Standard page first. Your own settings come back when you leave it (quit)
      try { if (!sessionStorage.getItem('conquer-restore')) sessionStorage.setItem('conquer-restore', JSON.stringify({ rules: this.setting('rules', 'standard'), players: String(storedPlayers()) })); sessionStorage.setItem('conquer-learn', '1'); } catch {}
      this.store('rules', 'standard'); location.reload(); return;
    }
    if (id === 'learn') { this.level = 'easy'; this.rules = 'standard'; this.lesson = { step: 0, t: this.time }; this.menu('deploy'); return; } // a guided first game against an easy enemy that waits
    if (id === 'skipLesson') { this.lesson = null; return; }
    if (id.startsWith('challenge:')) { // a challenge battle: a Standard one-on-one with its own enemy and rules, at the usual $6,000
      const ch = CHALLENGE[id.slice(10)]; if (!ch) return;
      if (WEST || storedPlayers() !== 2 || this.state !== 'title') { // a fresh Standard two-side map first (from the end screen too: the finished battle mustn't carry on). Your own settings come back when you leave it (quit)
        try { if (!sessionStorage.getItem('conquer-restore')) sessionStorage.setItem('conquer-restore', JSON.stringify({ rules: this.setting('rules', 'standard'), players: String(storedPlayers()) })); sessionStorage.setItem('conquer-challenge', ch.id); } catch {}
        this.store('rules', 'standard'); this.store('players', '2'); location.reload(); return;
      }
      this.service.view = null; this.challenge = ch.id; this.rules = 'standard'; this.level = ch.level; this.plan = ch.plan; this.money = 6000; this.lesson = null;
      if (this.side !== 'army' || this.foe !== 'army') { this.side = this.foe = 'army'; this.setFactions(); for (const t of this.sides) for (const k of Object.keys(SWARM)) if (ART[k]) this.bakeUnit(k, t); } // (army against army, as every brief is written: AGAINST THE SKY was fought against drone trucks on the ground. Your settings are kept)
      this.menu('deploy'); return;
    }
    if (id === 'setup' || id === 'home') { this.titlePage = id; this.menuHot = id === 'home' ? Math.max(0, this.menuItems.findIndex((m) => m.id === 'setup')) : 0; return; }
    if (id === 'deploy') {
      if (this.chosen.seed !== this.seed) { noteRecent(this.chosen); this.reload(this.chosen.name, true); return; } // another map from the picker: made fresh
      noteRecent(this.chosen); if (!WEST) noteFound(this.terrain.kind); // (a map played is a type found, picked or not)
      if (this.size !== N || (this.rules === 'west') !== WEST || (WEST && (this.factions[0] !== sideFor(this.side, true) || this.factions[1] !== sideFor(this.foe, true)))) { this.reload(this.seedName, true); return; } // a new map size, or the Wild West in or out (or its sides changed), needs a fresh load
      if (storedPlayers() !== this.players) { this.reload(this.seedName, true); return; } // a different number of sides needs a new map
      this.state = 'play';
      if (this.players === 4 && this.mode === 'teams') this.ally = [0, 1, 2, 1, 0, 5]; // you and gold against red and green
      this.setFactions();
      this.ais = this.sides.filter((t) => t !== 0).map((t) => new AI(this, this.level, t, t === 1 && this.plan !== 'random' ? (this.plan as Plan) : undefined));
      if (this.R.auto) this.ais.push(new AI(this, this.level, 0)); // (AUTOPILOT: your own general, as good as the enemy's, but the enemy earns more: left alone it slowly loses, and your calls are what win)
      this.ai = this.ais[0];
      for (const t of this.sides) this.prods[t].credits = this.money * (this.hostile(0, t) ? CHALLENGE[this.challenge]?.foeStart ?? this.R.start ?? 1 : 1);
      if (!this.lesson) this.readyBase(); // (the lesson teaches putting these up)
      { const [bx, by] = this.terrain.bases[0]; this.centre(bx * CELL, by * CELL); this.vx = this.goalX; this.vy = this.goalY; } // back home: the title screen drifts the camera across the map, and a few minutes on it left you staring at fog
      if (CHALLENGE[this.challenge]) this.banner = { title: CHALLENGE[this.challenge].name, sub: CHALLENGE[this.challenge].brief, t: 7, c: C.gold }; // (a challenge: its goal and its catch)
      else if (this.R.goal && !this.lesson) this.banner = { title: this.R.name, sub: this.R.goal, t: 6, c: C.gold }; // (every game starts with its goal; the lesson has its own words)
      this.say(this.units[0], 'select');
    }
    if (id === 'plan') { this.plan = turn(['random', 'armour', 'air', 'siege', 'colossus'], this.plan); this.store('plan', this.plan); }
    if (id === 'size') { this.size = turn(SIZES, this.size); this.store('size', String(this.size)); }
    if (id === 'money') { this.money = turn([4000, 6000, 12000, 25000], this.money); this.store('money', String(this.money)); }
    if (id === 'newmap') { this.reload(rollMap().name, true); return; } // (the end screen: straight into a battle on a new map)
    if (id === 'players') { this.store('players', String(turn([2, 3, 4], storedPlayers()))); }
    if (id === 'mode') { this.mode = this.mode === 'teams' ? 'ffa' : 'teams'; this.store('mode', this.mode); }
    if (id.startsWith('mode:')) { this.rules = id.slice(5) in MODES ? id.slice(5) : 'standard'; this.store('rules', this.rules); }
    if (id === 'side' || id === 'foe') { const west = this.rules === 'west', now = sideFor(this[id], west); this[id] = now !== 'army' ? 'army' : west ? 'nations' : 'swarm'; this.store(id, this[id]); this.setFactions(); if (!WEST) for (const t of this.sides) for (const k of Object.keys(SWARM)) if (ART[k]) this.bakeUnit(k, t); } // (the pieces that look different, drawn again for the side that now plays them; WILD WEST: the start reloads for a new side)
    if (id === 'hints') { this.hints = !this.hints; this.store('hints', this.hints ? 'on' : 'off'); }
    if (id === 'level') {
      this.level = turn<Level>(['easy', 'normal', 'hard', 'brutal'], this.level);
      try { localStorage.setItem('conquer-level', this.level); } catch {}
    }
    if (id === 'sound') { this.volume = turn(VOLUMES.map((_, i) => i), this.volume); this.store('volume', String(this.volume)); audio.setLevel(VOLUMES[this.volume][1]); }
    if (id === 'brightness') { this.brightness = turn(BRIGHTS.map((_, i) => i), this.brightness); this.store('brightness', String(this.brightness)); setFilter(this.canvas, exposure(BRIGHTS[this.brightness][1])); setFilter(this.over, exposure(BRIGHTS[this.brightness][1])); }
    if (id === 'resume') this.state = 'play';
    if (id === 'save') void this.saveGame('save');
    if (id === 'continue' || id === 'loadsave') { // a save is loaded into a fresh page: its own map, made again from its seed
      const slot: Slot = id === 'loadsave' ? 'save' : this.newestSave()!, m = saveMetas()[slot]!;
      if (m.front) { this.loadNote = 'THAT SAVE IS FROM FRONT LINE, A MODE SINCE CUT: IT CAN\'T BE LOADED'; return; } // (its valley map is gone)
      this.store('size', String(m.size)); this.store('players', String(m.players)); if (m.west || m.rules === 'west') this.store('rules', 'west'); else if (this.rules === 'west') this.store('rules', 'standard'); // (the Wild West's map is its own: the save's decides)
      try { sessionStorage.setItem('conquer-load', slot); sessionStorage.setItem('conquer-seed', m.name ?? String(m.seed)); } catch {}
      location.reload(); return;
    }
    if (id === 'restart' || id === 'quit') {
      if ((this.state === 'play' || this.state === 'paused') && this.stats.time > 180 && this.rules !== 'sandbox') { this.service.career.streak = 0; saveCareer(this.service.career); } // (walking away from a battle ends a winning streak, as losing it would)
      try {
        sessionStorage.setItem('conquer-skip', id === 'restart' ? '1' : '');
        if (id === 'restart') sessionStorage.setItem('conquer-seed', this.seedName); // (the same battle again: the same map)
        if (id === 'restart' && this.challenge) sessionStorage.setItem('conquer-challenge', this.challenge); // (a challenge restarts as itself)
        if (id === 'restart' && !this.challenge) { // the same battle again: its own mode, enemy and sides, which a loaded save brought and the settings may not say. Your own settings come back when you leave it (quit)
          const now: Record<string, string> = { rules: this.rules, level: this.level, side: this.factions[0] ?? this.side, foe: this.factions[1] ?? this.foe, mode: this.mode };
          if (Object.entries(now).some(([k, v]) => this.setting(k, '') !== v) && !sessionStorage.getItem('conquer-restore')) sessionStorage.setItem('conquer-restore', JSON.stringify({ players: String(storedPlayers()), ...Object.fromEntries(Object.keys(now).map((k) => [k, this.setting(k, '')])) }));
          for (const [k, v] of Object.entries(now)) this.store(k, v);
        }
        const back = id === 'quit' && sessionStorage.getItem('conquer-restore'); // (leaving a challenge or a restarted save: your own settings again)
        if (back) { const r = JSON.parse(back); for (const [k, v] of Object.entries(r)) if (typeof v === 'string' && v) this.store(k, v); sessionStorage.removeItem('conquer-restore'); }
      } catch {}
      location.reload();
    }
  }

  // The map picker's buttons and keys (see drawMapPage)
  mapMenu(id: string) {
    const P = this.picker, back = id.endsWith('<'); if (back) id = id.slice(0, -1);
    const typing = P.typing !== null; P.typing = null;
    if (id === 'map:open') { this.titlePage = 'map'; this.menuHot = 1; audio.bloop(); return; } // (PLAY THIS MAP lit: Enter plays)
    if (id === 'map:back') { this.titlePage = 'setup'; this.menuHot = Math.max(0, this.menuItems.findIndex((m) => m.id === 'map:open')); this.previews?.close(); this.previews = null; audio.bloop(); return; }
    if (id === 'map:prev') { if (P.at > 0) { P.at--; audio.blip(); } else audio.bloop(); return; }
    if (id === 'map:next') { this.nextMap(); return; }
    if (id === 'map:save') { if (toggleSaved(this.state === 'title' ? this.chosen : pickOf(this.seedName))) audio.medal(); else audio.bloop(); return; } // (the end screen: the map just played)
    if (id === 'map:type') { P.typing = typing ? null : ''; audio.bloop(); return; }
    if (id === 'map:link') { const url = shareLink(this.chosen); void (this.phone && navigator.share ? navigator.share({ title: 'Ground Rules', text: `A map for Ground Rules: ${this.chosen.name}`, url }) : navigator.clipboard?.writeText(url))?.catch(() => {}); P.note = { text: this.phone && navigator.share ? '' : 'LINK COPIED: ANYONE WHO OPENS IT GETS THIS MAP', t: this.time }; audio.blip(); return; }
    if (id.startsWith('map:filter')) { // the type you ask for: a click on one (map:filter=caldera), or the next or last one you've found
      const found = foundKinds(), order = ['', ...(featuredFits(this.players) ? ['featured'] : []), ...KINDS.filter((k) => found.has(k.id)).map((k) => k.id), ...(savedMaps().length ? ['saved'] : [])];
      const f = id.includes('=') ? id.slice(id.indexOf('=') + 1) : order[(order.indexOf(P.filter) + (back ? order.length - 1 : 1)) % order.length];
      const list = listOf(f, this.players);
      if (f && !list && !found.has(f)) { P.note = { text: 'NOT FOUND YET: KEEP LOOKING, AND ONE DAY ONE WILL TURN UP', t: this.time }; audio.bloop(); return; }
      if (f === 'saved' && !savedMaps().length) { P.note = { text: 'NO SAVED MAPS YET: PRESS SAVE ON ONE YOU LIKE', t: this.time }; audio.bloop(); return; }
      P.filter = f; P.ahead = rollMap(list ? '' : f);
      if (f && (list ? !list.some((p) => p.seed === this.chosen.seed) : kindOfPick(this.chosen).id !== f)) this.nextMap(); else audio.blip(); // (a map of that type, or from that list, at once, unless this one is)
    }
  }
  // On to the next map: forward again through ones you've seen, or a new one (of the type asked for, or your next saved one)
  nextMap() {
    const P = this.picker;
    if (!P.filter && P.at < P.trail.length - 1) { P.at++; audio.blip(); return; }
    const l = listOf(P.filter, this.players);
    if (l) { const i = l.findIndex((p) => p.seed === this.chosen.seed); if (l.length) this.showMap(l[(i + 1) % l.length]); return; }
    this.showMap(P.ahead); P.ahead = rollMap(P.filter);
  }
  showMap(p: Pick) { const P = this.picker; P.trail = [...P.trail.slice(0, P.at + 1).filter((q) => q.seed !== p.seed), p].slice(-100); P.at = P.trail.length - 1; audio.blip(); }

  // ------------------------------------------------------------------ orders
  selected() { return this.frame ? [...this.frame.selected] : this.units.filter((u) => u.selected); }
  select(list: Unit[], add: boolean) {
    list = list.filter((u) => !u.mother); // (drones go where their truck sends them)
    if (!add) for (const u of this.units) u.selected = false;
    if (list.length) this.selBld = null;
    for (const u of list) u.selected = true;
    if (list.length) { this.say(list[0], 'select'); audio.click(); }
  }
  say(u: Unit, kind: 'select' | 'move') {
    if (kind === 'move' && u.def.vehicle) audio.fx(u.type === 'gunship' ? 'rotor' : u.type === 'bomber' ? 'jet' : audio.own('engine', this.nations(u.team)), u.x, u.y);
    const lines = u.def.barks[kind];
    this.bark = { who: u.def.name, line: pick(u.def.name + kind, lines), t: 3, pri: kind === 'select' ? 0 : 1 }; this.replied = this.bark.line;
  }
  // What a right-click at this screen point will do with what's selected. The cursor shows it and
  // command() acts on it, so the two never disagree.
  intent(px: number, py: number): { kind: 'none' | 'launch' | 'rally' | 'enter' | 'capture' | 'build' | 'repair' | 'claim' | 'attack' | 'move' | 'rebuild'; site?: Bld } {
    const sel = this.selected().filter((u) => u.team === 0);
    if (!sel.length) return { kind: this.selBld?.team !== 0 ? 'none' : CHARGE[this.selBld.type] ? 'launch' : 'rally' };
    const [wx, gy] = this.groundAt(px, py), site = this.bldAtScreen(px, py);
    if (site && CAPTURE[site.type] && sel.some((u) => !u.def.vehicle) && (site.team !== 0 || CAPTURE[site.type].garrison)) return { kind: site.team === 0 ? 'enter' : 'capture', site };
    if (site && site.team === 0 && site.max > 0 && !site.camp && (site.rise < 1 || site.hp < site.max) && sel.some((u) => u.type === 'builder')) return { kind: site.rise < 1 ? 'build' : 'repair', site };
    if (sel.some((u) => u.type === 'builder') && this.fallenAt(wx, gy)) return { kind: 'rebuild' };
    const foe = sel.some((u) => u.def.weapon) ? this.enemyAt(px, py) : null;
    if (foe && (this.isUnit(foe) || foe.type !== 'bridge' || sel.some((u) => u.def.weapon && WEAPONS[u.def.weapon].kind === 'shell'))) return { kind: 'attack' }; // a bridge needs explosives
    const d = this.unitAt(px, py);
    if (d && d.team === 2 && d.def.weapon && this.sees(d.x, d.y) && sel.some((u) => !u.def.air)) return { kind: 'claim' };
    return { kind: 'move' };
  }
  // at: the building the page saw under the cursor. The rules' own thread has no pictures to pick by, only the buildings'
  // footprints, so a click on the top of a building's picture used to come out there as a plain move (the cursor said CAPTURE).
  command(px: number, py: number, amove = false, line?: { mx: number; my: number; fx: number; fy: number; width: number }, at?: Bld | null) {
    this.pickAt = at !== undefined ? { px, py, b: at } : null;
    try { this.commandAt(px, py, amove, line); } finally { this.pickAt = null; }
  }
  pickAt: { px: number; py: number; b: Bld | null } | null = null;
  commandAt(px: number, py: number, amove: boolean, line?: { mx: number; my: number; fx: number; fy: number; width: number }) {
    this.general?.release(this.selected()); // (AUTOPILOT: units you order are yours until they're done)
    for (const u of this.selected()) { if (u.ride) this.dismount(u); u.fallBack = false; u.scouting = false; } this.unpatrol(this.selected()); for (const d of this.divisions) if (d?.attack && d.units.some((u) => u.selected)) d.attack = false; // (and an attacking division stands down) // a new order: off the vehicle first, and no longer falling back
    const sel = this.selected().filter((u) => u.team === 0);
    if (!sel.length) return;
    let [wx, gy] = line ? [line.mx, line.my] : this.groundAt(px, py); const { kind, site } = line ? { kind: 'move', site: null } : this.intent(px, py);
    if (site && (kind === 'enter' || kind === 'capture')) { // infantry sent onto a capturable site go in and take it
      const foot = sel.filter((u) => !u.def.vehicle);
      for (const u of foot) { this.sendIn(u, site); u.face = null; } // each to the nearest open side
      this.bark = { who: foot[0].def.name, line: site.team === 0 ? 'Moving in.' : 'Under new management, coming up.', t: 3, pri: 1 };
      return;
    }
    for (const u of sel) { u.enter = null; u.face = null; }
    const crew = sel.filter((u) => u.type === 'builder');
    for (const u of crew) u.moved = true; // sent somewhere by you: once free, it works for the Field Command nearest there (see builderHelp)
    if (site && (kind === 'build' || kind === 'repair')) { for (const u of crew) this.assignSite(u, site); this.say(crew[0], 'move'); return; }
    if (kind === 'rebuild') { const f = this.fallenAt(wx, gy); if (f) { this.rebuildBridge(f, 0, crew); this.bark = { who: 'Builder', line: `Rebuilding the bridge: $${DEF.bridge.cost} as we go.`, t: 3 }; } return; }
    for (const u of crew) { u.buildSite = null; u.hold = true; u.rest = 0; } // sent somewhere on purpose: it rests there a while before going back to the queue
    const enemy = line ? null : this.enemyAt(px, py), concrete = !!enemy && !this.isUnit(enemy) && enemy.type === 'bridge';
    const can = (u: Unit) => !!u.def.weapon && (!concrete || WEAPONS[u.def.weapon!].kind === 'shell'); // a bridge only falls to explosives
    if (enemy && sel.some(can)) { // attack!
      const go = sel.filter(can), [ex, ey] = this.posOf(enemy), mx = go.reduce((a, u) => a + u.x, 0) / go.length, my = go.reduce((a, u) => a + u.y, 0) / go.length, far = dm.hypot(ex - mx, ey - my);
      if (go.length > 1 && far > 12 * CELL) { // far off: they march there together in formation (fighting what's in the way), then all strike at once, rather than arriving one by one to be picked off
        const stand = 6 * CELL, sx = ex + ((mx - ex) / far) * stand, sy = ey + ((my - ey) / far) * stand;
        const up = this.mountUp(sel.filter((u) => !u.def.air && u.type !== 'builder')), fast = go.filter((u) => !u.ride && u.riders.length), slow = go.filter((u) => !u.ride && !u.riders.length);
        if (up && fast.length && slow.length) { this.orderUnits(fast, sx, sy, true, true); this.orderUnits(slow, sx, sy, true, true); } // the riders' vehicles go at their own pace; the walkers at theirs
        else this.orderUnits(go.filter((u) => !u.ride), sx, sy, true, true);
        const wave = { members: sel.filter((u) => can(u) || u.ride), first: -1 }; // they strike as one, once everyone's at the gathering point
        for (const u of wave.members) { u.strike = enemy; u.wave = wave; if (!u.ride) u.target = null; }
        if (up) this.mountNote = this.mountLine(up);
        this.markers.push({ x: sx, y: sy, t: 0 });
      } else for (const u of go) { u.target = enemy; u.forced = true; u.amove = false; u.chase = 0; u.goal = null; u.path = []; u.strike = null; }
      const weak = this.weakAgainst(go, enemy), note = this.mountNote; this.mountNote = '';
      this.bark = weak ? { who: weak.who, line: weak.line, t: 4, pri: 1 } : note ? { who: sel[0].def.name, line: note, t: 3, pri: 1 } : { who: sel[0].def.name, line: far > 12 * CELL && go.length > 1 ? pick('formation', ['Moving up together.', 'Forming up. We go in as one.', 'Advancing in formation.']) : pick(sel[0].def.name + 'attack', sel[0].def.barks.attack ?? ['Engaging.', 'Target acquired.', 'With pleasure.', 'They had it coming.']), t: 2.5, pri: 1 };
      return;
    }
    for (const u of sel) { u.forced = false; u.amove = amove || !!u.def.weapon; u.strike = null; u.wave = null; u.mopUp = null; u.gather = null; if (!amove) u.target = null; } // a plain move fights on the way too (RETREAT is how to pull out without fighting)
    { // a long attack-move by a real group: they meet short of it and go in together, rather than strung out in single file to be picked off one by one
      const mx = sel.reduce((s, u) => s + u.x, 0) / sel.length, my = sel.reduce((s, u) => s + u.y, 0) / sel.length, shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      if (amove && !line && !shift && sel.length >= 6 && dm.hypot(wx - mx, gy - my) > 20 * CELL) {
        this.orderUnits(sel.filter((u) => !u.ride && u.type !== 'builder'), wx, gy, true, true);
        this.markers.push({ x: wx, y: gy, t: 0 });
        this.bark = { who: sel[0].def.name, line: pick('formation', ['Moving up together.', 'Forming up. We go in as one.', 'Advancing in formation.']), t: 3, pri: 1 };
        return;
      }
    }
    const tt = this.terrain, ti = tt.idx(tt.cellOf(wx), tt.cellOf(gy)), wet = !line && (tt.type[ti] === T.WATER || tt.type[ti] === T.ROCK), first = sel.find((u) => !u.def.air);
    if (wet && first) { const p = findPath(tt, first.x, first.y, wx, gy, first.def.crush), e = pathStats.instead ?? p[p.length - 1]; if (e) [wx, gy] = e; } // water or rock clicked: the group forms up at the nearest point it can reach (its spots round the middle of a lake used to send some the long way round to the far shore)
    // A group sent somewhere forms up facing the way it went (see formation()); a short shuffle just
    // keeps everyone's place, squeezed if spread out. Either way the group moves at its slowest
    // member's pace, so they arrive together.
    const cx = sel.reduce((s, u) => s + u.x, 0) / sel.length, cy = sel.reduce((s, u) => s + u.y, 0) / sel.length;
    const far = dm.hypot(wx - cx, gy - cy), fx = line ? line.fx : (wx - cx) / far, fy = line ? line.fy : (gy - cy) / far;
    const spots = line ? this.formation(sel, wx, gy, fx, fy, line.width, true) : sel.length > 1 && far > 3 * CELL ? this.formation(sel, wx, gy, fx, fy) : null;
    const spread = Math.max(1, ...sel.map((u) => dm.hypot(u.x - cx, u.y - cy))), fit = Math.sqrt(sel.length) * 12 + 8;
    const squeeze = spread > fit ? fit / spread : 1;
    const queue = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); // Shift: add a waypoint
    const up = !queue && !line && far > 12 * CELL ? this.mountUp(sel) : null; // a long march: soldiers ride on the armour, as many as fit
    const paceOf = this.paces(sel); // each group at its own pace: a scattered army doesn't crawl at its slowest member's speed across the map
    const lead = this.bunchRoutes(sel, wx, gy);
    for (const u of sel) {
      const g: [number, number] = spots?.get(u) ?? [wx + (u.x - cx) * squeeze, gy + (u.y - cy) * squeeze];
      if (u.ride) { u.spot = queue ? null : g; continue; }
      u.pace = sel.length > 1 ? paceOf.get(u) ?? 0 : 0; u.face = spots ? dm.atan2(fy, fx) : null;
      if (queue && (u.goal || u.queue.length)) { u.queue.push(g); continue; }
      u.queue = []; u.goal = g; u.stuck = 0;
      const l = lead.get(u);
      u.path = u.def.air ? [g] : l ? this.followRoute(u, l.r[u.def.crush ? 1 : 0], l.cx, l.cy, g) : findPath(this.terrain, u.x, u.y, g[0], g[1], u.def.crush);
    }
    this.markers.push({ x: wx, y: gy, t: 0 });
    const walker = sel.find((u) => !u.def.air);
    if (walker && !queue) { // can they actually get there? if not, say so: they go as close as they can
      const probe = findPath(this.terrain, walker.x, walker.y, wx, gy, walker.def.crush), end = probe[probe.length - 1];
      const t = this.terrain, onIt = this.blds.some((b) => b.dying < 0 && t.cellOf(wx) >= b.cx && t.cellOf(wx) < b.cx + b.w && t.cellOf(gy) >= b.cy && t.cellOf(gy) < b.cy + b.h); // clicking a building is a different order
      if (!onIt && end && (wet || t.type[t.idx(t.cellOf(wx), t.cellOf(gy))] === T.WATER || t.type[t.idx(t.cellOf(wx), t.cellOf(gy))] === T.ROCK || (!pathStats.reached && dm.hypot(end[0] - wx, end[1] - gy) > 4 * CELL))) { this.bark = { who: walker.def.name, line: "We can't get all the way there. Going as close as we can.", t: 3, pri: 1 }; return; }
    }
    if (up) this.bark = { who: sel[0].def.name, line: up.walking ? `Mount up! ${up.riders.length} riding, ${up.walking} on foot.` : 'Mount up! Everyone riding.', t: 3, pri: 1 }; else this.say(sel[0], 'move');
    if (spots && !line && sel.length >= 8 && this.hints && this.setting('tip-line', '') !== 'seen') { // shown once, when it would help
      this.store('tip-line', 'seen');
      this.bark = { who: 'Tip', line: 'Right-click and drag to draw a battle line.', t: 5 };
    }
  }
  // Right-drag with units selected draws a battle line: they spread along it, facing away from
  // where they stand now. Null until the drag is long enough to count.
  dragLine() {
    const M = this.mouse, sel = this.selected().filter((u) => u.team === 0);
    if (!M.rdown || !sel.length || dm.hypot(M.x + this.vx - M.rsx, M.y + this.vy - M.rsy) < 12) return null;
    const [ax, ay] = this.groundAt(M.rsx, M.rsy), [bx, by] = this.groundAt(M.x + this.vx, M.y + this.vy);
    const width = dm.hypot(bx - ax, by - ay) || 1, mx = (ax + bx) / 2, my = (ay + by) / 2;
    const cx = sel.reduce((s, u) => s + u.x, 0) / sel.length, cy = sel.reduce((s, u) => s + u.y, 0) / sel.length;
    let fx = -(by - ay) / width, fy = (bx - ax) / width;
    if ((cx - mx) * fx + (cy - my) * fy > 0) { fx = -fx; fy = -fy; }
    const line = { mx, my, fx, fy, width };
    return { line, spots: this.formation(sel, mx, my, fx, fy, width, true) };
  }
  // Where each unit stands at the end of a group move: armour in front, infantry behind it, guns,
  // flak, aircraft and helpers at the back, in neat rows across the way (fx, fy) the group is going.
  // The clicked spot is the middle of the block; a drawn line is the front edge, with each row
  // spread along it.
  formation(sel: Unit[], tx: number, ty: number, fx: number, fy: number, width = Math.max(48, Math.sqrt(sel.length) * 34), onLine = false) {
    const ranks: Unit[][] = [[], [], []];
    for (const u of sel) ranks[u.def.air || u.type === 'artillery' || u.type === 'quad' || !u.def.weapon ? 2 : u.def.vehicle ? 0 : 1].push(u);
    const rows: { us: Unit[]; gap: number }[] = [];
    for (const r of ranks) {
      if (!r.length) continue;
      const gap = Math.max(...r.map((u) => u.def.radius)) * 2 + 10, per = Math.max(1, Math.floor(width / gap));
      r.sort((a, b) => (b.x - a.x) * fx + (b.y - a.y) * fy); // whoever is already ahead takes the front row
      for (let i = 0; i < r.length; i += per) rows.push({ us: r.slice(i, i + per), gap });
    }
    const spots = new Map<Unit, [number, number]>();
    let ahead = onLine ? 0 : rows.reduce((s, r) => s + r.gap, 0) / 2;
    for (const { us, gap } of rows) {
      const d = ahead - gap / 2;
      us.sort((a, b) => (a.y - b.y) * fx - (a.x - b.x) * fy); // left to right as they stand, so nobody crosses
      const step = onLine ? Math.max(gap, width / us.length) : gap;
      us.forEach((u, i) => {
        const side = (i - (us.length - 1) / 2) * step, ox = fx * d - fy * side, oy = fy * d + fx * side;
        // a slot across water or up a cliff from the spot clicked would send this one the long way round: pull it in until the way is open
        let k = 1; if (!u.def.air) while (k > 0 && !clearLine(this.terrain, tx, ty, tx + ox * k, ty + oy * k, u.def.crush)) k -= 0.25;
        spots.set(u, [tx + ox * k, ty + oy * k]);
      });
      ahead -= gap;
    }
    return spots;
  }
  // The groups a set of units actually stands in: each unit within `link` of another in its group (a division spread over
  // two fronts is two groups). Orders move each group at its own pace, so one far off doesn't slow the rest to a crawl.
  // (Each unit's neighbours join in list order, as checking every other unit in turn would take them; found through the squares
  // round it, not by checking every pair: a computer's army of thousands took a tenth of a second.)
  clusters(us: Unit[], link = 10 * CELL): Unit[][] {
    us = [...new Set(us)];
    const filed = new Filed(us, link), left = new Uint8Array(us.length).fill(1), out: Unit[][] = [];
    for (let i = 0; i < us.length; i++) {
      if (!left[i]) continue;
      left[i] = 0; const g = [us[i]];
      for (let k = 0; k < g.length; k++) for (const j of filed.near(g[k].x, g[k].y, (j) => left[j] === 1 && dm.hypot(us[j].x - g[k].x, us[j].y - g[k].y) < link)) { left[j] = 0; g.push(us[j]); }
      out.push(g);
    }
    return out.sort((a, b) => b.length - a.length);
  }
  // each unit's pace on a group move: its own group's slowest (vehicles carrying riders at theirs, the rest at theirs)
  // each kind at its own pace: soldiers march together, vehicles (with their riders) drive together, aircraft fly together, the
  // Colossus walks alone (one slow soldier used to hold a whole army, gunships and all, to a walk)
  paces(us: Unit[]) {
    const pace = new Map<Unit, number>(), kind = (u: Unit) => (u.def.air ? 'air' : u.type === 'colossus' ? 'colossus' : u.def.vehicle ? 'vehicle' : 'foot');
    for (const c of this.clusters(us.filter((u) => !u.ride))) {
      const slowest = new Map<string, number>();
      for (const u of c) slowest.set(kind(u), Math.min(slowest.get(kind(u)) ?? 1e9, this.speedOf(u)));
      for (const u of c) pace.set(u, slowest.get(kind(u))!);
    }
    return pace;
  }
  // How a unit gets somewhere: aircraft fly straight, everyone else plans a route on the ground.
  route(u: Unit, x: number, y: number): [number, number][] { return u.def.air ? [[x, y]] : findPath(this.terrain, u.x, u.y, x, y, u.def.crush); }
  // A new route on the move, to g: from far off, read off the shared map toward g's area (see sharedPath in path.ts: in a
  // crush thousands are jostled off their routes at once, and each searching the whole way again filled every step);
  // close by, or if the map can't get there, searched as before. Null: the map hasn't reached this unit yet (next step).
  replan(u: Unit, g: [number, number], maxNodes?: number): [number, number][] | null {
    const t = this.terrain;
    if (Math.max(Math.abs(t.cellOf(g[0]) - t.cellOf(u.x)), Math.abs(t.cellOf(g[1]) - t.cellOf(u.y))) > SHARED_FAR) {
      const p = sharedPath(t, u.x, u.y, g[0], g[1], u.def.crush, Math.max(0, PATH_WORK - pathStats.work));
      if (p === 'wait') return null;
      if (p) return p;
    }
    return findPath(t, u.x, u.y, g[0], g[1], u.def.crush, maxNodes);
  }
  // Knocked off its route (jostled in a crowd, nudged against a wall): a short search back onto the route it has, to one of
  // its next few points, keeping the rest (a crowd planning the whole way to a far goal again, every one of them, every time
  // it was jostled, was most of a big battle's route planning). Null if none can be reached close by: plan afresh.
  rejoin(u: Unit): [number, number][] | null {
    const p = u.path, t = this.terrain;
    for (let k = 0; k < Math.min(p.length, 3); k++) {
      if (dm.hypot(p[k][0] - u.x, p[k][1] - u.y) > 12 * CELL) break;
      const way = findPath(t, u.x, u.y, p[k][0], p[k][1], u.def.crush, 400);
      if (pathStats.reached && !pathStats.instead && way.length) return smooth(t, u.x, u.y, way.concat(p.slice(k + 1)), u.def.crush); // (straightened: the way back and the rest of the route can double back on each other)
    }
    return null;
  }
  // A big group shares routes: one for the whole group if it's tight, else one per bunch (10-square
  // patches), so a scattered army neither plans hundreds of routes at once nor routes everyone from
  // one middle point (which can lie in water or behind a cliff).
  bunchRoutes(us: Unit[], x: number, y: number) {
    const lead = new Map<Unit, { r: [number, number][][]; cx: number; cy: number }>();
    if (us.length <= 8) return lead;
    const cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length, spread = Math.max(...us.map((u) => dm.hypot(u.x - cx, u.y - cy)));
    const bunches = new Map<number, Unit[]>();
    for (const u of us) { if (u.def.air) continue; const k = spread < 10 * CELL ? 0 : Math.floor(u.y / (10 * CELL)) * 1000 + Math.floor(u.x / (10 * CELL)); const b = bunches.get(k); if (b) b.push(u); else bunches.set(k, [u]); }
    for (const b of bunches.values()) if (b.length >= 3) { const bx = b.reduce((s, u) => s + u.x, 0) / b.length, by = b.reduce((s, u) => s + u.y, 0) / b.length, r = this.sharedRoutes(bx, by, x, y, b); for (const u of b) lead.set(u, { r, cx: bx, cy: by }); }
    return lead;
  }
  // One route for the whole group: one for vehicles that can crush trees and one for those that can't, each only if the
  // group has any (both, every time, was half the planning when a computer sent a wave of soldiers)
  sharedRoutes(cx: number, cy: number, tx: number, ty: number, us: Unit[]): [[number, number][], [number, number][]] {
    return [us.some((u) => !u.def.crush) ? this.groupRoute(cx, cy, tx, ty, false) : [], us.some((u) => u.def.crush) ? this.groupRoute(cx, cy, tx, ty, true) : []];
  }
  // a group's route, searched (the shared distance maps flood most of the map for one route: a fifth of a second for a
  // computer's wave of a few groups)
  groupRoute(cx: number, cy: number, tx: number, ty: number, crush: boolean) { return findPath(this.terrain, cx, cy, tx, ty, crush); }
  // Each unit follows the group's route shifted by its place in the group, ending at its own spot; if it bumps into
  // something it plans its own way round. A point is shifted only where it can drive from the point before to the
  // shifted one and across from the route to it (shifting onto any open square used to put a unit on the cliff top beside a
  // ramp, with no way down to the next point). Where it can't drive straight to the group's first point, a short search takes
  // it there; only if none does (it stands across a cliff or a river from the group's middle) does it plan its own route.
  followRoute(u: Unit, route: [number, number][], cx: number, cy: number, g: [number, number]): [number, number][] {
    if (dm.hypot(u.x - cx, u.y - cy) > 6 * CELL) return this.route(u, g[0], g[1]); // (far from the group's middle the group's way can be a poor one for it: a Colossus at the edge of a wide group went half as far again)
    const t = this.terrain, cr = u.def.crush, ox = (u.x - cx) * 0.5, oy = (u.y - cy) * 0.5, out: [number, number][] = [];
    let ax = u.x, ay = u.y, last: [number, number] | null = null; // (where it drives from; the route's own point before, if the one before was shifted)
    // it joins the route at the point furthest along that it can drive straight to, close by (from the group's far side its
    // first point lay behind it: back to the middle, then on, through everyone else; and a group astride a cliff, its middle
    // on the cliff top, sent those on the road below the long way to where the route came down, and back)
    let i0 = 0;
    for (let k = route.length - 2; k > 0; k--) { const [x, y] = route[k]; if (dm.hypot(x - ax, y - ay) < 16 * CELL && (clearLine(t, ax, ay, x + ox, y + oy, cr) || clearLine(t, ax, ay, x, y, cr))) { i0 = k; break; } }
    for (let i = Math.max(0, i0); i < route.length - 1; i++) {
      const [x, y] = route[i], sx = x + ox, sy = y + oy;
      if (clearLine(t, ax, ay, sx, sy, cr) && clearLine(t, x, y, sx, sy, cr)) { out.push([sx, sy]); ax = sx; ay = sy; last = [x, y]; continue; }
      if (last && !clearLine(t, ax, ay, x, y, cr)) out.push(last); // back onto the route first
      else if (!last && i === Math.max(0, i0) && !clearLine(t, ax, ay, x, y, cr)) { const way = findPath(t, ax, ay, x, y, cr, 400); if (!pathStats.reached || pathStats.instead) return this.route(u, g[0], g[1]); out.push(...way.slice(0, -1)); } // (a short way onto the route; its own whole route only if there's none)
      out.push([x, y]); ax = x; ay = y; last = null;
    }
    out.push(g);
    return smooth(t, u.x, u.y, out, cr); // (straightened: the shifted points and the route's own can zigzag, and a Colossus turning on each lost a quarter of a minute)
  }
  army() { return this.units.filter((u) => u.team === 0 && u.def.weapon && !u.enter && !u.mother && u.type !== 'builder'); } // your fighting units
  idle(u: Unit) { return !u.goal && !u.path.length && !u.target; }
  order(id: string) {
    if (id === 'placeNo') { this.placing = null; this.aimAt = null; return; }
    if (id === 'deselect') { this.select([], false); this.selBld = null; return; }
    if (id.startsWith('pick:')) { const b = this.blds[+id.slice(5)]; if (b && b.team === 0) { this.select([], false); this.selBld = b; this.bark = { who: b.name, line: (b.timer ?? 0) >= CHARGE[b.type] ? 'Ready. Right-click where it should land.' : 'Still charging.', t: 3, pri: 1 }; } return; }
    if (id.startsWith('radio:')) { this.answer(+id.slice(6)); return; }
    if (id.startsWith('stance:') && this.general) { const st = id.slice(7) as 'hold' | 'own' | 'attack'; this.general.setStance(st); this.bark = { who: 'General', line: STANCE[st].said, t: 3, pri: 1 }; return; }
    if (id === 'genPlan' && this.general) { this.general.nextPlan(); this.bark = { who: 'General', line: `Understood: we'll go for ${this.general.planName}.`, t: 3, pri: 1 }; return; }
    if (id !== 'pause') this.general?.release(this.selected()); // (AUTOPILOT: units you give an order are yours until they're done)
    if (id === 'reinforce') { this.callIn(0, 'reinforce'); return; }
    if (id === 'barrage' || id === 'orbital') { if (this.points[0] >= CALLS[id].cost) { this.aiming = this.aiming === id ? null : id; this.bark = { who: 'Command', line: `Click where the ${id === 'barrage' ? 'barrage' : 'orbital strike'} should land.`, t: 3 }; } return; }
    if (id === 'home') { const [bx, by] = this.terrain.bases[0]; this.centre(bx * CELL, by * CELL); return; }
    if (id === 'alert') { if (this.alertAt) this.centre(...this.alertAt); return; } // jump to the latest alert
    if (id === 'amove') { if (this.selected().length) { this.aiming = 'attack'; this.bark = { who: 'Command', line: 'Click where to go. They fight anything on the way.', t: 3 }; } return; }
    if (id === 'cancel' && this.selBld && this.selBld.rise < 1 && !this.selBld.camp) { this.cancelSite(this.selBld); return; }
    if (id === 'pack' && this.selBld) { if (this.packCamp(this.selBld)) { this.bark = { who: 'Council Camp', line: 'Striking the lodges.', t: 2.5, pri: 1 }; audio.click(); } return; }
    if (id === 'empty' && this.selBld && this.selBld.team === 0 && CAPTURE[this.selBld.type]?.garrison) { this.emptyGarrison(this.selBld); return; }
    { const m = /^div(\d)$/.exec(id); if (m) { this.pickDivision(+m[1]); return; } }
    { const m = /^atk(\d)$/.exec(id); if (m) { const d = this.divisions[+m[1]]; if (d) { d.attack = !d.attack; this.bark = { who: 'Command', line: d.attack ? `${this.divName(+m[1])} is attacking: it will find the enemy and keep pushing.` : `${this.divName(+m[1])} stands down.`, t: 3 }; if (d.attack) this.pushOn(d); } return; } }
    { const m = /^co(\d)_(\d+)$/.exec(id); if (m) { const c = this.divisions[+m[1]]?.companies[+m[2]]; if (c) this.pickGroup(c); return; } }
    if (id === 'army' || id === 'idleArmy') { // everything that fights (or only the ones standing about)
      const army = this.army().filter((u) => id === 'army' || this.idle(u));
      this.select(army, false); audio.click();
      this.bark = { who: 'Command', line: army.length ? `${army.length} ${id === 'army' ? 'units' : 'idle units'} selected.` : 'Nobody to select.', t: 2 };
      return;
    }
    if (id === 'idleBuilder') { // cycle through builders with nothing to do
      const idle = this.builders(0).filter((u) => !u.buildSite && !u.goal && !u.path.length);
      if (!idle.length) { this.bark = { who: 'Command', line: 'Every builder is busy.', t: 2 }; return; }
      const u = idle[this.idleCycle++ % idle.length];
      this.select([u], false); this.centre(u.x, u.y); audio.click();
      return;
    }
    if (id === 'repeat' && this.selBld && this.prod.queues[this.selBld.type] && this.selBld.type !== 'fieldCommand' && this.selBld.type !== 'scrapyard') { const k = this.selBld.type, on = (this.prod.repeat[k] = !this.prod.repeat[k]); this.bark = { who: 'Command', line: on ? `${this.selBld.name}: every unit it finishes goes back on its queue.` : `${this.selBld.name}: stops when its queue runs out.`, t: 3 }; return; }
    if (id.startsWith('spend:')) { const sp = id.slice(6) as Spend; this.setSpend(sp); this.bark = { who: 'Command', line: SPEND[sp].said, t: 3 }; return; }
    if (id === 'sell' && this.selBld) { // press twice to sell, so a slip of the finger can't
      const b = this.selBld, d = DEF[b.type];
      if (!d || b.rise < 1 || b.dying >= 0) return;
      if (this.sellArm !== b || this.time - this.sellT > 2.5) { this.sellArm = b; this.sellT = this.time; this.bark = { who: b.name, line: `Sell for $${Math.round(this.priceOf(d, b.team) * 0.5 * b.hp / b.max)}? Click SELL again to confirm.`, t: 2.5 }; return; }
      const refund = Math.round(this.priceOf(d, b.team) * 0.5 * b.hp / b.max); // (half what it cost this side: a Plains Nations lodge is cheaper)
      this.prods[0].credits += refund;
      this.dropBld(b);
      this.clearSpot(b); // (its squares free again, and a derrick's oil)
      this.terrain.changed(b.cx, b.cy, b.cx + b.w - 1, b.cy + b.h - 1);
      this.selBld = null; this.sellArm = null;
      audio.fx('sell', (b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL); this.bark = { who: 'Command', line: `${b.name} sold for $${refund}.`, t: 2.5 }; audio.click();
      return;
    }
    const sel = this.selected();
    if (!sel.length) return;
    audio.click();
    if (id === 'pitch') { const ok = sel.filter((u) => u.team === 0 && this.pitchCamp(u)).length; if (!ok) this.bark = { who: 'Council Camp', line: 'No room for the lodges here. Find open ground.', t: 3, pri: 1 }; return; }
    if (id === 'fallBack') { const n = this.fallBack(sel.filter((u) => u.team === 0)); this.bark = { who: sel[0].def.name, line: n ? pick('fallBack', ['Falling back!', 'Pulling out!', 'Back to base, go!']) : 'Nowhere to fall back to.', t: 2.5, pri: 1 }; return; }
    if (id === 'guard') { if (sel.some((u) => u.team === 0 && u.def.weapon && u.type !== 'builder' && u.type !== 'harvester')) { this.aiming = 'guard'; this.bark = { who: 'Command', line: 'Click a spot or one of your buildings to guard it, or drag a line to patrol.', t: 4 }; } return; }
    this.unpatrol(sel);
    if (id === 'scout') { const sc = sel.filter((u) => u.team === 0 && u.type === 'scout'); for (const u of sc) { u.scouting = true; u.fallBack = false; u.goal = null; u.path = []; u.queue = []; u.target = null; } if (sc.length) { this.bark = { who: 'Scout', line: pick('scout', ['Heading out. I\'ll find them.', 'Going looking.', 'Eyes out. Back when I\'m hurt.']), t: 2.5, pri: 1 }; } return; }
    for (const u of sel) {
      u.face = null; u.fallBack = false; u.scouting = false;
      if (id === 'stop' || id === 'scatter') { u.target = null; u.forced = false; u.strike = null; u.mopUp = null; u.amove = false; u.enter = null; } // (an attack order ends too: it kept its target and drove on after it)
      if (id === 'stop') { u.path = []; u.goal = null; u.queue = []; u.pace = 0; }
      if (id === 'scatter') {
        const a = Math.random() * Math.PI * 2, d = 20 + Math.random() * 30;
        u.goal = [u.x + dm.cos(a) * d, u.y + dm.sin(a) * d];
        u.path = this.route(u, u.goal[0], u.goal[1]);
      }
    }
  }
  // Fall back: the units stop fighting and run for the nearest Field Command or repair yard of theirs, a
  // fifth faster than usual and a quarter harder to hit, to heal on home ground. Each goes at its own
  // speed (no waiting for the slowest). Anyone falling back stops when it gets there or takes a new order.
  // SCOUT: the scout goes out on its own, again and again, to ground you haven't seen (or not lately),
  // leaning toward the enemy's side, keeping out of fights; badly hurt, it runs home. Any order ends it.
  updateScouts() {
    const t = this.terrain, n = Math.round(Math.sqrt(this.vis.length));
    const foes = this.sides.filter((s) => this.hostile(0, s)).map((s) => t.bases[this.baseOf(s)]);
    for (const u of this.units) {
      if (!u.scouting) continue;
      if (u.team !== 0 || !this.alive(u)) { u.scouting = false; continue; }
      if (u.hp < u.def.hp * 0.4) { u.scouting = false; if (this.fallBack([u])) this.bark = { who: 'Scout', line: 'Taking fire, coming home!', t: 2.5 }; continue; }
      if (u.goal || u.path.length) continue;
      const cx = u.x / CELL, cy = u.y / CELL; let best: [number, number] | null = null, bs = -1e9;
      for (let k = 0; k < 60; k++) {
        const x = (Math.random() * n) | 0, y = (Math.random() * n) | 0, v = this.vis[y * n + x], d = dm.hypot(x - cx, y - cy);
        if (v === 2 || d < 12 || !reachable(t, u.x, u.y, (x + 0.5) * CELL, (y + 0.5) * CELL, false)) continue; // (only ground it can get to: a cliff top it can't climb stays unseen, and it used to drive to the foot of it and stand there for good)
        const foe = Math.min(...foes.map(([fx, fy]) => dm.hypot(x - fx, y - fy)), 1e9);
        const sc = (v === 0 ? 40 : 15) - d * 0.35 - foe * 0.12 - this.danger0(x, y) * 30;
        if (sc > bs) { bs = sc; best = [x, y]; }
      }
      if (best) this.orderUnits([u], (best[0] + 0.5) * CELL, (best[1] + 0.5) * CELL, false);
    }
  }
  // how many enemy guns you know of near a square (a scout steers clear of them)
  danger0(x: number, y: number) { let k = 0; this.near((x + 0.5) * CELL, (y + 0.5) * CELL, 8 * CELL, (o) => { if (this.hostile(0, o.team) && o.def.weapon && this.spot(o)) k++; }); for (const b of this.blds) if (this.hostile(0, b.team) && DEFENCE[b.type] && b.dying < 0 && (b.seen || this.sees((b.cx + 1) * CELL, (b.cy + 1) * CELL)) && dm.hypot(b.cx - x, b.cy - y) < 9) k += 2; return k; }
  // GUARD: the units split into squads of about eight, each holding its own spot spread over what they guard (a spot,
  // one of your buildings: a ring round it), so a big guard covers the ground instead of packing into one jam. Trouble
  // inside the ring (an enemy they can see, anything of yours being hit) draws the nearest squads, enough to outweigh it
  // about two to one; the rest hold. Several threats get one answer each. When it's quiet, or they've chased too far,
  // each squad goes back to its own spot. Dragged, it's a patrol: the squads spread along the line and each walks its
  // own stretch back and forth. Select one to see what it guards. Any new order ends it for that unit.
  patrols: { units: Unit[]; at: [number, number]; bld: Bld | null; line: [number, number][] | null; r: number; squads: { units: Unit[]; spot: [number, number]; back: [number, number]; on: [number, number] | null; out: boolean }[] }[] = [];
  guardWith(at: [number, number], bld: Bld | null, line: [number, number][] | null) {
    const us = this.selected().filter((u) => u.team === 0 && this.alive(u) && u.def.weapon && u.type !== 'builder' && u.type !== 'harvester'); // aircraft too: they hold over the post
    if (!us.length) return;
    this.unpatrol(us);
    for (const u of us) { u.fallBack = false; u.scouting = false; }
    const t = this.terrain, n = Math.ceil(us.length / 8), centre: [number, number] = bld ? [(bld.cx + bld.w / 2) * CELL, (bld.cy + bld.h / 2) * CELL] : at;
    const r = (bld ? Math.max(bld.w, bld.h) / 2 + 7 : line ? 6 : 9) * CELL + Math.sqrt(n) * CELL; // a bigger guard covers a little more
    const open = (x: number, y: number): [number, number] => { const cx = t.cellOf(x), cy = t.cellOf(y); for (let k = 0; k < 6; k++) for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) if (t.inside(cx + dx, cy + dy) && t.open(cx + dx, cy + dy, false)) return [(cx + dx + 0.5) * CELL, (cy + dy + 0.5) * CELL]; return [x, y]; };
    // the squads' spots: along a patrol line; round a building (outside its walls); or spread over the spot, like seeds in a sunflower
    const spots: [number, number][] = [], backs: [number, number][] = [];
    for (let k = 0; k < n; k++) {
      if (line) { const f = n > 1 ? k / (n - 1) : 0.5, [[ax, ay], [bx, by]] = line; spots.push(open(ax + (bx - ax) * f * 0.5, ay + (by - ay) * f * 0.5)); backs.push(open(ax + (bx - ax) * (0.5 + f * 0.5), ay + (by - ay) * (0.5 + f * 0.5))); continue; }
      const a = k * 2.39996, inner = bld ? (Math.max(bld.w, bld.h) / 2 + 2) * CELL : 0, d = inner + Math.sqrt((k + 0.5) / n) * Math.max(CELL * 2, r * 0.55 - inner);
      spots.push(open(centre[0] + dm.cos(a) * d, centre[1] + dm.sin(a) * d));
    }
    // each unit to the nearest spot with room (eight to a squad)
    const groups: Unit[][] = spots.map(() => []);
    for (const u of [...us].sort((p, q) => dm.hypot(p.x - centre[0], p.y - centre[1]) - dm.hypot(q.x - centre[0], q.y - centre[1]))) {
      let bi = -1, bd = Infinity; spots.forEach(([x, y], i) => { const d = dm.hypot(u.x - x, u.y - y); if (groups[i].length < 8 && d < bd) { bd = d; bi = i; } });
      groups[bi].push(u);
    }
    const squads = groups.map((g, i) => ({ units: g, spot: spots[i], back: backs[i] ?? spots[i], on: null, out: false })).filter((q) => q.units.length);
    this.patrols.push({ units: us, at: centre, bld, line, r, squads });
    for (const q of squads) this.orderUnits(q.units, q.spot[0], q.spot[1], true);
    this.bark = { who: us[0].def.name, line: line ? 'Walking the line.' : bld ? `Guarding the ${bld.name}.` : 'Holding here. Nothing gets past.', t: 2.5, pri: 1 };
  }
  // how far a point is from what a guard covers: its post, or its patrol line
  guardGap(p: (typeof this.patrols)[number], x: number, y: number) {
    if (!p.line) return dm.hypot(x - p.at[0], y - p.at[1]);
    const [[ax, ay], [bx, by]] = p.line, dx = bx - ax, dy = by - ay, k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return dm.hypot(x - ax - dx * k, y - ay - dy * k);
  }
  unpatrol(us: Unit[]) {
    if (!this.patrols.length) return;
    const gone = new Set(us);
    for (const p of this.patrols) { p.units = p.units.filter((u) => !gone.has(u)); for (const q of p.squads) q.units = q.units.filter((u) => !gone.has(u)); p.squads = p.squads.filter((q) => q.units.length); }
    this.patrols = this.patrols.filter((p) => p.units.length);
  }
  updatePatrols() {
    for (const p of this.patrols) { const ok = (u: Unit) => this.alive(u) && !u.fallBack && !u.scouting; p.units = p.units.filter(ok); for (const q of p.squads) q.units = q.units.filter(ok); p.squads = p.squads.filter((q) => q.units.length); }
    this.patrols = this.patrols.filter((p) => p.units.length);
    const mid = (us: Unit[]): [number, number] => [us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.y, 0) / us.length];
    const idle = (us: Unit[]) => us.filter((u) => !u.goal && !u.path.length && !u.target).length >= Math.ceil(us.length * 0.7);
    for (const p of this.patrols) {
      if (p.bld && (!this.alive(p.bld) || p.bld.team !== 0)) p.bld = null; // the building fell: they hold its ground
      // the threats inside the ring: what's hit, and enemies they can see (a few at most, each a few squares from the next)
      const threats: { x: number; y: number; worth: number }[] = [];
      const add = (x: number, y: number, worth: number) => { const th = threats.find((h) => dm.hypot(h.x - x, h.y - y) < 7 * CELL); if (th) th.worth += worth; else if (threats.length < 4) threats.push({ x, y, worth }); };
      for (const q of this.pings) if (q.t < 2 && this.guardGap(p, q.x, q.y) < p.r) { const [fx, fy] = q.from && this.guardGap(p, q.from[0], q.from[1]) < p.r + 12 * CELL ? q.from : [q.x, q.y]; add(fx, fy, 200); } // (to the shooter: field guns shell from outside the ring)
      const [mx, my] = p.line ? [(p.line[0][0] + p.line[1][0]) / 2, (p.line[0][1] + p.line[1][1]) / 2] : p.at, reach = p.r + (p.line ? dm.hypot(p.line[1][0] - p.line[0][0], p.line[1][1] - p.line[0][1]) / 2 : 0);
      this.near(mx, my, reach, (o) => { if (this.hostile(0, o.team) && this.spot(o) && this.guardGap(p, o.x, o.y) < p.r) add(o.x, o.y, this.costOf(o.type)); });
      // squads out answering: carry on while their fight is on and near home; else back to their spot
      for (const q of p.squads) {
        if (!q.on) continue;
        const [cx, cy] = mid(q.units), th = threats.find((h) => dm.hypot(h.x - q.on![0], h.y - q.on![1]) < 9 * CELL);
        if (th && this.guardGap(p, cx, cy) < p.r * 2 + 12 * CELL) { if (idle(q.units)) { q.on = [th.x, th.y]; this.orderUnits(q.units, th.x, th.y, true); } continue; }
        q.on = null; const [gx, gy] = q.out ? q.back : q.spot; this.orderUnits(q.units, gx, gy, true);
      }
      // each threat: the nearest free squads, until what's answering it outweighs it about two to one
      for (const th of threats) { // (topped up as more of it comes into view)
        const worth = (q: (typeof p.squads)[number]) => q.units.reduce((s, u) => s + this.costOf(u.type), 0);
        let sent = p.squads.filter((q) => q.on && dm.hypot(q.on[0] - th.x, q.on[1] - th.y) < 9 * CELL).reduce((s, q) => s + worth(q), 0);
        for (const q of p.squads.filter((q) => !q.on).sort((a, b) => { const [ax, ay] = mid(a.units), [bx, by] = mid(b.units); return dm.hypot(ax - th.x, ay - th.y) - dm.hypot(bx - th.x, by - th.y); })) {
          if (sent >= th.worth * 2) break;
          q.on = [th.x, th.y]; this.orderUnits(q.units, th.x, th.y, true); sent += worth(q);
        }
      }
      // the rest hold their spots (a patrol's squads walk their stretch, end to end)
      if (p.bld) { const nx = (p.bld.cx + p.bld.w / 2) * CELL, ny = (p.bld.cy + p.bld.h / 2) * CELL; p.at = [nx, ny]; }
      for (const q of p.squads) {
        if (q.on || !idle(q.units)) continue;
        if (p.line) { q.out = !q.out; const [gx, gy] = q.out ? q.back : q.spot; this.orderUnits(q.units, gx, gy, true); continue; }
        const [cx, cy] = mid(q.units); if (dm.hypot(cx - q.spot[0], cy - q.spot[1]) > 4 * CELL) this.orderUnits(q.units, q.spot[0], q.spot[1], true); // drifted off its spot
      }
    }
  }
  // what a selected guard covers (a dotted ring, or its patrol line inside a ring at each end; red while some of it is
  // out answering trouble), and while aiming a guard, the ring or line it would make
  drawPatrols(vx: number, vy: number) {
    const ctx = this.ctx, t = this.terrain, M = this.mouse;
    const at = (x: number, y: number) => { const [sx, sy] = toScreen(x, y); return [sx - vx, sy - t.lift(x, y) - vy]; };
    const dot = (x: number, y: number, c: string) => { const [px, py] = at(x, y); ctx.fillStyle = C.ink; ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, 4, 4); ctx.fillStyle = c; ctx.fillRect(Math.round(px), Math.round(py), 2, 2); };
    const ring = (x: number, y: number, r: number, c: string) => { const n = Math.max(24, Math.round(r / 6)); for (let k = 0; k < n; k++) { const a = (k / n) * TAU + this.time * 0.3; dot(x + dm.cos(a) * r, y + dm.sin(a) * r, c); } };
    const line = (a: [number, number], b: [number, number], c: string) => { const n = dm.hypot(b[0] - a[0], b[1] - a[1]); for (let d = (this.time * 20) % 10; d < n; d += 10) dot(a[0] + ((b[0] - a[0]) * d) / n, a[1] + ((b[1] - a[1]) * d) / n, c); };
    for (const p of this.patrols) {
      if (!p.units.some((u) => u.selected)) continue;
      const c = p.squads.some((q) => q.on) ? C.bad : '#9ad0ff';
      if (p.line) { line(p.line[0], p.line[1], c); for (const e of p.line) ring(e[0], e[1], p.r, c); } else ring(p.at[0], p.at[1], p.r, c);
    }
    if (this.aiming === 'guard' && this.inView(M.y)) { // what this click would guard
      const g = this.groundAt(M.x + vx, M.y + vy), b = this.hoverBld?.team === 0 ? this.hoverBld : null;
      if (this.guardFrom) { line(this.guardFrom, g, C.gold); ring(this.guardFrom[0], this.guardFrom[1], 6 * CELL, C.gold); ring(g[0], g[1], 6 * CELL, C.gold); }
      else if (b) ring((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL, (Math.max(b.w, b.h) / 2 + 7) * CELL, C.gold);
      else ring(g[0], g[1], 9 * CELL, C.gold);
    }
  }
  // Where the selected units are headed on an attack: a red line to what they're attacking with a crosshair on it, or an
  // amber line to the spot they're fighting their way to (so an order plainly points at what you clicked)
  drawOrders(vx: number, vy: number) {
    const ctx = this.ctx, t = this.terrain, sel = this.selected().filter((u) => u.team === 0 && u.def.weapon);
    if (!sel.length) return;
    const at = (x: number, y: number) => { const [sx, sy] = toScreen(x, y); return [Math.round(sx - vx), Math.round(sy - t.lift(x, y) - vy)]; };
    const groups = new Map<object | string, Unit[]>();
    for (const u of sel) { const aim = u.strike ?? (u.forced && u.target ? u.target : null); const key = aim ?? (u.amove && u.goal ? 'move' : null); if (key) (groups.get(key) ?? groups.set(key, []).get(key)!).push(u); }
    for (const [key, us] of groups) {
      const cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length;
      const red = key !== 'move', [tx, ty] = red ? this.posOf(key as Unit | Bld) : [us.reduce((s, u) => s + u.goal![0], 0) / us.length, us.reduce((s, u) => s + u.goal![1], 0) / us.length];
      const col = red ? C.bad : C.warn, n = dm.hypot(tx - cx, ty - cy);
      for (let d = (this.time * 30) % 12; d < n; d += 12) { const [px, py] = at(cx + ((tx - cx) * d) / n, cy + ((ty - cy) * d) / n); ctx.fillStyle = C.ink; ctx.fillRect(px - 1, py - 1, 3, 3); ctx.fillStyle = col; ctx.fillRect(px, py, 1, 1); }
      const [px, py] = at(tx, ty), r = 6 + (Math.floor(this.time * 4) % 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.fillStyle = C.ink; ctx.fillRect(px + dx * r - (dy ? 1 : 0), py + dy * r - (dx ? 1 : 0), dy ? 3 : 1, dx ? 3 : 1); ctx.fillStyle = col; for (let k = 3; k <= r; k++) ctx.fillRect(px + dx * k, py + dy * k, 1, 1); }
    }
  }
  fallBack(us: Unit[]) {
    us = us.filter((u) => this.alive(u) && u.def.weapon && !u.def.air && !u.enter);
    if (!us.length) return 0;
    const team = us[0].team, cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length;
    const home = this.blds.filter((b) => b.team === team && b.dying < 0 && b.rise >= 1 && (b.type === 'fieldCommand' || b.type === 'repairYard')).map((b) => this.posOf(b)).sort((a, b) => dm.hypot(a[0] - cx, a[1] - cy) - dm.hypot(b[0] - cx, b[1] - cy))[0];
    if (!home || dm.hypot(home[0] - cx, home[1] - cy) < 6 * CELL) return 0;
    this.orderUnits(us, home[0], home[1], false);
    for (const u of us) { u.fallBack = true; u.target = null; u.pace = 0; }
    return us.length;
  }
  high(x: number, y: number) { const t = this.terrain; return t.elev[t.idx(t.cellOf(x), t.cellOf(y))] === 2; } // up on a plateau
  centre(x: number, y: number) { const [sx, sy] = toScreen(x, y); this.centreScreen(sx, sy); }
  centreScreen(sx: number, sy: number) { this.goalX = sx - this.worldW() / 2; this.goalY = sy - this.FH / 2; }

  // ground point under a screen point (raised ground is drawn higher up the screen)
  // the ground point under a screen point (raised ground is drawn higher up the screen)
  groundAt(sx: number, sy: number): [number, number] {
    for (const e of [2, 1]) { const [gx, gy] = toGround(sx, sy + e * LIFT); if (this.terrain.elevAt(gx, gy) === e) return [gx, gy]; }
    return toGround(sx, sy);
  }
  // where a ground point is drawn on screen (map space; subtract the view to get frame pixels)
  scr(p: { x: number; y: number; def?: UnitDef; id?: number }): [number, number] { const [sx, sy] = toScreen(p.x, p.y); return [sx, sy - (p.def?.air ? ALT + dm.sin(this.time * 2 + (p.id ?? 0)) * 1.5 : this.terrain.lift(p.x, p.y))]; }
  onScreen(u: Unit) { const [x, y] = this.scr(u), sx = x - this.vx, sy = y - this.vy; return sx > 0 && sx < this.worldW() && sy > 0 && sy < this.FH; }
  unitAt(wx: number, wy: number, reach = 9, team?: number) { // reach: how far off it may be, in map pixels; team: only that side's
    let best: Unit | null = null, bd = reach;
    for (const u of this.units) {
      if (team !== undefined && u.team !== team) continue;
      const [sx, sy] = this.scr(u);
      const d = dm.hypot(sx - wx, sy - (u.def.vehicle ? 4 : 3) - wy) - u.def.radius * 0.6;
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }

  // Scroll the view. It may not be scrolled off into the blackness: at least about half of it stays
  // on ground you've seen. (Only scrolling is held back; a jump to an alert or a unit goes where it goes.)
  pan(dx: number, dy: number) {
    const ox = this.goalX, oy = this.goalY;
    this.goalX += dx; this.goalY += dy;
    if (this.seen.x1 < 0) return;
    const W = this.worldW(), H = this.worldH(), cs = [[this.seen.x0, this.seen.y0], [this.seen.x1 + 1, this.seen.y0], [this.seen.x0, this.seen.y1 + 1], [this.seen.x1 + 1, this.seen.y1 + 1]].map(([a, b]) => toScreen(a * CELL, b * CELL));
    const lx = Math.min(...cs.map((c) => c[0])) - W * 0.4, hx = Math.max(...cs.map((c) => c[0])) - W * 0.6, ly = Math.min(...cs.map((c) => c[1])) - H * 0.4, hy = Math.max(...cs.map((c) => c[1])) - H * 0.6;
    if (dx < 0) this.goalX = Math.max(this.goalX, Math.min(ox, lx)); else if (dx > 0) this.goalX = Math.min(this.goalX, Math.max(ox, hx)); // never further out than it was
    if (dy < 0) this.goalY = Math.max(this.goalY, Math.min(oy, ly)); else if (dy > 0) this.goalY = Math.min(this.goalY, Math.max(oy, hy));
  }

  // ------------------------------------------------------------------ simulation
  update(dt: number) {
    if (this.state !== 'play') this.time += dt;
    if (this.phone && this.look !== this.phoneLook()) this.resize(); // (a phone's interface: its size follows the screen it's on)
    audio.setView(this.vx, this.vy, this.FW, this.FH); audio.tick(dt, this.darkness(), this.state === 'play');
    if (this.state === 'title') { this.goalX += dt * 9; this.goalY += dt * 3; this.vx = this.goalX; this.vy = this.goalY; } // the battlefield drifts by behind the menu
    if (this.state !== 'play') return;
    const sp = 420 * dt, M = this.mouse;
    let mx = 0, my = 0;
    if (this.keys.has('ArrowLeft')) mx--; if (this.keys.has('ArrowRight')) mx++;
    if (this.keys.has('ArrowUp')) my--; if (this.keys.has('ArrowDown')) my++;
    if (M.in && !M.down) { if (M.x < 3) mx--; if (M.x > this.FW - 3) mx++; if (M.y < 3) my--; if (M.y > this.FH - 3) my++; }
    if (mx || my) this.pan(mx * sp, my * sp);
    this.touchHold();
    const f = this.fling;
    if (f) { this.pan(f[0] * dt, f[1] * dt); const k = dm.exp(-dt * 5); f[0] *= k; f[1] *= k; if (dm.hypot(f[0], f[1]) < 20) this.fling = null; }
    this.traceLine();
    this.goalX = Math.max(CAM.x0 - 8, Math.min(CAM.x0 + CAM.w - this.worldW() + 8, this.goalX)); // the camera keeps to the playable rectangle
    this.goalY = Math.max(CAM.y0 - 24, Math.min(CAM.y0 + CAM.h - this.FH + 8, this.goalY));
    this.vx += (this.goalX - this.vx) * (1 - dm.exp(-dt * 14));
    this.vy += (this.goalY - this.vy) * (1 - dm.exp(-dt * 14));
    if (this.split) { this.split.pump(dt); return; } // (the rules' own thread steps them, when asked: see split.ts)
    // The battle's rules run in fixed steps, 20 a second whatever the screen's rate (as the simulator plays them). The screen
    // draws between the last two finished steps (see render), so a step may be worked through over several frames: in the
    // browser (spread) each frame does a slice of it and draws, and a big war's step no longer holds up one frame for all of it.
    this.owed = Math.min(this.owed + dt, STEP * 2); this.since = Math.min(this.since + dt, STEP * 2); // (a slow frame catches up a step at most: past that the game slows instead)
    const t0 = performance.now();
    for (;;) {
      if (!this.ticking) { if (this.owed < STEP) break; this.owed -= STEP; this.ticking = this.tick(); this.tickMs = 0; }
      const s0 = performance.now();
      // a slice: enough of the step to finish it in the frames before the next is due (or all of it, if it's late or not spread)
      const slice = !this.spread || this.owed >= STEP ? Infinity : Math.max(3, (this.stepMs * dt) / STEP);
      let done = false;
      while (!(done = !!this.ticking.next().done) && performance.now() - t0 < slice);
      this.tickMs += performance.now() - s0;
      if (!done) break;
      this.ticking = null; this.stepMs = this.stepMs * 0.8 + this.tickMs * 0.2; // (how long a step takes lately: the next one's slices)
      this.since = Math.max(0, this.since - STEP); this.shownAt = this.time;
      for (const u of this.units) { u.px = u.qx === u.qx ? u.qx : u.x; u.py = u.qy === u.qy ? u.qy : u.y; u.qx = u.x; u.qy = u.y; } // (drawn sliding from the step before to this one)
    }
  }
  owed = 0; since = 0; // seconds of play the rules have yet to start a step for; seconds since the last step finished (how far the screen is between the last two)
  spread = false; // work through a step over several frames (the browser's loop turns it on; the simulator and tools step whole)
  ticking: Generator<void, void, unknown> | null = null; tickMs = 0; stepMs = 0; shownAt = 0; shotsAt = 0; // the step under way; how long this one and steps lately took (ms); the clock at the last step finished, and when shots in flight were last moved
  // One tick of the rules: a step (BLITZ runs several), and now and then a look at what you've seen of the enemy
  *tick() {
    if ((this.time % 2) < STEP) { // what you've seen of the enemy lately (a defence line's mix follows it)
      let air = 0, armour = 0;
      for (const u of this.units) if (this.hostile(0, u.team) && u.team !== MARAUDER && this.spot(u)) { if (u.def.air) air++; else if (u.type === 'tank' || u.type === 'colossus') armour++; }
      this.sighted.air = Math.max(this.sighted.air * 0.99, air); this.sighted.armour = Math.max(this.sighted.armour * 0.99, armour);
    }
    for (let k = 0; k < (this.R.pace ?? 1) && this.state === 'play'; k++) yield* this.stepParts(STEP);
  }

  // One step of the battle itself, all at once (the simulator and tools), or in parts (see update): the same work in the same order
  step(dt: number) { const g = this.stepParts(dt); while (!g.next().done); }
  *stepParts(dt: number) {
    this.time += dt;
    if ((this.landT -= dt) <= 0) { this.landT = 1; this.updateLand(); this.justInTime(); }
    if ((this.cloakT -= dt) <= 0) { this.cloakT = 0.25; this.updateCloak(); }
    if ((this.marauderT -= dt) <= 0) { this.marauderT = 0.5; this.updateMarauders(); }
    if ((this.divT -= dt) <= 0) { this.divT = 1; this.updateDivisions(); this.updateScouts(); this.updatePatrols(); }
    this.updateFire(dt);
    this.buildGrid(); this.pathBudget = 30; pathStats.work = 0;
    this.updateRadar(dt);
    let n = 0;
    for (const u of this.units) { this.move(u, dt); this.placed(u); if (++n % 64 === 0) yield; } // (a pause every so many: see update)
    yield;
    this.separate();
    yield;
    this.checkPlaces();
    this.updateTrees(dt);
    this.updateLife(dt);
    this.updateSites(dt);
    this.updateEconomy(dt);
    yield;
    yield* this.combatParts(dt); this.shotsAt = this.time;
    yield;
    this.updateDrones(dt);
    this.updateStrikes(dt);
    if (!this.lesson || this.lesson.step >= this.lessonSteps.length - 1) for (const ai of this.ais) if (!this.out.has(ai.me)) ai.update(dt); // (it waits while you learn)
    if (this.lesson) this.updateLesson();
    if ((this.fogT -= dt) <= 0) { this.fogT = 0.25; this.updateFog(); }
    this.stats.time += dt;
    if (this.stats.time >= this.sampleAt) { this.sampleAt = this.stats.time + 5; this.sampleStats(); }
    if (this.stats.time >= this.nextAuto) { this.nextAuto = this.stats.time + AUTOSAVE; void this.saveGame('auto'); }
    if ((this.endCheck -= dt) <= 0) { this.endCheck = 1; this.checkEnd(); }
    // steam from cooling towers, smoke from scrapyard chimneys (model block coordinates: x, z on the ground, then height)
    for (const b of this.blds) {
      for (const vent of b.rise >= 1 && b.dying < 0 ? VENTS[b.type] ?? [] : []) {
      if (fx() > dt * vent[3]) continue;
      const [gx, gy] = toScreen(b.cx * CELL + vent[0], b.cy * CELL + vent[1]), steam = b.type === 'generator';
      this.puffs.push({ x: gx + (fx() - 0.5) * (steam ? 8 : 3), y: gy - vent[2], vx: 2 + fx() * 2, vy: -5 - fx() * 3, t: 0, life: 2 + fx(), c: steam ? (fx() < 0.5 ? '#e8e6e0' : '#c8c6c0') : '#5a5650', s: steam ? 2 : 1 + (fx() < 0.5 ? 1 : 0) });
      }
    }
    this.agePuffs(dt);
    this.bark.t -= dt;
    if (dt > 0) for (const u of this.units) { // a vehicle's hull rocks on its springs as it pulls away and brakes: back as it sets off, forward as it stops (looks only)
      if (!u.def.vehicle || u.def.air) continue;
      if (u.lx !== u.lx) { u.lx = u.x; u.ly = u.y; }
      const v = ((u.x - u.lx) * dm.cos(u.heading) + (u.y - u.ly) * dm.sin(u.heading)) / dt, was = u.fwd; // (only speed along the way it faces: crowds jostle sideways)
      u.lx = u.x; u.ly = u.y; u.fwd += (v - u.fwd) * Math.min(1, dt * 15); // (smoothed: one jostled frame isn't a lurch)
      const w = 14 / Math.sqrt(u.def.radius / 10), dv = u.fwd - was; // the heavier, the slower it sways
      if (dv < -u.def.speed * 0.25 && u.lurchV >= 0 && Math.abs(u.lurch) < 0.3 && u.def.radius >= 10) { const [sx, sy] = this.scr(u); for (let k = 0; k < 3; k++) this.puffs.push({ x: sx + dm.cos(u.heading + YAW) * u.def.radius + (fx() - 0.5) * 6, y: sy, vx: (fx() - 0.5) * 8, vy: -3 - fx() * 3, t: 0, life: 0.7, c: '#9a8664', s: 1 }); } // a hard stop throws up dust under the nose
      u.lurchV += -dv * 2 + (-u.lurch * w * w - u.lurchV * w * 0.7) * dt; // a kick from the change in speed, then a damped spring
      u.lurch += u.lurchV * dt;
    }
    for (const u of this.units) if (u.type === 'colossus' && u.moving && !this.swarm(u.team) && Math.floor(u.bob / 6) !== u.stepN) { // (the Hive crawls on tracks) // the Colossus's footfalls thud: the ground shakes and dust rings out
      u.stepN = Math.floor(u.bob / 6);
      const [sx, sy] = this.scr(u); this.quake(0.35, sx, sy); audio.thud(u.x, u.y, this.nations(u.team));
      for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; this.puffs.push({ x: sx + dm.cos(a) * 10, y: sy + dm.sin(a) * 5, vx: dm.cos(a) * 14, vy: dm.sin(a) * 7 - 3, t: 0, life: 0.7, c: '#9a8664', s: 1 + (k & 1) }); }
    }
    if (fx() < dt * 8) { // EMP: crackling blue sparks over whatever it has switched off
      for (const u of this.units) if (u.stun > this.time && fx() < 0.3 && this.sees(u.x, u.y)) { const [sx, sy] = this.scr(u); this.puffs.push({ x: sx + (fx() - 0.5) * 10, y: sy - 6 - fx() * 6, vx: (fx() - 0.5) * 30, vy: -10, t: 0, life: 0.25, c: fx() < 0.5 ? '#a8e8ff' : '#ffffff', s: 1 }); }
      for (const b of this.blds) if ((b.stun ?? 0) > this.time && this.sees(...this.posOf(b))) { const [sx, sy] = this.scr({ x: (b.cx + b.w / 2) * CELL, y: (b.cy + b.h / 2) * CELL }); this.puffs.push({ x: sx + (fx() - 0.5) * 16, y: sy - 10 - fx() * 14, vx: (fx() - 0.5) * 30, vy: -10, t: 0, life: 0.25, c: fx() < 0.5 ? '#a8e8ff' : '#ffffff', s: 1 }); }
    }
    for (const m of this.markers) m.t += dt;
    for (const w of this.gained) w.t += dt; this.gained = this.gained.filter((w) => w.t < GLOW_T);
    for (const w of this.words) w.t += dt; if (this.words.length) this.words = this.words.filter((w) => w.t < 1.2);
    if ((this.claimT -= dt) <= 0) { this.claimT = 0.3; this.claimAndCollect(); }
    if ((this.crateT -= dt) <= 0) { this.crateT = 75; this.dropCrates(this.stats.time < 180); }
    if (!this.lesson) this.prizeTick();
    if (WEST) { // fire arrows burning, and stampedes running
      for (const u of this.units) if (u.burn > this.time) this.storm(u, dt * (u.def.air ? BURN_DPS.air : BURN_DPS.veh), 'fire');
      for (const b of this.blds) if ((b.burn ?? 0) > this.time && b.dying < 0) this.storm(b, dt * BURN_DPS.bld, 'fire');
      if (this.stampedes.length) this.stampedeTick(dt);
    }
    if (this.R.auto) this.radioTick(dt);
    for (const p of this.pings) { p.t += dt; p.dmg *= dm.exp(-dt * 0.1); }
    this.pings = this.pings.filter((p) => p.t < 8); // eight quiet seconds and it's over
    this.markers = this.markers.filter((m) => m.t < 0.6);
    this.checkPlaces();
  }
  // Decoration's own clock, a step at a time: smoke, sparks and fallen soldiers fade, tracers, flares, blasts and fires burn out
  // (fires smoking as they go). Nothing in the rules reads any of it: with the rules on their own thread (see split.ts) the
  // screen's side runs these itself, for what the rules' thread sends over.
  agePuffs(dt: number) {
    if (this.puffs instanceof Puffs) this.puffs.age(dt);
    else { for (const p of this.puffs) { p.t += dt; if (p.g) p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; } this.puffs = this.puffs.filter((p) => p.t < p.life); }
    this.shakeAt = Math.max(0, this.shakeAt - dt * 1.5);
    for (const b of this.bodies) b.t += dt; if (this.bodies.length && this.bodies[0].t > BODY_T) this.bodies = this.bodies.filter((b) => b.t < BODY_T);
  }
  ageShots(dt: number) {
    for (const tr of this.tracers) tr.t += dt;
    this.tracers = this.tracers.filter((x) => x.t < (x.arrow ? ARROW_T + 0.02 : 0.09));
    for (const f of this.flares) f.t += dt; this.flares = this.flares.filter((f) => f.t < f.life);
    for (const b of this.blasts) b.t += dt;
    this.blasts = this.blasts.filter((x) => x.t < 0.55);
    // fires on wrecks and ruins: smoke and the odd flame
    for (const f of this.fires) {
      f.t -= dt;
      if (fx() < dt * 8) this.puffs.push({ x: f.x + (fx() - 0.5) * f.s, y: f.y - 2, vx: 1 + fx() * 2, vy: -6 - fx() * 4, t: 0, life: 1.6 + fx(), c: fx() < 0.6 ? '#2a2826' : '#4a4642', s: 2 });
      if (fx() < dt * 10) this.puffs.push({ x: f.x + (fx() - 0.5) * f.s * 0.6, y: f.y - 1, vx: 0, vy: -8, t: 0, life: 0.3, c: fx() < 0.5 ? '#ffb040' : '#e05a20', s: 1 });
    }
    this.fires = this.fires.filter((f) => f.t > 0);
  }
  // the simulator's check (with the route-finder's): the grid's flat copy was kept up to date with every unit's place
  checkPlaces() { if ((globalThis as { pathVerify?: boolean }).pathVerify) for (const u of this.units) { const k = u.id < this.slot.length ? this.slot[u.id] : -1; if (k >= 0 && this.gid[k] === u.id && (this.gx[k] !== u.x || this.gy[k] !== u.y)) throw new Error(`stale grid place: unit ${u.id}`); } }

  move(u: Unit, dt: number) {
    const d = u.def, t = this.terrain;
    u.moving = false;
    if (u.stun > this.time) return; // (EMP: dead in the water)
    if (u.ride) { // riding: sit on the hull, facing the way it goes
      const c = u.ride;
      if (c.gone) { this.dismount(u, true); return; }
      const ox = [-5, 5][u.seat % 2], oy = [-4, 4, 0][Math.min(2, u.seat >> 1)], ca = dm.cos(c.heading), sa = dm.sin(c.heading);
      u.x = c.x + oy * ca - ox * sa; u.y = c.y + oy * sa + ox * ca; u.heading = u.tHead = c.heading;
      return;
    }
    if (u.gather && !u.goal && !u.path.length) { // at the gathering point: once everyone's here (or after a fair wait), all go in together
      const w = u.gather;
      if (w.released) u.gather = null;
      else {
        if (w.first < 0) w.first = this.time;
        const alive = w.members.filter((m) => this.alive(m));
        if (alive.every((m) => !m.ride && !m.goal && !m.path.length) || this.time - w.first > 40) { w.released = true; this.orderUnits(alive.filter((m) => !m.ride), w.go[0], w.go[1], true, true); }
      }
    }
    if (u.riders.length && ((!u.goal && !u.path.length) || (u.target && this.reach(u.x, u.y, u.target) < (u.def.weapon ? WEAPONS[u.def.weapon].range : 0) + 40))) for (const r of [...u.riders]) this.dismount(r); // there, or into a fight: everyone off
    if (u.type === 'harvester' && u.team !== 2) this.salvage(u, dt);
    if (u.buildSite) {
      const b = u.buildSite;
      if (b.gone || (b.rise >= 1 && b.hp >= b.max) || b.dying >= 0) u.buildSite = null;
      else if (this.reach(u.x, u.y, b) < (b.type === 'bridge' ? 80 : 36)) { u.path = []; u.goal = null; } // a bridge is built from its banks
      else if (!u.path.length && (!u.goal || u.stuck >= 3)) { // got as far as it could, but not there: try again a few times, then this builder leaves it a minute and takes other work
        if (this.climbOut(u)) this.assignSite(u, b); // sealed in a pocket: it scrambles out first
        else if (++u.siteTries > 3) { // (only this one: a builder stuck in a corner used to set every site aside for everyone, and the whole queue stalled)
          u.siteTries = 0; u.cant.set(b, this.time + 60); u.buildSite = null; u.goal = null; u.path = [];
          const by = (b.failedBy ??= new Set()); by.add(u);
          if (by.size >= 2 || this.builders(u.team).length < 2) { b.blocked = this.time + 60; b.failedBy = undefined; } // two builders couldn't: it's walled in, set it aside a minute
        } else this.assignSite(u, b);
      }
    }
    if (!u.path.length && !u.target && this.turreted(u)) {
      // idle tanks look around now and then
      if ((u.scan -= dt) <= 0) { u.scan = 2 + Math.random() * 4; u.scanTo = u.heading + (Math.random() - 0.5) * 2.2; }
      u.tHead += Math.max(-dt * 0.8, Math.min(dt * 0.8, angDiff(u.tHead, u.scanTo)));
    }
    if (!u.path.length && !u.goal && u.face !== null && !u.target) { // arrived: turn to face the front
      const diff = angDiff(u.heading, u.face);
      u.heading += Math.max(-d.turn * dt, Math.min(d.turn * dt, diff));
      if (this.turreted(u)) u.scanTo = u.heading; else u.tHead = u.heading;
      if (Math.abs(diff) < 0.05) u.face = null;
    }
    if (!u.path.length) {
      if (u.goal && d.air) { u.path = [u.goal]; return; }
      if (u.goal && dm.hypot(u.goal[0] - u.x, u.goal[1] - u.y) > 6) {
        if (u.target && d.weapon && this.reach(u.x, u.y, u.target) <= WEAPONS[d.weapon].range) return; // stopped to fight on the way: not stuck, it carries on once the fight's over (it used to count each pause as a failed try and give up)
        if (this.pathBudget <= 0 || pathStats.work > PATH_WORK) return; // enough route planning this frame: try again next frame
        if (u.stuck < 3) {
          this.pathBudget--; const p = this.replan(u, u.goal); if (!p) return; u.path = p; // (none yet: the shared map works on, next step. A full search, not a quick one: a quick one that fell short sent it to whatever square it got nearest, up dead ends onto plateaus)
          let reached = pathStats.reached;
          if (pathStats.instead) { u.goal = pathStats.instead; reached = true; } // its spot can't be reached at all (across water, up a cliff): the nearest spot that can is where it's going now
          const end = u.path[u.path.length - 1];
          if (reached && (!end || (dm.hypot(end[0] - u.x, end[1] - u.y) < CELL && dm.hypot(end[0] - u.goal[0], end[1] - u.goal[1]) > CELL / 2))) { u.path = []; u.goal = null; u.pace = 0; return; } // the nearest it can get is where it stands (its spot is inside a building or walled off): it's there (it used to re-plan every frame and stand there for good)
          if (!reached && end && dm.hypot(end[0] - u.x, end[1] - u.y) < CELL * 1.5) u.path = []; // can't get there, and the nearest it can get is a step away: no headway (it used to take the step, count arriving as progress, and re-plan every frame for good)
          if (!reached && this.time - u.firedAt > 3) u.stuck++;
        } // a quick search first, a full one once that falls short; only a search that can't find the way counts as a failed try (a jam that made it re-plan three times used to make it give up for good, on open ground; and a re-plan after stopping to shoot isn't one either)
        else if (!this.climbOut(u)) { u.goal = null; u.avoid = (u.avoid ?? 0) + 1; } // can't get there: sealed in, it scrambles out and tries again; otherwise it gives up rather than sit forever
      }
      return;
    }
    if ((u.progT += dt) > 3) { // three seconds with a route and no real progress: squeeze past, or plan again
      const nearer = u.path[0] !== u.pw || dm.hypot(u.path[0][0] - u.x, u.path[0][1] - u.y) < u.pd - d.speed * 3 * 0.35; // (got on: past its next point, or well on toward it)
      if (!nearer) u.squeeze = this.time + 3; // hemmed in for a while: politeness gives way, it squeezes past whoever is in the way (judged by getting on, not by moving: shoved backwards down a canyon by a Colossus coming the other way, it moved plenty)
      if (dm.hypot(u.x - u.px0, u.y - u.py0) < 6 && !u.target) { const r = u.rejoined ? null : this.rejoin(u); u.path = r ?? []; u.rejoined = !!r; } // no headway at all: back onto its route from here, or (again no headway) plan afresh (it used to skip the waypoint and cut straight at whatever it was going round, then drop the order)
      u.progT = 0; u.px0 = u.x; u.py0 = u.y;
      if (!u.path.length) return;
      u.pw = u.path[0]; u.pd = dm.hypot(u.pw[0] - u.x, u.pw[1] - u.y);
    }
    // Pushed aside on its way (by its neighbours, a swerve, a slide along an edge): from where it now stands the straight way to
    // its next point may clip a cliff or a corner it was going round. Checked on entering each new square, and if so, back
    // onto its route by the way round (it used to keep aiming at the point, into the foot of the cliff, for good)
    const lc = t.idx(t.cellOf(u.x), t.cellOf(u.y));
    if (lc !== u.lc) { u.lc = lc; if (!d.air && !clearLine(t, u.x, u.y, u.path[0][0], u.path[0][1], d.crush) && this.pathBudget-- > 0) { const r = this.rejoin(u); if (r) u.path = r; } }
    // Drive like a driver: near a turn, if the way to the turn after is open (as wide as the vehicle), cut the corner
    // and head straight for it (aiming for each point exactly made vehicles circle back round it, wall to wall)
    if (u.path.length > 1 && !d.air) { const [ax, ay] = u.path[0]; if (dm.hypot(ax - u.x, ay - u.y) < 30 && clearLine(t, u.x, u.y, u.path[1][0], u.path[1][1], d.crush, d.radius * 0.7)) u.path.shift(); }
    const [px, py] = u.path[0];
    const dx = px - u.x, dy = py - u.y, dist = dm.hypot(dx, dy);
    // the last step: if someone is already standing on the spot, close enough counts
    // a waypoint someone else is already standing on counts as reached once you're close (otherwise two
    // units heading for the same spot shove each other round it forever)
    let crowded = false;
    if (dist < 18 && dist >= (u.path.length > 1 ? 12 : 1.5)) this.near(px, py, 24, (o) => (crowded = o !== u && !o.ride && dm.hypot(o.x - px, o.y - py) < o.def.radius + u.def.radius + 2));
    if (dist < (crowded ? 18 : u.path.length > 1 ? 12 : 1.5) && (u.path.length < 2 || dist < 3 || d.air || clearLine(t, u.x, u.y, u.path[1][0], u.path[1][1], d.crush))) { // (passed only where it can drive on to the next point from where it is: at a ramp's corner, the way on clipped the cliff top, and it climbed back up, slid along the edge and turned back, for good)
      u.path.shift(); u.stuck = 0; u.rejoined = false; // real progress: a unit that stopped to fight on the way isn't stuck (three such stops used to make it give up its order)
      if (!u.path.length) {
        if (u.goal && dm.hypot(u.goal[0] - u.x, u.goal[1] - u.y) > 2 * CELL) return; // the end of a detour (a chase on the way), not of the order: it plans the rest next frame
        u.goal = null;
        const next = u.queue.shift();
        if (next) { u.goal = next; u.path = this.route(u, next[0], next[1]); } else u.pace = 0;
      }
      return;
    }
    let want = dm.atan2(dy, dx), ease = 1;
    // Driving like people do: look ahead along the way you're going. Someone going your way just in
    // front? Ease off and follow at a gap. Someone standing there, coming at you or crossing? Steer
    // round them, keeping to the right when it's head-on. (Aircraft have the sky to themselves.)
    if (!d.air && !(u.path.length === 1 && dist < 48) && !((u.squeeze ?? 0) > this.time)) { // (on the last few steps the arriving rules take over; squeezing past, it just goes)
      const fx = dx / dist, fy = dy / dist, look = d.radius + (u.pace || d.speed) * 0.9 + 16;
      let best: Unit | null = null, bestAhead = 1e9, bestLat = 0;
      const S = CELL * 4, r = look + 14, x0 = Math.max(0, Math.floor((u.x - r) / S)), x1 = Math.min(GB - 1, Math.floor((u.x + r) / S)), y0 = Math.max(0, Math.floor((u.y - r) / S)), y1 = Math.min(GB - 1, Math.floor((u.y + r) / S));
      const GX = this.gx, GY = this.gy, ID = this.gid, AIR = this.gair, R = this.grad, V = this.gveh, uid = u.id, ux = u.x, uy = u.y, ur = d.radius, gv = d.vehicle ? [3, 4] : [1.5, 3]; // (gv: the room between us and someone on foot, or in a vehicle: see gap)
      for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) { // (near written out, over the grid's flat copy: every unit, every step, reading no unit until one's in the way)
        const list = this.grid[by * GB + bx], at = this.gridAt[by * GB + bx];
        for (let j = 0; j < list.length; j++) {
        const q = at + j;
        if (ID[q] === uid || AIR[q]) continue;
        const rx = GX[q] - ux, ry = GY[q] - uy, ahead = rx * fx + ry * fy;
        if (ahead <= 0 || ahead > look || ahead >= bestAhead) continue;
        const lat = rx * -fy + ry * fx, room = ur + R[q] + gv[V[q]];
        if (Math.abs(lat) > room) continue;
        const o = list[j];
        if (o.ride) continue; // (riders sit on a vehicle: they're not in the way)
        best = o; bestAhead = ahead; bestLat = lat;
        }
      }
      if (best) {
        const o: Unit = best, room = d.radius + o.def.radius + this.gap(u, o), sameSpot = !!o.goal && !!u.goal && dm.hypot(o.goal[0] - u.goal[0], o.goal[1] - u.goal[1]) < 30, same = o.moving && !sameSpot && dm.cos(angDiff(o.heading, want)) > 0.6 && (o.pace || o.def.speed) >= (u.pace || d.speed) * 0.85; // two heading for the same spot don't queue politely forever; and a faster unit passes a slower one instead of following it (a whole army on one route used to crawl at the pace of whoever was in front)
        const parked = o.team === u.team && ((!o.goal && !o.path.length && !o.moving && !o.target && o.type !== 'harvester' && !o.buildSite) || (o.def.radius * 2 <= d.radius && !((o.squeeze ?? 0) > this.time))); // (anything of ours far smaller makes way too, moving or not: a Colossus doesn't wait for a column of guns to file past)
        let gave = false;
        if (parked && !same) { // one of ours standing about in the way: it shuffles aside to let us by, as a soldier would for a passing tank
          const side = Math.abs(bestLat) < 2 ? 1 : Math.sign(bestLat), need = room - Math.abs(bestLat) + 2, k = Math.min(need, (u.pace || d.speed) * dt * 1.5), ox = o.x, oy = o.y; // (straight ahead: it steps to our right)
          this.nudge(o, -fy * side * k, fx * side * k);
          if (o.x === ox && o.y === oy) this.nudge(o, fy * side * k, -fx * side * k); // (that side is water or a wall: the other side, rather than be shoved backwards along a lakeside road)
          gave = o.x !== ox || o.y !== oy;
          if (gave && bestAhead < room * 0.6) ease = Math.min(ease, 0.6); // right on top of it: ease off while it gets clear
        }
        if (same && !gave) ease = Math.max(0, Math.min(1, (bestAhead - room) / 10)); // follow at a gap (if it's making room, just keep going)
        else if (!gave && !(o.goal === null && u.path.length === 1 && dist < 30)) { // steer round (not when it's standing on our own spot: arriving handles that)
          const oncoming = o.moving && dm.cos(angDiff(o.heading, want)) < -0.5, side = oncoming || Math.abs(bestLat) < 2 ? 1 : -Math.sign(bestLat), turnBy = Math.min(1.1, (1 - bestAhead / look) * 1.6 + 0.25); // pass on the side away from them; oncoming, always keep right (everyone picking the same side sorts two streams into two lanes; dodging whichever way was clear wove them into a jam)
          const cx0 = t.cellOf(u.x), cy0 = t.cellOf(u.y), clear = (a: number) => { const r = d.radius + 10, sx = u.x + dm.cos(a) * r, sy = u.y + dm.sin(a) * r, x1 = t.cellOf(sx), y1 = t.cellOf(sy); return ((x1 === cx0 && y1 === cy0) || t.pass(cx0, cy0, x1, y1, d.crush)) && clearLine(t, sx, sy, px, py, d.crush); }; // only swerve onto ground we can drive on, and from which the way on is still open (in a narrow pass, swerving up a ramp at the side took it onto the cliff top)
          const by = [side * turnBy, side * turnBy * 0.5, side * 0.25, -side * turnBy, -side * turnBy * 0.5].find((a) => clear(want + a)); // a hard swerve, else a gentle drift (on a narrow bridge a swerve points into the water: a drift still gets two lanes by)
          if (by !== undefined) want += by;
          else { u.squeeze = this.time + 1.5; o.squeeze = this.time + 1.5; } // a one-lane gap: squeeze past each other slowly, as people do
          if (bestAhead < room) ease = Math.min(ease, 0.35); // too close: creep while turning away
        }
      }
    }
    let diff = angDiff(u.heading, want);
    const turn = d.turn * dt;
    u.heading += Math.max(-turn, Math.min(turn, diff));
    diff = angDiff(u.heading, want);
    const go = d.vehicle ? dm.pow(Math.max(0, (dm.cos(diff) + 0.3) / 1.3), 1.5) : 1; // a vehicle slows into a turn but keeps rolling (it stopped dead for anything past about 45°)
    const ground = d.air ? -1 : t.type[t.idx(t.cellOf(u.x), t.cellOf(u.y))];
    const road = ground === T.ROAD || ground === T.BRIDGE ? (d.vehicle ? 1.3 : 1.1) : 1; // roads are quicker
    const step = Math.min(dist, (u.pace || this.speedOf(u)) * (u.fallBack ? 1.2 : 1) * road * dt * go * ease);
    const nx = u.x + dm.cos(u.heading) * step, ny = u.y + dm.sin(u.heading) * step;
    const ax = t.cellOf(u.x), ay = t.cellOf(u.y), bx = t.cellOf(nx), by = t.cellOf(ny);
    if (d.air || (ax === bx && ay === by) || t.pass(ax, ay, bx, by, d.crush)) { u.x = Math.max(0, Math.min(MAPSIZE - 1, nx)); u.y = Math.max(0, Math.min(MAPSIZE - 1, ny)); }
    else if (bx !== ax && t.step(ax, ay, bx, ay, d.crush) && Math.abs(nx - u.x) > 0.05) u.x = nx; // bumped an edge: slide along it, as a driver would,
    else if (by !== ay && t.step(ax, ay, ax, by, d.crush) && Math.abs(ny - u.y) > 0.05) u.y = ny; // rather than stopping to plan a whole new route
    else if (Math.abs(dx) > 1 && t.step(ax, ay, t.cellOf(u.x + Math.sign(dx) * step), ay, d.crush)) u.x += Math.sign(dx) * step; // still blocked: sidestep a full stride toward the next waypoint
    else if (Math.abs(dy) > 1 && t.step(ax, ay, ax, t.cellOf(u.y + Math.sign(dy) * step), d.crush)) u.y += Math.sign(dy) * step; // (a route straight past a corner, or a unit nudged into a building's edge, otherwise never got going again)
    else { if (this.pathBudget-- > 0 && pathStats.work < PATH_WORK) { const r = this.rejoin(u); if (r) u.path = r; else { u.path = this.replan(u, u.goal ?? [px, py]) ?? []; u.stuck++; } } return; }
    if (!u.target) u.tHead = u.heading;
    u.moving = step > 0.01;
    if (u.moving && u.team === 0 && (u.type === 'builder' || u.type === 'harvester') && this.time - u.revT > 9) { u.revT = this.time; audio.fx(audio.own('engine', this.nations(u.team)), u.x, u.y); }
    u.bob += dt * 10;
    if (d.track && u.moving) {
      u.trackAcc += step;
      while (u.trackAcc > 1) { u.trackAcc -= 1; t.track(u.x - dm.cos(u.heading) * 8, u.y - dm.sin(u.heading) * 8, u.heading, d.track); }
    }
    if (u.enter && this.reach(u.x, u.y, u.enter) < (u.goal ? 30 : 54)) this.enter(u, u.enter); // at its edge, on any open side (or stopped just short of it, jostled by a crowd round the door: it used to stand there for good)
    if (d.crush && u.moving) this.crush(u);
    if (u.type === 'colossus' && u.moving) { // too big to stop for anything on the ground
      const under: Unit[] = [];
      this.near(u.x, u.y, 30, (o) => { if (!o.def.air && !o.ride && o.type !== 'colossus' && (!o.def.vehicle || u.type === 'colossus') && this.hostile(u.team, o.team) && dm.hypot(o.x - u.x, o.y - u.y) < u.def.radius) under.push(o); });
      for (const o of under) { if (o.def.vehicle) this.damage(o, 500 * dt, u.team, u); else { if (u.team === 0) this.tallyKill(o, u); this.killUnit(o); } } // (crushed underfoot: the Colossus's kill)
    }
    if (d.vehicle && !d.air && u.moving && (u.dust -= dt) <= 0) {
      u.dust = 0.12;
      const ty = t.type[t.idx(t.cellOf(u.x), t.cellOf(u.y))];
      if (ty <= 2) { // grass, dirt, scrap kick up dust
        const [bx, by] = this.scr({ x: u.x - dm.cos(u.heading) * 11, y: u.y - dm.sin(u.heading) * 11 });
        this.puffs.push({ x: bx + (fx() - 0.5) * 6, y: by, vx: (fx() - 0.5) * 4, vy: -3 - fx() * 3, t: 0, life: 0.9 + fx() * 0.6, c: ty === 0 ? '#8a8a62' : '#9a8664', s: 1 + (fx() < 0.4 ? 1 : 0) });
      }
    }
  }

  // Tanks and salvagers knock trees over.
  crush(u: Unit) {
    const fx = u.x + dm.cos(u.heading) * u.def.radius * 0.8, fy = u.y + dm.sin(u.heading) * u.def.radius * 0.8;
    const reach = u.def.radius * 0.75, at = this.treesByCell(), t = this.terrain;
    const x0 = t.cellOf(fx - reach), x1 = t.cellOf(fx + reach), y0 = t.cellOf(fy - reach), y1 = t.cellOf(fy + reach);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) for (const tr of at.get(cy * N + cx) ?? []) { // (just the squares in reach: every moving vehicle asks every tick)
      if (tr.fall >= 0 || dm.hypot(tr.x - fx, tr.y - fy) > reach) continue;
      this.treeFalls(tr);
      tr.dir = ((Math.round(u.heading / (Math.PI / 2)) % 4) + 4) % 4;
      audio.crunch(tr.x, tr.y, this.nations(u.team)); audio.fx('tree', tr.x, tr.y);
    }
  }

  // the standing trees by square, for a quick look at what's in reach (made when first needed; kept as trees come down)
  treeCells: Map<number, Tree[]> | null = null;
  treesByCell() {
    if (!this.treeCells) { const t = this.terrain; this.treeCells = new Map(); for (const row of this.trees) for (const tr of row) { const k = t.cellOf(tr.y) * N + t.cellOf(tr.x), l = this.treeCells.get(k); if (l) l.push(tr); else this.treeCells.set(k, [tr]); } }
    return this.treeCells;
  }
  // where each tree of the map stands on screen (as scr gives it), worked out once: a tree never moves, and the ground under a
  // standing one never changes height. Thousands are in view at once.
  private treeAt: Float64Array | null = null;
  treeSpots() {
    if (!this.treeAt) { const t = this.terrain, a = (this.treeAt = new Float64Array(t.trees.length * 2)); t.trees.forEach(([x, y], i) => { const [sx, sy] = toScreen(x, y); a[i * 2] = sx; a[i * 2 + 1] = sy - t.lift(x, y); }); }
    return this.treeAt;
  }
  // the map's trees sorted by depth (where each stands on screen, y), each with its row; ties in row order, then the row's own:
  // the order sorting them with everything else, a frame at a time, gave. Made again when a row changes (trees felled for good)
  private treeSort: { rows: Tree[][]; lens: number[]; list: { tr: Tree; y: number; r: number; j: number }[] } | null = null;
  sortedTrees() {
    const rows = this.trees, c = this.treeSort;
    if (c && c.rows.length === rows.length && c.rows.every((row, r) => row === rows[r] && row.length === c.lens[r])) return c.list;
    const TP = this.treeSpots(), list: { tr: Tree; y: number; r: number; j: number }[] = [];
    rows.forEach((row, r) => row.forEach((tr, j) => list.push({ tr, y: TP[tr.i * 2 + 1], r, j })));
    list.sort((a, b) => a.y - b.y); // (a stable sort: equals stay in row order)
    this.treeSort = { rows: [...rows], lens: rows.map((row) => row.length), list };
    return list;
  }
  fallingRows = new Set<number>(); // rows with a tree on its way down (only those are looked at each tick, not the whole wood)
  treeFalls(tr: { y: number; fall: number }) { tr.fall = 0; this.fallingRows.add(Math.floor(tr.y / CELL)); }
  updateTrees(dt: number) {
    const t = this.terrain;
    if (!this.fallingRows.size) return;
    for (const r of [...this.fallingRows].sort((a, b) => a - b)) {
      const row = this.trees[r]; let still = false;
      for (let i = row.length - 1; i >= 0; i--) {
        const tr = row[i];
        if (tr.fall < 0) continue;
        tr.fall += dt;
        if (tr.fall < 0.5) { still = true; continue; }
        // landed: press the fallen trunk and the stump into the ground for good
        const s = this.treeLooks[tr.v].fall[tr.dir][2], st = this.stumpLook, [tsx, tsy] = this.scr(tr);
        t.stamp(Math.round(tsx), Math.round(tsy), (ctx, x, y) => {
          ctx.globalAlpha = 0.38; ctx.drawImage(s.shadow, Math.round(x - s.sx), Math.round(y - s.sy)); ctx.globalAlpha = 1;
          ctx.drawImage(s.img, Math.round(x - s.ax), Math.round(y - s.ay));
          ctx.drawImage(st.img, Math.round(x - st.ax), Math.round(y - st.ay));
        });
        row.splice(i, 1);
        const cl = this.treeCells?.get(t.cellOf(tr.y) * N + t.cellOf(tr.x)); if (cl) cl.splice(cl.indexOf(tr), 1);
        const ci = t.idx(t.cellOf(tr.x), t.cellOf(tr.y));
        if (t.forest[ci] > 0 && !--t.forest[ci]) t.changedAt(ci); // (the last tree in a square opens it to route-finding)
      }
      if (!still) this.fallingRows.delete(r);
    }
  }

  // ---- the unit grid: units sorted into 4x4-cell buckets once a frame, so each unit only looks
  // at its neighbours (this is what lets thousands of units run smoothly)
  grid: Unit[][] = Array.from({ length: GB * GB }, () => []);
  buildGrid() { // (only the buckets filled last time are emptied: most of the map's thousands are empty, and clearing them all was a fifth of a battle's time)
    for (const i of this.gridUsed) { this.grid[i].length = 0; this.gridTeams[i] = 0; }
    this.gridUsed.length = 0;
    this.gridR = 0;
    for (const u of this.units) { const i = this.bucket(u.x, u.y), g = this.grid[i]; if (!g.length) this.gridUsed.push(i); g.push(u); this.gridTeams[i] |= 1 << u.team; if (u.def.radius > this.gridR) this.gridR = u.def.radius; }
    this.teamsOk = true;
    const n = this.units.length;
    if (this.gx.length < n) { const m = Math.max(n, this.gx.length * 2); this.gx = new Float64Array(m); this.gy = new Float64Array(m); this.gid = new Float64Array(m); this.gair = new Uint8Array(m); this.grad = new Float64Array(m); this.gveh = new Uint8Array(m); }
    let k = 0;
    for (const i of this.gridUsed) {
      this.gridAt[i] = k;
      for (const u of this.grid[i]) {
        if (u.id >= this.slot.length) { const m = new Int32Array(Math.max(u.id + 1, this.slot.length * 2)); m.set(this.slot); this.slot = m; }
        this.gx[k] = u.x; this.gy[k] = u.y; this.gid[k] = u.id; this.gair[k] = u.def.air ? 1 : 0; this.grad[k] = u.def.radius; this.gveh[k] = u.def.vehicle ? 1 : 0; this.slot[u.id] = k++;
      }
    }
    for (const i of this.bgridUsed) this.bgrid[i].length = 0; // buildings that can be shot, by bucket of their middle
    this.bgridUsed.length = 0;
    for (const b of this.blds) if (b.max > 0 && b.dying < 0) { const i = this.bucket((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL), g = this.bgrid[i]; if (!g.length) this.bgridUsed.push(i); g.push(b); }
    this.eyesStale = true;
  }
  gridUsed: number[] = []; bgridUsed: number[] = [];
  // The grid's flat copy: where each unit in it stands, its id, whether it flies, its size and whether it's a vehicle, bucket by bucket in the grid's order (gridAt: where
  // each bucket starts; slot: where each id is). Most units in reach of a bucket are too far off to matter, and passing over them this
  // way reads no unit at all. Kept up to date wherever a unit moves (see placed; the route-finder's check proves it in the simulator).
  gx = new Float64Array(0); gy = new Float64Array(0); gid = new Float64Array(0); gair = new Uint8Array(0); grad = new Float64Array(0); gveh = new Uint8Array(0); gridAt = new Int32Array(GB * GB); slot = new Int32Array(0);
  placed(u: Unit) { const k = u.id < this.slot.length ? this.slot[u.id] : -1; if (k >= 0 && this.gid[k] === u.id) { this.gx[k] = u.x; this.gy[k] = u.y; } } // (one made since the sort isn't in it)
  // which sides have units in each bucket, a bit each, so a look for enemies (or friends) passes over buckets with none;
  // until the next sort, once a unit changes sides (a claimed machine), every bucket might hold anyone
  gridTeams = new Int32Array(GB * GB); teamsOk = false;
  gridR = 0; // the biggest unit in the grid (separate passes over anyone further off than the widest berth it could need)
  teamsWhere(f: (t: number) => boolean) { let m = 0; for (let t = 0; t < 6; t++) if (f(t)) m |= 1 << t; return m; }
  // each alliance's buildings, for seenBy (it looked through every building on the map, the towns' houses and every wall block too);
  // made again when first asked after anything is built, lost or changes hands, so it always matches the full list
  eyes = new Map<number, Bld[]>(); eyesStale = true;
  eyesNow() { if (this.eyesStale) { this.eyesStale = false; this.eyes.clear(); for (const b of this.blds) if (b.team !== 2 && b.dying < 0) { const a = this.ally[b.team], l = this.eyes.get(a); if (l) l.push(b); else this.eyes.set(a, [b]); } } return this.eyes; }
  bgrid: Bld[][] = Array.from({ length: GB * GB }, () => []);
  // calls f for every standing, damageable building whose middle is in the buckets touching a circle
  bldsNear(x: number, y: number, r: number, f: (b: Bld) => void) {
    const S = CELL * 4, x0 = Math.max(0, Math.floor((x - r) / S)), x1 = Math.min(GB - 1, Math.floor((x + r) / S)), y0 = Math.max(0, Math.floor((y - r) / S)), y1 = Math.min(GB - 1, Math.floor((y + r) / S));
    for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) for (const b of this.bgrid[by * GB + bx]) f(b);
  }
  bucket(x: number, y: number) { const bx = Math.max(0, Math.min(GB - 1, Math.floor(x / (CELL * 4)))), by = Math.max(0, Math.min(GB - 1, Math.floor(y / (CELL * 4)))); return by * GB + bx; }
  // calls f for every unit in the buckets touching a circle; return true from f to stop early
  near(x: number, y: number, r: number, f: (u: Unit) => boolean | void) {
    const S = CELL * 4, x0 = Math.max(0, Math.floor((x - r) / S)), x1 = Math.min(GB - 1, Math.floor((x + r) / S)), y0 = Math.max(0, Math.floor((y - r) / S)), y1 = Math.min(GB - 1, Math.floor((y + r) / S));
    for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) for (const u of this.grid[by * GB + bx]) if (f(u)) return;
  }
  separate() { // (near written out, over the grid's flat copy: it's every pair of neighbours, every step)
    const S = CELL * 4, grid = this.grid, X = this.gx, Y = this.gy, ID = this.gid, AIR = this.gair;
    for (const a of this.units) {
      if (a.ride) continue; // (riders sit on their vehicle)
      const r = a.def.radius + 30, air = a.def.air ? 1 : 0, lim = a.def.radius + this.gridR + 4, far = lim * lim, x0 = Math.max(0, Math.floor((a.x - r) / S)), x1 = Math.min(GB - 1, Math.floor((a.x + r) / S)), y0 = Math.max(0, Math.floor((a.y - r) / S)), y1 = Math.min(GB - 1, Math.floor((a.y + r) / S));
      for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) {
        const list = grid[by * GB + bx], at = this.gridAt[by * GB + bx];
        for (let j = 0; j < list.length; j++) {
          const q = at + j;
          if (ID[q] <= a.id || AIR[q] !== air) continue; // (each pair once, and only two on the same level)
          const dx = X[q] - a.x, dy = Y[q] - a.y, d2 = dx * dx + dy * dy;
          if (d2 >= far) continue; // further off than the widest berth it could need
          const b = list[j];
          if (b.ride) continue;
          if ((a.squeeze ?? 0) > this.time || (b.squeeze ?? 0) > this.time) continue; // squeezing past in a tight spot: they brush past each other (kept apart even a little, two meeting head-on on a one-square ramp held each other there for good)
          const min = a.def.radius + b.def.radius + this.gap(a, b);
          if (d2 >= min * min || d2 < 0.01) continue;
          const d = Math.sqrt(d2), push = (min - d) * 0.4; // everyone keeps a little personal space
          const w0 = a.unloading ? 0 : b.unloading ? 1 : a.moving && !b.moving ? 0.3 : b.moving && !a.moving ? 0.7 : 0.5, ma = a.def.radius * a.def.radius, mb = b.def.radius * b.def.radius; // a salvager unloading holds its spot
          const wa = w0 === 0 || w0 === 1 ? w0 : (w0 * mb) / (w0 * mb + (1 - w0) * ma); // and the bigger gives way less (a Colossus walking through a column of soldiers used to be held up by them, as if they were its size)
          this.nudge(a, (-dx / d) * push * wa * 2, (-dy / d) * push * wa * 2);
          this.nudge(b, (dx / d) * push * (1 - wa) * 2, (dy / d) * push * (1 - wa) * 2);
        }
      }
    }
  }
  gap(a: Unit, b: Unit) { return a.def.vehicle && b.def.vehicle ? 4 : a.def.vehicle || b.def.vehicle ? 3 : 1.5; } // the room people leave: more between vehicles
  nudge(u: Unit, dx: number, dy: number) {
    if (u.def.air) { u.x += dx; u.y += dy; this.placed(u); return; }
    const t = this.terrain, ax = t.cellOf(u.x), ay = t.cellOf(u.y), bx = t.cellOf(u.x + dx), by = t.cellOf(u.y + dy);
    if ((ax === bx && ay === by) || t.pass(ax, ay, bx, by, u.def.crush)) { u.x += dx; u.y += dy; this.placed(u); }
  }

  // ------------------------------------------------------------------ drawing
  // What a frame asks about every unit again and again (who's selected; have you a builder?) is worked out once for it:
  // with tens of thousands of units, the side panel asking dozens of times was a quarter of the frame
  frame: { selected: Unit[]; builder: boolean; shown: [Unit, number, number][] } | null = null; // (only while a frame is drawn; shown: the units the battlefield drew, at their screen points)
  sizeOver() { const o = this.over, c = this.canvas; if (o.width !== this.FW || o.height !== this.FH) { o.width = this.FW; o.height = this.FH; this.overCtx.imageSmoothingEnabled = false; } o.style.width = c.style.width; o.style.height = c.style.height; }
  // Drawn a moment behind the rules, between their last two finished steps, so movement is smooth at any frame rate and a
  // step part-done (see update) never shows: each unit slid from where it stood one step to the next, the clock and shots
  // in flight set back to match. All put back exactly after (the rules read them).
  drawLag = 0; // how far behind the rules' clock the screen is (kept while paused, so what moves on its own carries on)
  render() {
    this.serviceTick();
    this.frame = { selected: this.units.filter((u) => u.selected), builder: this.builders(0).length > 0, shown: [] };
    const f = Math.min(1, this.since / STEP);
    if (this.state === 'play') this.drawLag = this.shownAt ? this.time - (this.shownAt - (1 - f) * STEP) : 0; // (before the first step, nothing to slide)
    const sliding = this.state === 'play' || this.state === 'paused', us = this.units, keep = new Float64Array(us.length * 2);
    for (let i = 0; i < us.length; i++) {
      const u = us[i]; keep[i * 2] = u.x; keep[i * 2 + 1] = u.y;
      if (sliding && u.px === u.px && u.qx === u.qx && Math.abs(u.qx - u.px) + Math.abs(u.qy - u.py) < 2 * CELL) { u.x = u.px + (u.qx - u.px) * f; u.y = u.py + (u.qy - u.py) * f; } // (a jump, such as climbing out of a building, isn't slid; one made since the last step stands where it is)
    }
    const now = this.time, at = now - this.drawLag, shots: { t: number }[] = [...this.shells, ...this.tracers, ...this.blasts], times = shots.map((s) => s.t), back = Math.max(0, this.shotsAt - at);
    for (const s of shots) if (s.t > 0) s.t = Math.max(0, s.t - back); // (a bomb waiting its turn in a stick has t below 0)
    this.time = at;
    try { this.drawFrame(); } finally {
      this.time = now; shots.forEach((s, i) => (s.t = times[i]));
      for (let i = 0; i < us.length; i++) { us[i].x = keep[i * 2]; us[i].y = keep[i * 2 + 1]; }
      this.frame = null;
    }
  }
  drawFrame() {
    const q = this.shakeAt, shx = q > 0 ? Math.round((fx() - 0.5) * q * 10) : 0, shy = q > 0 ? Math.round((fx() - 0.5) * q * 7) : 0; // blasts shake the view (see quake)
    // the battlefield on one WebGL surface (see surface.ts; it paints like the canvas it replaced), up to the fog; what's
    // drawn over it after (routes, selection, words, placing a building) on a clear 2D canvas laid over it (see over)
    const S = (this.surface ??= new Surface(this.canvas)); S.begin(this.FW, this.FH, C.ink); this.ctx = S as unknown as CanvasRenderingContext2D;
    let ctx = this.ctx; const vx = Math.round(this.vx) + shx, vy = Math.round(this.vy) + shy, M = this.mouse;
    if (this.state === 'loading') { S.end(); this.hctx.clearRect(0, 0, this.HW, this.HH); this.withHud(() => this.drawLoading()); return; }
    this.terrain.draw(ctx, vx, vy, this.FW, this.FH);
    const day = this.sunNow();
    if (this.state !== 'title') { this.updateHillShade(day); this.drawHillShade(vx, vy, day); } // the land's own shadows: hills and mountains darken the ground away from the sun
    if (this.state !== 'title') this.drawBorders(vx, vy);
    // What's drawn, nearest last. Most things (trees, people and animals, units) are plain records, drawn by the code after the
    // sort: with tens of thousands, making two little functions for each, every frame, was a large part of the drawing. The rest
    // bring their own draw and shadow. (sp at sx, sy: what casts a shadow under a flare.)
    type Item = { y: number; draw?: () => void; shadow?: () => void; sp?: Sprite; sx?: number; sy?: number; u?: Unit; body?: Sprite; look?: Look; gy?: number; r?: number; j?: number }; // (r, j: a tree's row, and its place in it)
    const items: Item[] = [];
    // everything standing and its shadow goes to the graphics card in one batch (see sprites.ts): W paints like ctx
    const W = S;
    // the light of the hour: art that was baked under the day's suns blends the two nearest, and every
    // shadow is re-aimed from where it was baked to where the sun is now
    const [li0, li1, lt] = day.mix, side = day.a < 0.5 ? 0 : 1, mBaked = this.aim(BAKED, day), mLit = this.aim(LIT_FALL[side], day);
    const sprite = (s: Sprite, x: number, y: number) => {
      const X = Math.round(x - s.ax), Y = Math.round(y - s.ay);
      if (!s.lit) W.drawImage(s.img, X, Y); else W.lit(s.lit.imgs, li0, li1, lt, X, Y);
    };
    const shadow = (s: Sprite, x: number, y: number) => W.shadow(s.lit ? s.lit.shadows[side] : s.shadow, s.sx, s.sy, s.lit ? mLit : mBaked, x, y);
    // the view covers a turned rectangle of ground: walk the ground rows it touches
    let gy0 = 1e9, gy1 = -1e9;
    for (const [cx, cy] of [[vx - 40, vy - 40], [vx + this.FW + 40, vy - 40], [vx - 40, vy + this.FH + 60], [vx + this.FW + 40, vy + this.FH + 60]]) { const g = toGround(cx, cy)[1]; gy0 = Math.min(gy0, g); gy1 = Math.max(gy1, g); }
    // the trees in view, from the map's trees sorted once by depth (thousands at the furthest zoom: they're merged with the rest as
    // they're drawn, not sorted with it every frame); in the very order sorting them with the rest gave, ties and all
    const r0 = Math.max(0, Math.floor(gy0 / CELL)), r1 = Math.min(N - 1, Math.floor(gy1 / CELL)), TP = this.treeSpots(), TL = this.sortedTrees(), trees: Item[] = [];
    let lo = 0, hi = TL.length; while (lo < hi) { const m = (lo + hi) >> 1; if (TL[m].y < vy - 60) lo = m + 1; else hi = m; }
    for (let k = lo; k < TL.length && TL[k].y <= vy + this.FH + 40; k++) {
      const e = TL[k], tr = e.tr; if (e.r < r0 || e.r > r1) continue;
      const x = TP[tr.i * 2] - vx, y = e.y - vy;
      if (x < -30 || x > this.FW + 30 || y < -60 || y > this.FH + 40) continue;
      const look = this.treeLooks[tr.v];
      const s = tr.fall < 0 ? look.stand : look.fall[tr.dir][Math.min(2, Math.floor(tr.fall / 0.17))];
      trees.push({ y: y + vy, sp: s, sx: x, sy: y, r: e.r, j: e.j }); // (a plain picture: see Item; its depth worked out as it always was)
    }
    for (let a = 0; a < trees.length; ) { // depths that came out equal that way: in row order, as sorting them with the rest kept them
      let b = a + 1; while (b < trees.length && trees[b].y === trees[a].y) b++;
      if (b - a > 1) { const run = trees.slice(a, b).sort((p, q) => p.r! - q.r! || p.j! - q.j!); for (let k = a; k < b; k++) trees[k] = run[k - a]; }
      a = b;
    }
    for (const m of this.mountains) { const x = m.x - vx, y = m.y - vy; if (x > this.FW || y > this.FH || x + m.img.width < 0 || y + m.img.height < 0) continue; items.push({ y: m.sortY, shadow: () => {}, draw: () => { W.lit(m.imgs, li0, li1, lt, x, y); } }); } // (a mountain's three lights blend like a building's)
    for (const b of this.blds) {
      if (b.type === 'bridge') continue; // the deck is painted on the map
      if (!this.friendly(b.team) && b.team !== 2 && !b.seen) continue; // never spotted: not on your map yet
      const lk = this.looks[this.lookKey(b)], s = (lk.frames && b.rise >= 1 && b.dying < 0 ? frameAt(lk.frames, this.time * 4) : lk.body)[0]; // (WILD WEST: a windmill's fan turns)
      const [bx, by] = this.scr({ x: (b.cx + b.w / 2) * CELL, y: (b.cy + b.h / 2) * CELL }), x = bx - vx, y = by - vy;
      if (x < -120 || x > this.FW + 120 || y < -160 || y > this.FH + 100) continue;
      const front = toScreen((b.cx + b.w) * CELL, (b.cy + b.h) * CELL)[1]; // its nearest corner decides draw order
      items.push({ y: front - 4, sp: b.rise >= 1 ? s : undefined, sx: x, sy: y, shadow: () => { if (b.rise >= 1) shadow(s, x, y); }, draw: () => {
        if (b.rise < 1) { // under construction: built for real, from the slab up (see constructionStage)
          sprite(this.constructionStage(b, Math.min(4, Math.floor(b.rise * 5))), x, y);
          if ((b.burn ?? 0) > this.time) for (let k = 0; k < 3 + b.w * 2; k++) { const f = Math.floor(this.time * 10 + k * 3 + b.cx) % 4, fx2 = Math.round(x + ((k * 17) % (b.w * 18)) - b.w * 9), fy2 = Math.round(y - s.top * 0.4 - ((k * 11) % 10)); W.fillStyle = f < 2 ? '#ffd24a' : '#f07828'; W.fillRect(fx2, fy2 - (f & 1), 1, 2 + (f & 1)); } // (WILD WEST: fire arrows have set it alight)
        if (b === this.selBld) this.outline(b, vx, vy, W);
          const no = this.waitNo.get(b);
          if (no) { // waiting its turn: a surveyor's stake in the site, its flag showing its place in the build queue
            const l = String(no), w = textWidth(l) + 5, sx2 = Math.round(x), sy2 = Math.round(y), top = sy2 - 20;
            W.fillStyle = 'rgba(0,0,0,0.35)'; W.fillRect(sx2 + 1, sy2, 3, 1); // its foot's shadow
            W.fillStyle = C.ink; W.fillRect(sx2 - 1, top, 3, 21); W.fillStyle = '#c8b890'; W.fillRect(sx2, top + 1, 1, 19); // the stake
            W.fillStyle = C.ink; W.fillRect(sx2 + 1, top - 1, w + 2, 10); W.fillStyle = C.gold; W.fillRect(sx2 + 2, top, w, 8); // the flag
            W.fillStyle = 'rgba(255,255,255,0.35)'; W.fillRect(sx2 + 2, top, w, 1);
            text(W, l, sx2 + 4, top + 2, C.ink);
          }
          return;
        }
        const jx = this.time - (b.hitAt ?? -99) < 0.15 ? (Math.floor(this.time * 40) % 2 ? 1 : -1) : 0; // a shell hit makes it shudder
        sprite(s, x + jx, y);
        const tl = this.looks[this.lookKey(b)].turret;
        if (tl) { const d = this.looks[this.lookKey(b)].def, at = d.turretAt!, ox = at[0] - d.bodyPivot[0], oz = at[2] - d.bodyPivot[2]; sprite(facing(tl, b.tHead + YAW), x + jx + YC * ox - YS * oz, y + (YS * ox + YC * oz) * SQ - at[1]); }
        if (b === this.selBld) this.outline(b, vx, vy, W);
        if (CAPTURE[b.type]) this.drawFlag(b, vx, vy, W);
        if (b.team === 0 && b.type !== 'wall' && b.rise >= 1 && !this.territory.linked.has(b)) this.drawCut(Math.round(x), Math.round(y - s.top) - 3, W);
        if (b.type === 'derrick' && !WEST) { // gas flare flickering on its stack (WILD WEST: a gold mine has none)
          const dx = -16, dz = 16, fx = Math.round(x + YC * dx - YS * dz), fy = Math.round(y + (YS * dx + YC * dz) * SQ - 23), f = Math.floor(this.time * 12);
          W.fillStyle = '#ffd24a'; W.fillRect(fx, fy - 1 - (f % 2), 1, 2);
          W.fillStyle = '#f07828'; W.fillRect(fx - (f % 3 === 0 ? 1 : 0), fy - 3 - (f % 2), 1, 2); W.fillRect(fx + (f % 3 === 1 ? 1 : 0), fy - 2, 1, 1);
        }
        // warning beacon on top of the signal tower blinks
        if (b.type === 'fieldCommand' && !WEST && dm.sin(this.time * 3.5 + b.team) > 0.2) { // (WILD WEST: a fort has no signal tower)
          const dx = 21, dz = -18, lx = x + YC * dx - YS * dz, ly = y + (YS * dx + YC * dz) * SQ - 52;
          W.fillStyle = '#ff5a3a'; W.fillRect(Math.round(lx), Math.round(ly), 1, 1);
          W.fillStyle = 'rgba(255,90,58,0.35)'; W.fillRect(Math.round(lx) - 1, Math.round(ly), 3, 1); W.fillRect(Math.round(lx), Math.round(ly) - 1, 1, 3);
        }
      } });
    }
    this.sortBuildings();
    const shown = this.frame!.shown;
    for (const u of this.units) {
      const [ux, uy] = this.scr(u), x = ux - vx, y = uy - vy - (!u.def.vehicle && u.moving ? Math.round(Math.abs(dm.sin(u.bob))) : 0) - (u.ride ? 8 : 0) - (WEST && u.def.air ? Math.round(dm.sin(this.time * 1.3 + u.id) * 1.5) : 0); // (riders sit up on the hull; WILD WEST: balloons and airships ride the air, rising and sinking a little)
      if (x < -30 || x > this.FW + 30 || y < -30 || y > this.FH + 30) continue; // (off screen first: a big war has most of its units elsewhere)
      if (!this.spot(u)) continue; // hidden in the fog, or concealed
      shown.push([u, ux, uy]);
      const look = u.type === 'gunship' && u.def.weapon === 'drones' && u.nest < NESTS.gunship.brood && u.brood >= 0 ? this.looks['droneTruck' + u.nest + u.team] : ((this.unitLooks[u.type] ??= [])[u.team] ??= this.looks[u.type + u.team]); // (a drone truck shows the drones it has home)
      const body = facing(look.frames && u.moving ? frameAt(look.frames, u.type === 'colossus' ? (u.bob * Math.PI * 2) / TITAN_STRIDE : u.bob) : look.body, u.heading + YAW); // headings are on the ground; the map is turned on screen (WILD WEST: legs and wheels go round as it moves)
      const air = !!u.def.air, gy = air ? toScreen(u.x, u.y)[1] - vy : y; // aircraft cast their shadow on the ground far below
      items.push({ y: (air ? toScreen(u.x, u.y)[1] + 4000 : this.drawDepth(u)) + (u.ride ? 12 : 0), u, body, look, gy, sp: air || u.ride ? undefined : body, sx: x, sy: y }); // (aircraft fly too high to throw a flare's shadow; riders are part of their vehicle's)
    }
    for (const a of this.agents) {
      if (!this.vis[this.terrain.idx(Math.max(0, Math.min(N - 1, this.terrain.cellOf(a.x))), Math.max(0, Math.min(N - 1, this.terrain.cellOf(a.y))))]) continue;
      if (a.hidden) continue; // sheltering indoors
      const [ax, ay] = this.scr(a), x = ax - vx, y = ay - vy - (a.kind === 'civilian' && a.goal ? Math.round(Math.abs(dm.sin(a.step))) : 0);
      if (x < -20 || x > this.FW + 20 || y < -20 || y > this.FH + 20) continue;
      const walk = (a.goal || (a.route?.length && a.wait <= 0)) && this.lifeWalk.get(a.look), s = facing(walk ? frameAt(walk, a.step) : a.look, a.heading + YAW); // (WILD WEST: legs and hooves stepping)
      items.push({ y: ay, sp: s, sx: x, sy: y });
    }
    if (WEST && this.lifeLooks.loco0) { // WILD WEST: a train steaming across: the locomotive, then its cars, smoke puffing from the stack
      const r = this.railroad(), run = this.time - this.trainAt, SPEED = 70, cars = ['loco', 'railcar', 'railcar', 'boxcar'], back = Math.floor(this.trainAt / 7) % 2 === 1;
      if (run > (r.len + 200) / SPEED) this.trainAt = this.time + 60 + (dm.sin(this.trainAt) * 0.5 + 0.5) * 60; // gone: the next one in a minute or two
      else if (run >= 0) cars.forEach((kind, i) => {
        const s2 = run * SPEED - i * 37, along = back ? r.len - s2 : s2; if (along < 0 || along > r.len) return;
        const gx = r.x0 + r.dx * along, gy = r.y0 + r.dy * along; if (!this.seenAt(gx, gy)) return;
        const [px, py] = this.scr({ x: gx, y: gy }), x = px - vx, y = py - vy; if (x < -40 || y < -40 || x > this.FW + 40 || y > this.FH + 40) return;
        const look = this.lifeLooks[kind + (Math.floor(this.trainAt) % 4)] ?? this.lifeLooks[kind + '0'], fr = this.lifeWalk.get(look), sp = facing(fr ? frameAt(fr, run * 12) : look, dm.atan2(r.dy, r.dx) + (back ? Math.PI : 0) + YAW);
        items.push({ y: py, draw: () => sprite(sp, x, y), shadow: () => shadow(sp, x, y), sp, sx: x, sy: y });
        if (i === 0 && Math.floor(this.time * 8) !== Math.floor((this.time - 1 / 60) * 8)) { const hx = r.dx * (back ? -1 : 1), hy = r.dy * (back ? -1 : 1), [sx, sy] = this.scr({ x: gx + hx * 12, y: gy + hy * 12 }); this.puffs.push({ x: sx, y: sy - 18, vx: -hx * 8, vy: -8, t: 0, life: 1.6, c: '#e8e4dc', s: 2 }); } // smoke from the stack
      });
    }
    for (const w of this.weeds) { // WILD WEST: tumbleweeds, rolling and bouncing
      if (w.gone || !this.lifeLooks.tumbleweed || !this.seenAt(w.x, w.y)) continue;
      const [px, py] = this.scr(w), x = px - vx, y = py - vy, hop = Math.round(Math.abs(dm.sin(w.ph * 1.7)) * 4); if (x < -10 || y < -10 || x > this.FW + 10 || y > this.FH + 10) continue;
      const fr = this.lifeWalk.get(this.lifeLooks.tumbleweed), sp = facing(fr ? frameAt(fr, w.ph * 2) : this.lifeLooks.tumbleweed, WIND + YAW);
      items.push({ y: py, draw: () => sprite(sp, x, y - hop), shadow: () => shadow(sp, x, y), sp, sx: x, sy: y - hop });
    }
    for (const m of this.stampedes) if (this.lifeLooks.buffalo) { // WILD WEST: a stampede: a thundering mass of buffalo, dust boiling up behind
      const hx = m.x0 + m.dx * m.s, hy = m.y0 + m.dy * m.s, look = this.lifeWalk.get(this.lifeLooks.buffalo), px = -m.dy, py = m.dx;
      for (let k = 0; k < 16; k++) {
        const back = (k % 4) * 14 + (k >> 2) * 6, side = ((k * 7) % 5 - 2) * 11, gx = hx - m.dx * back + px * side, gy = hy - m.dy * back + py * side; if (!this.friendly(m.team) && !this.sees(gx, gy)) continue; // (your own herd always shows: it was hidden in the fog, and seenAt wants a screen point, not a ground one)
        const [sx, sy] = this.scr({ x: gx, y: gy }), x = sx - vx, y = sy - vy; if (x < -20 || y < -20 || x > this.FW + 20 || y > this.FH + 20) continue;
        const sp = facing(look ? frameAt(look, this.time * 22 + k) : this.lifeLooks.buffalo, dm.atan2(m.dy, m.dx) + YAW), bob = Math.round(Math.abs(dm.sin(this.time * 11 + k)) * 2);
        items.push({ y: sy, draw: () => sprite(sp, x, y - bob), shadow: () => shadow(sp, x, y), sp, sx: x, sy: y - bob });
        if (k % 3 === 0 && fx() < 0.5) this.puffs.push({ x: sx - m.dx * 10, y: sy - 2, vx: (fx() - 0.5) * 20, vy: -6 - fx() * 6, t: 0, life: 1.4, c: fx() < 0.5 ? '#b89a6c' : '#9a7e56', s: 2 });
      }
    }
    if (WEST) { // WILD WEST: the railroad: sleepers and two iron rails across the land, on timber trestles over water
      const r = this.railroad(), t = this.terrain, px = -r.dy, py = r.dx;
      for (let s2 = 0; s2 <= r.len; s2 += 5) {
        const gx = r.x0 + r.dx * s2, gy = r.y0 + r.dy * s2, [sx, sy] = this.scr({ x: gx, y: gy }), x = Math.round(sx - vx), y = Math.round(sy - vy);
        if (x < -12 || y < -12 || x > this.FW + 12 || y > this.FH + 12 || !this.seenAt(gx, gy)) continue;
        const wet = t.type[t.idx(t.cellOf(gx), t.cellOf(gy))] === T.WATER;
        const [ax, ay] = this.scr({ x: gx + px * 6, y: gy + py * 6 }), [bx, by] = this.scr({ x: gx - px * 6, y: gy - py * 6 });
        if (wet) { ctx.fillStyle = '#3a2a1c'; ctx.fillRect(Math.round(ax - vx), Math.round(ay - vy), 1, 5); ctx.fillRect(Math.round(bx - vx), Math.round(by - vy), 1, 5); } // trestle legs into the water
        const n = 6; for (let k = 0; k <= n; k++) { ctx.fillStyle = k === 1 || k === n - 1 ? '#5e6266' : '#5a4430'; ctx.fillRect(Math.round(ax - vx + ((bx - ax) * k) / n), Math.round(ay - vy + ((by - ay) * k) / n), 1, 1); } // a sleeper, the rails where it crosses them
        ctx.fillStyle = '#8a8e92'; for (const f of [0.2, 0.8]) ctx.fillRect(Math.round(ax - vx + (bx - ax) * f), Math.round(ay - vy + (by - ay) * f) - 1, 1, 1); // the rails' bright tops
      }
    }
    for (const c of this.claims) { // WILD WEST: a gold claim, on the ground under everything standing: fresh holes and glinting gold wherever any is left, four stakes with pennants at its corners
      const t = this.terrain, cx0 = t.cellOf(c.x), cy0 = t.cellOf(c.y);
      if (!this.sees(c.x, c.y)) continue;
      for (let gy = cy0 - CLAIM_R; gy <= cy0 + CLAIM_R; gy++) for (let gxc = cx0 - CLAIM_R; gxc <= cx0 + CLAIM_R; gxc++) {
        if (!t.inside(gxc, gy) || t.scrap[t.idx(gxc, gy)] <= 0) continue;
        for (let k = 0; k < 3; k++) {
          const hx = (gxc + 0.2 + ((gxc * 7 + gy * 3 + k * 5) % 7) / 10) * CELL, hy = (gy + 0.2 + ((gxc * 3 + gy * 5 + k * 7) % 7) / 10) * CELL, [px, py] = this.scr({ x: hx, y: hy }), x = Math.round(px - vx), y = Math.round(py - vy);
          if (x < -4 || y < -4 || x > this.FW + 4 || y > this.FH + 4) continue;
          ctx.fillStyle = '#2a2018'; ctx.fillRect(x - 1, y, 3, 1); ctx.fillStyle = '#c8a878'; ctx.fillRect(x - 1, y + 1, 4, 1); // a hole, its spoil sunlit below
          if (dm.sin(this.time * 3 + gxc * 1.3 + gy * 2.1 + k) > 0.6) { ctx.fillStyle = '#ffe070'; ctx.fillRect(x + 1, y - 1, 1, 1); } // gold catching the light
        }
      }
      for (const [sx2, sy2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { // the stakes
        const [px, py] = this.scr({ x: c.x + sx2 * (CLAIM_R + 0.5) * CELL, y: c.y + sy2 * (CLAIM_R + 0.5) * CELL }), x = Math.round(px - vx), y = Math.round(py - vy);
        ctx.fillStyle = C.ink; ctx.fillRect(x, y - 7, 1, 8); ctx.fillStyle = '#9a7a4a'; ctx.fillRect(x, y - 7, 1, 7); ctx.fillStyle = dm.sin(this.time * 4 + sx2 + sy2 * 2) > 0 ? C.gold : '#d0a030'; ctx.fillRect(x + 1, y - 7, 2 + (dm.sin(this.time * 6 + sx2) > 0 ? 1 : 0), 2);
      }
    }
    for (const b of this.bodies) { // fallen soldiers on the ground, under everything standing
      const x = Math.round(b.x - vx - b.s.ax), y = Math.round(b.y - vy - b.s.ay);
      if (x < -20 || y < -20 || x > this.FW || y > this.FH || !this.seenAt(b.x, b.y)) continue;
      const f = BODY_T - b.t; if (f < 2) ctx.globalAlpha = f / 2;
      ctx.drawImage(b.s.img, x, y); ctx.globalAlpha = 1;
    }
    const order = byDepth(items);
    const drawUnit = (it: Item) => {
      const u = it.u!, body = it.body!, look = it.look!, x = it.sx!, y = it.sy!;
      // a gun firing a shell kicks back: the turret slides back along the barrel, the hull rocks a pixel
      const since = this.time - u.firedAt, kick = u.def.vehicle && since < 0.2 && WEAPONS[u.def.weapon]?.kind === 'shell' ? 1 - since / 0.2 : 0;
      const ka = u.tHead + YAW, big = u.def.radius > 12 ? 2 : 1, kx = -dm.cos(ka) * kick * big, ky = -dm.sin(ka) * kick * big * 0.6;
      const ha = u.heading + YAW, lu = Math.max(-3, Math.min(3, u.lurch)), lx = dm.cos(ha) * lu, ly = dm.sin(ha) * lu * 0.6 + Math.abs(lu) * 0.4; // rocking on its springs (see update): the hull pitches forward or back, dipping a little
      const bx = x + Math.round(kx + lx), by = y + Math.round(ky + ly), flash = this.time - u.flashAt < 0.07;
      sprite(body, bx, by);
      if (flash) W.whiteOf(body.img, Math.round(bx - body.ax), Math.round(by - body.ay)); // hit by a blast: a white flash
      if (u.burn > this.time) { const f = Math.floor(this.time * 12 + u.id) % 3; W.fillStyle = '#ffd24a'; W.fillRect(bx - 2 + f, by - 8 - (f & 1), 1, 2); W.fillStyle = '#f07828'; W.fillRect(bx + 1 - f, by - 6, 1, 2); W.fillRect(bx, by - 10 + (f & 1), 1, 1); } // (WILD WEST: on fire)
      if (u.type === 'gunship' && !WEST) { // rotor: a spinning blur of dark pixels (WILD WEST: a balloon has none)
        const a = this.time * 30 + u.id, c = dm.cos(a), sn = dm.sin(a);
        W.fillStyle = 'rgba(20,20,20,0.55)';
        for (let r = -11; r <= 11; r += 1) { W.fillRect(Math.round(x + c * r), Math.round(y - 9 + sn * r * 0.5), 1, 1); W.fillRect(Math.round(x - sn * r), Math.round(y - 9 + c * r * 0.5), 1, 1); }
      }
      if (u.type === 'harvester' && u.moving && !WEST) { // (WILD WEST: a mule cart has no beacon)
        // amber beacon bar on the cab flashes while it drives
        const a = u.heading + YAW, lx = x + dm.cos(a) * 9, ly = y + dm.sin(a) * 9 - 12;
        W.fillStyle = Math.floor(this.time * 6) % 2 ? '#ffc040' : '#a06818';
        W.fillRect(Math.round(lx) - 1, Math.round(ly), 2, 1);
      }
      if (look.turret) {
        const d = look.def, at = d.turretAt!, ox = at[0] - d.bodyPivot[0], oz = at[2] - d.bodyPivot[2];
        const c = dm.cos(u.heading + YAW), s = dm.sin(u.heading + YAW), ts = facing(look.turret, u.tHead + YAW);
        const tx = bx + Math.round(kx * 1.5 + lx * 0.5) + ox * c - oz * s, ty = by + Math.round(ky * 1.5 + ly * 0.5) + ox * s + oz * c - (at[1] - d.bodyPivot[1]); // (the turret sits up top: it swings a bit further than the hull)
        sprite(ts, tx, ty);
        if (flash) W.whiteOf(ts.img, Math.round(tx - ts.ax), Math.round(ty - ts.ay));
      }
    };
    const merged = (f: (it: Item) => void) => { // the trees and the rest together, nearest last (a tree first of equals: they were listed first)
      let a = 0, b = 0;
      while (a < trees.length || b < order.length) {
        const oy = b < order.length ? (order[b].y === order[b].y ? order[b].y : Infinity) : Infinity;
        if (a < trees.length && trees[a].y <= oy) f(trees[a++]); else f(order[b++]);
      }
    };
    if (day.alpha > 0) merged((it) => { // (all shadows go on one layer, laid down once: overlapping shadows never stack up darker)
      if (it.shadow) it.shadow(); else if (it.u) { if (!it.u.ride) shadow(it.body!, it.sx!, it.gy!); } else shadow(it.sp!, it.sx!, it.sy!);
    });
    W.layShadows(day.alpha);
    this.rimLight(S);
    merged((it) => { if (it.draw) it.draw(); else if (it.u) drawUnit(it); else sprite(it.sp!, it.sx!, it.sy!); });
    S.rim(0);
    // dust and smoke: pixel puffs that thin out as they rise (in the batch too: a big battle raises tens of thousands)
    if (this.puffs instanceof Puffs) {
      const P = this.puffs;
      for (let i = 0; i < P.n; i++) {
        const f = P.t[i] / P.life[i], x = Math.round(P.x[i] - vx), y = Math.round(P.y[i] - vy);
        if (x < -4 || y < -4 || x > this.FW + 4 || y > this.FH + 4) continue;
        if (((x + y) & 1) && f > 0.5) continue;
        if (!this.seenAt(P.x[i], P.y[i] + 10)) continue; // smoke in the fog would give the enemy away
        W.fillStyle = P.cols[P.c[i]]; W.fillRect(x, y, P.s[i] + (f > 0.4 ? 1 : 0), P.s[i]);
      }
    }
    // cloud shadows drifting over everything
    const cw = this.clouds.width, ox = Math.round(this.time * 7 - vx) % cw, oy = Math.round(this.time * 3 - vy) % cw;
    for (let y = (oy > 0 ? oy - cw : oy); y < this.FH; y += cw) for (let x = (ox > 0 ? ox - cw : ox); x < this.FW; x += cw) ctx.drawImage(this.clouds, x, y);
    this.drawBirds(vx, vy);
    if (WEST) this.drawVultures(vx, vy);
    { const L = this.lightAt(this.state === 'title' ? 0.4 : this.dayPhase()); S.water(L.water, L.water.map((v) => v + (1 - v) * 0.7), WATER_A, vx, vy, this.time); } // open water ripples and holds the sky
    if (this.state !== 'title') this.drawDaylight(vx, vy, trees.length ? items.concat(trees) : items); // the time of day: one tint over the world, then lights glowing through the dark
    const X = S; // (shots and blasts: a big battle has thousands at once, each dozens of pixels)
    for (const tr of this.tracers) if (this.seenAt(tr.x1, tr.y1)) drawTracer(X, tr, vx, vy);
    for (const s of this.shells) if (s.t >= 0 && this.seenAt(s.tx, s.ty)) drawShell(X, s, vx, vy); // (bombs in a stick wait their turn)
    for (const b of this.blasts) if (this.seenAt(b.x, b.y)) drawBlast(X, b, vx, vy, LOOK.ring);
    if (this.state !== 'title') { grade(S, this.FW, this.FH, this.worldW(), this.darkness(), exposure(BRIGHTS[this.brightness][1]), this.over); } // (by night, drawDaylight already lit these)
    this.drawDamage(vx, vy);
    if (this.state !== 'title') { this.drawFog(vx, vy); this.drawBlips(vx, vy); }
    S.end(); // the battlefield on screen; the rest goes on the clear canvas over it
    const o = this.overCtx; this.sizeOver(); o.clearRect(0, 0, this.FW, this.FH); this.ctx = ctx = o;
    // routes of selected units: a dotted line through each waypoint, with a small diamond at each stop
    for (const u of this.units) {
      if (!u.selected || u.team !== 0 || (!u.goal && !u.queue.length)) continue;
      let [px, py] = this.scr(u);
      for (const p of [u.goal, ...u.queue]) {
        if (!p) continue;
        const [qx, qy] = this.scr({ x: p[0], y: p[1] }), n = Math.max(1, Math.round(dm.hypot(qx - px, qy - py) / 3));
        ctx.fillStyle = 'rgba(126,224,138,0.55)';
        for (let i = 1; i < n; i += 2) ctx.fillRect(Math.round(px + ((qx - px) * i) / n - vx), Math.round(py + ((qy - py) * i) / n - vy), 1, 1);
        ctx.fillStyle = C.ok; ctx.fillRect(Math.round(qx - vx) - 1, Math.round(qy - vy), 3, 1); ctx.fillRect(Math.round(qx - vx), Math.round(qy - vy) - 1, 1, 3);
        [px, py] = [qx, qy];
      }
    }
    // move markers: a shrinking green diamond
    for (const m of this.markers) {
      const [mx, my] = this.scr(m), r = Math.round(8 * (1 - m.t / 0.6)) + 1, x = Math.round(mx - vx), y = Math.round(my - vy);
      ctx.fillStyle = C.ok;
      for (let i = -r; i <= r; i++) { const j = r - Math.abs(i); ctx.fillRect(x + i, y + Math.round(j / 2), 1, 1); ctx.fillRect(x + i, y - Math.round(j / 2), 1, 1); }
    }
    // where selected soldiers are going in: the capture cursor's gold flag waving over the site until they're there
    { const ins = new Set<Bld>(); for (const u of this.selected()) if (u.enter && u.team === 0) ins.add(u.enter);
      for (const b of ins) { const [bx, by] = this.scr({ x: (b.cx + b.w / 2) * CELL, y: (b.cy + b.h / 2) * CELL }); cursor(ctx as CanvasRenderingContext2D, 'capture', bx - vx, by - vy - 30, this.time); } }
    // aiming a stampede: the herd's track from the grounds through the mark and on, its width, and where it would break
    { const g = this.selBld, M = this.mouse;
      if (g && g.type === 'empCannon' && g.team === 0 && this.nations(0) && g.rise >= 1 && !this.selected().length && M.in && this.inView(M.y)) {
        const [tx, ty] = this.groundAt(M.x + vx, M.y + vy), tr = this.stampedeTrack(g, tx, ty), ready = (g.timer ?? 0) >= CHARGE.empCannon, px = -tr.dy, py = tr.dx;
        const z = this.k > 1 ? 1 : 2, dot = (gx: number, gy: number, c: string) => { const [a, b] = this.scr({ x: gx, y: gy }), x = Math.round(a - vx), y = Math.round(b - vy); ctx.fillStyle = C.ink; ctx.fillRect(x - z, y - z, 2 + 2 * z, 2 + 2 * z); ctx.fillStyle = c; ctx.fillRect(x, y, 2, 2); }; // (bigger at the furthest zoom, where a pixel is tiny)
        const edge = ready ? C.gold : C.muted, roll = (this.time * 40) % 10;
        for (let s2 = 2 * CELL + roll; s2 <= tr.end; s2 += 10) for (const k of [-1, 1]) dot(tr.sx + tr.dx * s2 + px * k * STAMPEDE_R, tr.sy + tr.dy * s2 + py * k * STAMPEDE_R, edge); // the edges of what it tramples, rolling forward
        for (let s2 = 2 * CELL + roll; s2 <= tr.end; s2 += 20) dot(tr.sx + tr.dx * s2, tr.sy + tr.dy * s2, edge);
        if (tr.broke) { const [a, b] = this.scr({ x: tr.sx + tr.dx * tr.end, y: tr.sy + tr.dy * tr.end }), x = Math.round(a - vx), y = Math.round(b - vy); // where it breaks: a red cross
          for (let k = -6; k <= 6; k++) { ctx.fillStyle = C.ink; ctx.fillRect(x + k - 2, y + k - 2, 5, 5); ctx.fillRect(x + k - 2, y - k - 2, 5, 5); }
          for (let k = -6; k <= 6; k++) { ctx.fillStyle = C.bad; ctx.fillRect(x + k - 1, y + k - 1, 2, 2); ctx.fillRect(x + k - 1, y - k - 1, 2, 2); }
          const say = 'BREAKS HERE'; text(ctx as CanvasRenderingContext2D, say, x - Math.round(textWidth(say) / 2), y + 9, C.bad, 1, C.ink);
        }
      }
    }
    // rank chevrons over every veteran, gold on a dark edge, one per rank (not at the furthest zoom: there units are symbols)
    if (this.k > 1) for (const u of this.units) {
      if (!u.rank || u.ride || !this.spot(u)) continue; // only where you can see the unit itself (an enemy veteran in the fog or hiding in the woods showed its chevrons)
      const [ux, uy] = this.scr(u), x = Math.round(ux - vx), y = Math.round(uy - vy) - (u.def.vehicle ? u.def.radius + 17 : 19); // above the health bar
      if (x < -8 || x > this.FW + 8 || y < -8 || y > this.FH + 8) continue;
      for (let k = 0; k < u.rank; k++) for (let dx = -3; dx <= 3; dx++) { const yy = y - k * 4 - 3 + Math.abs(dx); ctx.fillStyle = C.ink; ctx.fillRect(x + dx - 1, yy - 1, 3, 4); } // a dark edge first, then the gold
      for (let k = 0; k < u.rank; k++) for (let dx = -3; dx <= 3; dx++) { const yy = y - k * 4 - 3 + Math.abs(dx); ctx.fillStyle = C.gold; ctx.fillRect(x + dx, yy, 1, 2); }
    }
    // falling back: a small white flag over each unit running home
    if (this.k > 1) for (const u of this.units) {
      if (!u.fallBack || !this.friendly(u.team)) continue;
      const [ux, uy] = this.scr(u), x = Math.round(ux - vx) - u.def.radius - 3, y = Math.round(uy - vy) - u.def.radius - 6; // beside it, clear of the health bar
      if (x < -8 || x > this.FW + 8 || y < -8 || y > this.FH + 8) continue;
      ctx.fillStyle = C.ink; ctx.fillRect(x - 1, y - 1, 7, 5); ctx.fillRect(x - 1, y, 2, 9); ctx.fillStyle = C.cream; ctx.fillRect(x, y, 5, 3); ctx.fillRect(x, y, 1, 8);
    }
    // FLANKED / REAR HIT: a word rising off armour hit where it's thin. At most the newest WORDS on screen: in a huge battle
    // there were a thousand at once, which no one can read
    const shownWords: { w: (typeof this.words)[number]; x: number; y: number; a: number }[] = [];
    for (let i = this.words.length - 1; i >= 0 && shownWords.length < WORDS; i--) {
      const w = this.words[i], [wx, wy] = this.scr(w), a = Math.min(1, (1.2 - w.t) * 3), x = Math.round(wx - vx - textWidth(w.s) / 2), y = Math.round(wy - vy) - 24 - Math.round(w.t * 14);
      if (a <= 0 || x > this.FW || y > this.FH || x < -60 || y < -12) continue;
      shownWords.push({ w, x, y, a });
    }
    for (let i = shownWords.length - 1; i >= 0; i--) { const { w, x, y, a } = shownWords[i]; ctx.globalAlpha = a; text(ctx, w.s, x, y, C.warn, 1, C.ink); ctx.globalAlpha = 1; } // (oldest first, as before: the newest on top)
    // selection brackets and health pips
    for (const u of this.units) {
      if (!u.selected) continue;
      const [ux, uy] = this.scr(u), x = Math.round(ux - vx), y = Math.round(uy - vy), r = u.def.radius + 2, top = y - (u.def.vehicle ? r + 6 : 11), bot = y + Math.round(r / 2) + 2;
      ctx.fillStyle = C.cream;
      for (const [cx, cy, sx, sy] of [[x - r, top, 1, 1], [x + r, top, -1, 1], [x - r, bot, 1, -1], [x + r, bot, -1, -1]]) { ctx.fillRect(cx - (sx < 0 ? 2 : 0), cy, 3, 1); ctx.fillRect(cx, cy - (sy < 0 ? 2 : 0), 1, 3); }
      bar(ctx, x - r + 1, top - 4, r * 2 - 1, u.hp / u.def.hp);
      if (u.type === 'harvester') { ctx.fillStyle = C.ink; ctx.fillRect(x - r, top - 1, r * 2 + 1, 3); ctx.fillStyle = '#c87a3a'; ctx.fillRect(x - r + 1, top, Math.round((r * 2 - 1) * (u.cargo / SCRAP_LOAD)), 1); }
    }
    // drag box: dotted pixel rectangle
    if (M.down && M.drag && this.state === 'play') {
      const x0 = Math.round(Math.min(M.sx, M.x)), x1 = Math.round(Math.max(M.sx, M.x)), y0 = Math.round(Math.min(M.sy, M.y)), y1 = Math.round(Math.max(M.sy, M.y));
      ctx.fillStyle = C.ok;
      for (let x = x0; x <= x1; x += 2) { ctx.fillRect(x, y0, 1, 1); ctx.fillRect(x, y1, 1, 1); }
      for (let y = y0; y <= y1; y += 2) { ctx.fillRect(x0, y, 1, 1); ctx.fillRect(x1, y, 1, 1); }
    }
    for (const c of this.crates) { // a little wooden crate with a gold band
      if (!this.sees(c.x, c.y)) continue;
      const [cx, cy] = this.scr(c), x = Math.round(cx - vx), y = Math.round(cy - vy) - 5;
      if (x < -8 || y < -8 || x > this.FW + 8 || y > this.FH + 8) continue;
      ctx.fillStyle = C.ink; ctx.fillRect(x - 4, y - 1, 9, 7); ctx.fillStyle = WEST ? '#4a4c50' : '#8a6a3a'; ctx.fillRect(x - 3, y, 7, 5); ctx.fillStyle = WEST ? '#6e7276' : '#b08a4a'; ctx.fillRect(x - 3, y, 7, 1); // (WILD WEST: an iron strongbox, brass-bound)
      ctx.fillStyle = Math.floor(this.time * 3) % 2 ? C.gold : '#d0a030'; ctx.fillRect(x, y, 1, 5); ctx.fillRect(x - 3, y + 2, 7, 1);
    }
    if (this.prize) { // the supply drop's landing spot, seen by everyone through the fog: a ring that tightens as it comes, and the time left
      const p = this.prize, [cx, cy] = this.scr(p), x = Math.round(cx - vx), y = Math.round(cy - vy), left = Math.max(0, p.at - this.stats.time), r = 3 * CELL * (0.6 + 0.4 * left / 45);
      ctx.fillStyle = Math.floor(this.time * 4) % 2 ? C.gold : '#fff0a0';
      for (let k = 0; k < 48; k++) { const a = (k / 48) * TAU + this.time * 0.6; if (k % 3) ctx.fillRect(Math.round(x + dm.cos(a) * r), Math.round(y + dm.sin(a) * r * SQ), 2, 1); }
      const s = `SUPPLY DROP ${Math.ceil(left)}`; text(ctx, s, x - Math.round(textWidth(s) / 2), y - 4, C.gold, 1, C.ink);
    }
    for (const m of this.strikes) { const [mx, my] = this.strikePos(m); ctx.fillStyle = '#fff8d0'; ctx.fillRect(Math.round(mx - vx) - 1, Math.round(my - vy) - 1, 3, 3); ctx.fillStyle = '#ff8a30'; ctx.fillRect(Math.round(mx - vx), Math.round(my - vy) + 2, 1, 2); }
    for (const u of this.units) if (u.team === 0 && u.selected && u.buildSite && u.buildSite.rise < 1) { // a selected builder's trip to a far site, dotted (for every builder at once it was a tangle of lines)
      const b = u.buildSite, [ax, ay] = this.scr(u), [bx, by] = this.scr({ x: (b.cx + b.w / 2) * CELL, y: (b.cy + b.h / 2) * CELL }), n = dm.hypot(bx - ax, by - ay);
      if (n < 6 * CELL) continue;
      for (let k = (this.time * 12) % 7; k < n; k += 7) { const px = Math.round(ax + ((bx - ax) * k) / n - vx), py = Math.round(ay + ((by - ay) * k) / n - vy); ctx.fillStyle = C.ink; ctx.fillRect(px - 1, py - 1, 4, 4); ctx.fillStyle = C.gold; ctx.fillRect(px, py, 2, 2); }
    }
    this.drawPatrols(vx, vy); this.drawOrders(vx, vy);
    this.drawPlacement(vx, vy);
    const dl = this.dragLine();
    if (dl) { // the battle line being drawn: the line, a dot where each unit will stand, an arrow to the front
      const [ex, ey] = [M.x, M.y], [sx, sy] = [M.rsx - vx, M.rsy - vy], n = dm.hypot(ex - sx, ey - sy);
      for (let k = 0; k < n; k += 3) { ctx.fillStyle = C.ink; ctx.fillRect(Math.round(sx + ((ex - sx) * k) / n), Math.round(sy + ((ey - sy) * k) / n) + 1, 2, 1); ctx.fillStyle = C.gold; ctx.fillRect(Math.round(sx + ((ex - sx) * k) / n), Math.round(sy + ((ey - sy) * k) / n), 2, 1); }
      for (const [x, y] of dl.spots.values()) { const [px, py] = this.scr({ x, y }); ctx.fillStyle = C.ink; ctx.fillRect(Math.round(px - vx) - 2, Math.round(py - vy) - 2, 4, 4); ctx.fillStyle = C.ok; ctx.fillRect(Math.round(px - vx) - 1, Math.round(py - vy) - 1, 2, 2); }
      const { mx, my, fx, fy } = dl.line, [ax, ay] = this.scr({ x: mx, y: my }), [bx, by] = this.scr({ x: mx + fx * 30, y: my + fy * 30 });
      for (let k = 0; k <= 10; k++) { ctx.fillStyle = C.gold; ctx.fillRect(Math.round(ax + ((bx - ax) * k) / 10 - vx), Math.round(ay + ((by - ay) * k) / 10 - vy), 2, 2); }
      ctx.fillStyle = C.gold; ctx.fillRect(Math.round(bx - vx) - 2, Math.round(by - vy) - 2, 5, 5);
    }
    if (this.selBld?.rally) { const [rx, ry] = this.scr({ x: this.selBld.rally[0], y: this.selBld.rally[1] }); ctx.fillStyle = C.ok; ctx.fillRect(Math.round(rx - vx), Math.round(ry - vy) - 8, 1, 8); ctx.fillRect(Math.round(rx - vx) + 1, Math.round(ry - vy) - 8, 4, 3); }
    { const now = performance.now(); this.taps = this.taps.filter((p) => now - p.t < 350); for (const p of this.taps) { const f = (now - p.t) / 350; ctx.globalAlpha = 1 - f; ctx.strokeStyle = p.c; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(Math.round(p.x - vx) + 0.5, Math.round(p.y - vy) + 0.5, 3 + f * 11, 0, Math.PI * 2); ctx.stroke(); } ctx.globalAlpha = 1; } // (where each tap landed, spreading out)
    const held = this.tch.mode === 'tap' ? (performance.now() - this.tch.t0 - 120) / 300 : 0; // a still finger: a ring fills until it holds
    if (held > 0) { ctx.strokeStyle = C.gold; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(Math.round(M.x) + 0.5, Math.round(M.y) + 0.5, 9, -Math.PI / 2, -Math.PI / 2 + Math.min(1, held) * Math.PI * 2); ctx.stroke(); }
    let cursorKind: 'arrow' | 'move' | 'select' | 'busy' | 'attack' | 'amove' | 'build' | 'capture' = 'arrow', hoverName = '', verb = '', hoverBody = '';
    if (M.in) {
      const over = this.state === 'play' && this.inView(M.y) ? this.unitAt(M.x + vx, M.y + vy) : null;
      this.hoverBld = this.state === 'play' && this.inView(M.y) ? this.bldAtScreen(M.x + vx, M.y + vy) : null;
      const armed = this.selected().some((u) => u.def.weapon);
      const job = over && over.team === 0 && !this.aiming && this.selected().length && this.state === 'play' && this.inView(M.y) && ['capture', 'enter', 'build', 'repair'].includes(this.intent(M.x + vx, M.y + vy).kind); // a right-click on the building behind your own soldier still takes it
      const kind = this.state !== 'play' || !this.inView(M.y) ? 'arrow' : this.aiming === 'attack' ? 'amove' : this.aiming === 'guard' ? 'move' : this.aiming ? 'attack' : over && over.team === 0 && !job ? 'select' : armed && this.enemyAt(M.x + vx, M.y + vy) ? 'attack' : this.selected().length ? 'move' : 'arrow';
      cursorKind = kind;
      // name of whatever is under the cursor, shown beside it
      const hb = this.hoverBld, seenU = over && !job && this.spot(over); // (taking the building behind: name the building)
      // the less obvious things a right-click will do get a word in gold beside the cursor
      if (this.state === 'play' && this.inView(M.y) && !M.drag && !this.placing && kind !== 'select') {
        const blow = this.aiming === 'attack' && this.intent(M.x + vx, M.y + vy).kind === 'attack' && this.hoverBld?.type === 'bridge';
        const it = blow ? 'attack' : this.aiming === 'attack' ? 'amove' : this.aiming === 'guard' ? 'guard' : this.intent(M.x + vx, M.y + vy).kind, uplink = this.selBld;
        verb = it === 'launch' && uplink ? ((uplink.timer ?? 0) >= CHARGE[uplink.type] ? (uplink.type === 'empCannon' ? 'EMP PULSE' : 'ORBITAL STRIKE') : `${uplink.type === 'empCannon' && this.nations(0) ? 'HERD GATHERING' : 'CHARGING'} ${Math.floor(((uplink.timer ?? 0) / CHARGE[uplink.type]) * 100)}%`)
          : it === 'attack' && this.hoverBld?.type === 'bridge' ? 'BLOW THE BRIDGE' : it === 'rebuild' ? `REBUILD THE BRIDGE $${DEF.bridge.cost}` : ({ guard: this.guardFrom ? 'PATROL THIS LINE' : this.hoverBld?.team === 0 ? 'GUARD THIS BUILDING' : 'GUARD HERE', amove: 'ATTACK-MOVE', rally: 'SET RALLY POINT', enter: 'MOVE IN', capture: 'CAPTURE', build: 'BUILD', repair: 'REPAIR', claim: 'CLAIM' } as Record<string, string>)[it] ?? '';
      }
      if (verb === 'BUILD' || verb === 'REPAIR') cursorKind = 'build'; // a right-click puts the builders to work: the cursor says so
      if (verb === 'CAPTURE' || verb === 'CLAIM') cursorKind = 'capture'; // taking it, not shooting it: a gold flag, not the red gunsight
      if (kind === 'attack' && !verb) { const foe = this.enemyAt(M.x + vx, M.y + vy), mine = this.selected().filter((u) => u.def.weapon && u.type !== 'builder'); if (foe && mine.length && this.weakAgainst(mine, foe)) verb = 'WEAK'; } // a warning before the order, not after
      hoverName = M.drag ? '' : seenU ? this.ownName(over!.def.name, over!.team) + this.tag(over!.team) : hb && (hb.team === 0 || hb.seen || hb.team === 2) ? this.ownName(CAPTURE[hb.type]?.name ?? hb.name, hb.team) + this.tag(hb.team) : '';
      const thing: object | null = !hoverName ? null : seenU ? over! : hb;
      if (thing !== this.hoverOn) { this.hoverOn = thing; this.hoverT = this.time; }
      if (thing && this.time - this.hoverT > 0.35) {
        const site = !seenU && hb ? CAPTURE[hb.type] : undefined, takeable = site && hb!.team !== 0 && !site.garrison;
        const what = seenU ? this.ownName(this.role(over!.type, over!.team), over!.team) : site ? site.tip : this.ownName(this.role(hb!.type, hb!.team), hb!.team);
        const next = verb && verb !== 'WEAK' ? `RIGHT-CLICK: ${verb}.` : takeable ? 'SELECT SOLDIERS (RIFLEMEN), THEN RIGHT-CLICK IT TO CAPTURE IT.' : site?.garrison && hb!.team !== 1 ? 'SELECT SOLDIERS, THEN RIGHT-CLICK IT TO SEND THEM IN.' : '';
        hoverBody = [what, next].filter(Boolean).join(' ');
      }
    }
    // the interface layer: side panel, caption, menus and the cursor, at a fixed pixel size
    this.hctx.clearRect(0, 0, this.HW, this.HH);
    this.withHud(() => {
      if (this.state === 'title') { if (!this.service.view) this.drawTitle(); } // (the service record covers it)
      else { if (this.k === 1) { const I = (this.iconBatch ??= new SpriteBatch()); I.begin(this.HW, this.HH); this.drawIcons(vx, vy, I); this.hctx.drawImage(I.end(0), 0, 0); } /* (a big war's thousands of symbols go to the graphics card too) */ this.drawPings(vx, vy); if (!this.phone || this.state === 'play') { this.drawSidebar(); this.drawCaption(); } /* (a phone's menus cover the battle: its buttons would only sit behind them at the wrong size) */ if (this.hints && this.state === 'play') this.drawGoals(); if (this.state === 'play') { this.drawOilPointers(); this.drawWarRoom(); this.drawBanners(); this.drawRadio(); if (this.phone) this.drawTray(); this.drawLesson(); /* (after the tray: its gold frame goes round the tray's own buttons) */  this.drawWarTip(); } }
      if (this.state === 'paused') this.drawPause();
      if ((this.state === 'won' || this.state === 'lost') && !this.service.view) this.drawEnd();
      if (this.state === 'play' && this.service.toasts.length && !this.phone) drawToasts(this.host(), this.service.toasts, this.phone ? this.FW - MINI.s - 14 : this.FW - SB - 6, this.phone ? 26 : 8 + this.frontsH + this.hudx.badges.length * 15); // (under the badges; a phone: beside the radar)
      if (this.service.view) { this.menuRects = []; drawRecords(this.host(), this.service.career, this.service.view); }
      drawNote(); // (a note the service record or the end screen asked for, over everything)
      if (this.flash && TOUCH) { const f = (performance.now() - this.flash.t) / 140, b = this.flash; if (f < 1) { this.ctx.fillStyle = `rgba(255,240,200,${0.4 * (1 - f)})`; this.ctx.fillRect(b.x, b.y, b.w, b.h); } else this.flash = null; } // (a finger's tap lights what it hit, a moment: every touch answered)
      if (M.in && (hoverName || verb) && this.state === 'play' && M.x < this.FW - SB && !this.hudx.hit(M.x, M.y) && (!TOUCH || (this.tch.mode === 'hold' && !M.drag && hoverBody))) { // (a finger: only what it's held on, and only the card)
        const l = hoverName.toUpperCase(), gap = l && verb ? 6 : 0, w = textWidth(l) + gap + textWidth(verb) + 6;
        this.ctx.fillStyle = 'rgba(13,12,11,0.8)'; this.ctx.fillRect(M.x + 10, M.y + 12, w, 10);
        text(this.ctx, l, M.x + 13, M.y + 14, hoverName.includes('ENEMY') ? C.bad : C.cream);
        text(this.ctx, verb, M.x + 13 + textWidth(l) + gap, M.y + 14, verb === 'WEAK' ? C.bad : C.gold);
        if (hoverBody) this.drawNote(l, hoverBody, Math.min(M.x + 184, this.FW - SB - 4), M.y + 26); // held a moment over it: what it is and does
      }
      if (M.in && !TOUCH) cursor(this.ctx, cursorKind, M.x, M.y, this.time); // (a finger is its own pointer)
    });
  }

  // ---- combat ----
  isUnit(t: Unit | Bld): t is Unit { return !!t && 'def' in t; } // (no attacker: fire and blasts)
  alive(t: Unit | Bld) { return !!t && !t.gone && (this.isUnit(t) || t.dying < 0); } // (a flag, not a search: this runs for every unit every step)
  drop(u: Unit) { u.gone = true; this.culled = true; } // off the field for good (see units)
  clearSpot(b: Bld) { // a building gone (sold, cancelled, fallen): its squares are open again, and a derrick's oil can take a new one
    const t = this.terrain;
    for (let y = b.cy; y < b.cy + b.h; y++) for (let x = b.cx; x < b.cx + b.w; x++) t.occupied[t.idx(x, y)] = 0;
    if (b.type === 'derrick') for (const o of t.oil) if (o.tapped && o.cx >= b.cx && o.cx < b.cx + b.w && o.cy >= b.cy && o.cy < b.cy + b.h && !this.blds.some((d) => d !== b && d.type === 'derrick' && !d.gone && o.cx >= d.cx && o.cx < d.cx + d.w && o.cy >= d.cy && o.cy < d.cy + d.h)) { o.tapped = false; t.occupied[t.idx(o.cx, o.cy)] = 1; } // (the well stays clear of anything else, as when it was struck)
  }
  dropBld(b: Bld) { b.gone = true; this.blds = this.blds.filter((o) => o !== b); this.eyesStale = true; }
  posOf(t: Unit | Bld): [number, number] { return this.isUnit(t) ? [t.x, t.y] : [(t.cx + t.w / 2) * CELL, (t.cy + t.h / 2) * CELL]; }
  armourOf(t: Unit | Bld): Armour { return this.isUnit(t) ? (t.def.air ? 'air' : t.def.vehicle ? 'veh' : 'inf') : 'bld'; }
  // can this weapon hit that target at all? (cannons can't hit aircraft; flak hits nothing else)
  canHit(w: Weapon, t: Unit | Bld) { return this.isUnit(t) && t.def.air ? (w.dmg.air ?? 0) > 0 : !w.airOnly && (!w.footOnly || (this.isUnit(t) && !t.def.vehicle)) && (!w.bldOnly || !this.isUnit(t)); }
  // the sides in this game, who is on whose team, and which start each side gets
  get sides() { return this.players === 2 ? [0, 1] : this.players === 3 ? [0, 1, 3] : [0, 1, 3, 4]; }
  ally = [0, 1, 2, 3, 4, 5];
  // ally[t]: t's team (in 2-against-2, you and gold share one)
  baseOf(team: number) { return this.players === 2 ? team : ({ 0: 0, 1: 2, 3: 1, 4: 3 } as Record<number, number>)[team] ?? 0; }
  tag(t: number) { return t === MARAUDER ? ' (MARAUDERS)' : this.hostile(0, t) ? ' (ENEMY)' : t !== 0 && t !== 2 ? ' (ALLY)' : ''; }
  friendly(t: number) { return t !== 2 && this.ally[t] === this.ally[0]; } // you or your ally
  // a unit's pictures for one team: a Swarm side's own model where it has one (SWARM in art.ts)
  unitLooks: Record<string, Look[]> = {}; // each kind of unit's look for each side, as the frame asks for it (this.looks bakes on first asking, and asking it costs)
  // the model a side's piece is drawn from (the Swarm's own, the Wild West's, the Nations'), or none
  unitModel(key: string, team: number) {
    const make = (this.swarm(team) && SWARM[key]) || ART[key] || (key === 'camp' ? NATIONS.camp : undefined); if (!make) return undefined;
    if (key === 'camp' && !this.nations(team)) return undefined; // (WILD WEST: only a side that plays the Nations ever moves its camp)
    return model(key, make, this.nations(team))();
  }
  turrets = new Map<string, boolean>(); // whether each side's piece has a turret, read once from its model
  bakeUnit(key: string, team: number) {
    this.unitLooks = {};
    const def = this.unitModel(key, team); if (!def) return;
    const n = DEFS[key]?.facings ?? (SWARM[key] ? 32 : 1), o = { facings: n, team: TEAMS[team], yaw: n === 1 ? YAW : 0, lit: n === 1 }; // (WILD WEST: the frontier's look, and the Nations' own)
    const body = bake(def, 'body', o); this.looks[key + team] = { def, body, turret: def.turret ? bake(def, 'turret', { facings: n, team: TEAMS[team] }) : undefined, frames: bakeFrames(def, body, o) };
    if (key === 'fieldCommand' && team === 0) this.icons[key] = bake(def, 'body', { team: TEAMS[0], yaw: YAW, scale: 0.3 })[0];
  }
  // SWARM: each team's side and its own numbers
  setFactions() {
    const teams = this.players === 4 && this.mode === 'teams';
    this.factions = [0, 1, 2, 3, 4, 5].map((t) => sideFor(t === 0 || (teams && t === 4) ? this.side : this.sides.includes(t) ? this.foe : 'army', WEST)); // (the neutral and the marauders are army)
    setWords(this.factions[0]); // WILD WEST: the words, the voices and the lines are your side's
    if (this.nations(0)) { for (const [k, b] of Object.entries(NATION_BARKS)) if (DEFS[k]) DEFS[k].barks = b; useSide('nations'); }
  }
  swarm(team: number) { if (!this.factions.length) this.setFactions(); return this.factions[team] === 'swarm'; }
  unitDef(type: string, team: number) { return (this.swarm(team) ? SDEFS : DEFS)[type]; }
  droneDef(u: Unit) { const kind = u.type === 'drone' && u.mother ? NESTS[u.mother.type]?.drone : undefined; if (kind) u.def = SDEFS[kind]; } // SWARM: a drone's numbers come from who launched it (the Hive's carry a payload that breaks buildings)
  strength(us: Unit[], team = -1) { return team >= 0 ? (this.swarm(team) ? PRICE : 1) : us.reduce((n, u) => n + (this.swarm(u.team) ? PRICE : 1), 0); } // an army's size as the army counts it (a Swarm unit is two thirds of one); with no units, one unit of that team's
  seats(u: Unit) { return (this.swarm(u.team) ? SWARM_SEATS[u.type] : undefined) ?? SEATS[u.type] ?? 0; }
  catalog(team: number) { return this.swarm(team) ? SDEF : DEF; }
  ownName(s: string, team: number) { return ownWords(this.nations(team) ? 'nations' : 'army', s); } // (WILD WEST: a thing's name and description in its owner's words)
  role(key: string, team: number) { return (this.nations(team) && NATION_ROLE[key]) || (this.swarm(team) && SWARM_ROLE[key]) || ROLE[key] || ''; } // what a piece is for: a side's own strengths are its own
  vs(key: string, team: number) { return (this.swarm(team) && SWARM_VS[key]) || VS[key]; }
  builds(team: number) { return this.swarm(team) ? SBUILDS : BUILDS; } // the build menu, in its order
  // whether a unit's model has a turret (it swings that to aim, not the hull): asked of its look once, then kept (every unit asks every step)
  turreted(u: Unit) { if (u.turret === null) { const k = u.type + u.team; if (!this.turrets.has(k)) this.turrets.set(k, !!this.unitModel(u.type, u.team)?.turret); u.turret = this.turrets.get(k)!; } return u.turret; } // (from the model itself, not its baked picture: the rules' worker and the simulator bake none, and gave the Nations' riders and the Hive a turret they don't have)
  hostile(a: number, b: number) { return a !== b && a !== 2 && b !== 2 && this.ally[a] !== this.ally[b]; }
  // distance from a point to a unit's edge or a building's footprint
  reach(x: number, y: number, t: Unit | Bld) {
    if (this.isUnit(t)) return Math.max(0, dm.hypot(t.x - x, t.y - y) - t.def.radius);
    const dx = Math.max(t.cx * CELL - x, 0, x - (t.cx + t.w) * CELL), dy = Math.max(t.cy * CELL - y, 0, y - (t.cy + t.h) * CELL);
    return dm.hypot(dx, dy);
  }
  // the enemy under the cursor, if any (for attack orders and the gunsight cursor)
  enemyAt(px: number, py: number): Unit | Bld | null {
    const u = this.unitAt(px, py);
    if (u && this.hostile(u.team, 0) && this.spot(u)) return u;
    const b = this.bldAtScreen(px, py);
    if (b && b.type === 'bridge' && b.team === 2 && b.rise >= 1 && b.dying < 0) return b; // anyone may blow a bridge: only ever on purpose
    return b && b.max > 0 && this.hostile(b.team, 0) && b.dying < 0 && b.seen ? b : null;
  }
  nearestEnemy(team: number, x: number, y: number, range: number, min = 0, w?: Weapon): Unit | Bld | null {
    let best: Unit | Bld | null = null, bd = range, br = -Infinity;
    const far = range > 150; // long guns: only what that side can actually see, or has on radar (the computer plays by your rules)
    const foes = this.teamsOk ? this.teamsWhere((t) => this.hostile(team, t)) : -1, S = CELL * 4, ru = range + 12, ux0 = Math.max(0, Math.floor((x - ru) / S)), ux1 = Math.min(GB - 1, Math.floor((x + ru) / S)), uy0 = Math.max(0, Math.floor((y - ru) / S)), uy1 = Math.min(GB - 1, Math.floor((y + ru) / S));
    // Looked for nearest first, bucket rings from the middle out, stopping once no further ring could hold anything nearer (in a
    // crowd, every gun read every enemy in reach, every step). The same one is chosen as reading them all in rows: the nearest,
    // and of equals (in a crush many touch, at nought) the first in that order, kept as its rank br.
    const cols = ux1 - ux0 + 1, cx = Math.min(ux1, Math.max(ux0, Math.floor(x / S))), cy = Math.min(uy1, Math.max(uy0, Math.floor(y / S))), rings = Math.max(cx - ux0, ux1 - cx, cy - uy0, uy1 - cy);
    const look = (gx: number, gy: number) => {
      if (gx < ux0 || gx > ux1 || gy < uy0 || gy > uy1 || !(this.gridTeams[gy * GB + gx] & foes)) return;
      for (let j = 0, list = this.grid[gy * GB + gx], at = this.gridAt[gy * GB + gx], r0 = ((gy - uy0) * cols + gx - ux0) * 65536; j < list.length; j++) { // (over the grid's flat copy)
        if (dm.hypot(this.gx[at + j] - x, this.gy[at + j] - y) - this.gridR > bd) continue; // (further than the best so far, however big it is: not even read)
        const u = list[j];
        if (!this.hostile(team, u.team)) continue;
        const d = this.reach(x, y, u), rank = r0 + j; if (!(d >= min) || !(d < bd || (d === bd && rank < br))) continue;
        if (!this.hid(u, team) && (!w || this.canHit(w, u)) && ((far && this.onRadar(team, u.x, u.y)) || (this.friendly(team) ? this.sees(u.x, u.y) : !far || this.seenBy(team, u.x, u.y)))) { bd = d; best = u; br = rank; } // (nearer than the best so far before the costly can-they-see-it: the same answer, as none of it changes anything)
      }
    };
    for (let k = 0; k <= rings && (k - 1) * S - this.gridR <= bd; k++) { // (ring k is at least k - 1 buckets off)
      for (let gx = cx - k; gx <= cx + k; gx++) { look(gx, cy - k); if (k) look(gx, cy + k); }
      for (let gy = cy - k + 1; gy <= cy + k - 1; gy++) { look(cx - k, gy); look(cx + k, gy); }
    }
    if (best || w?.airOnly) return best; // soldiers and vehicles first, buildings after (flak never shoots buildings)
    const r = range + 3 * CELL, x0 = Math.max(0, Math.floor((x - r) / S)), x1 = Math.min(GB - 1, Math.floor((x + r) / S)), y0 = Math.max(0, Math.floor((y - r) / S)), y1 = Math.min(GB - 1, Math.floor((y + r) / S));
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) for (const b of this.bgrid[gy * GB + gx]) if (b.dying < 0 && this.hostile(team, b.team)) { const d = this.reach(x, y, b); if (d < bd) { bd = d; best = b; } }
    return best;
  }

  // ---- radar ----
  // A radar tower (finished, its side powered) picks up everything within RADAR_R squares, but only as contacts:
  // it lifts no fog. Long guns may fire on a contact. Your towers sweep round and paint a blip where the beam
  // crosses each contact, fading until the next pass. Troops hidden in forest don't show.
  radars: Bld[] = []; blips = new Map<Unit, { x: number; y: number; t: number }>();
  updateRadar(dt: number) {
    this.radars = this.blds.filter((b) => b.type === 'radar' && b.rise >= 1 && b.dying < 0 && b.team !== 2 && !((b.stun ?? 0) > this.time) && this.powers[b.team].made >= this.powers[b.team].used);
    const a1 = this.time * SWEEP, span = SWEEP * dt + 0.02, a0 = a1 - span;
    for (const r of this.radars) if (this.friendly(r.team)) {
      const cx = (r.cx + r.w / 2) * CELL, cy = (r.cy + r.h / 2) * CELL; // bearings on the ground, as the squared-up minimap draws the beam
      this.near(cx, cy, RADAR_R * CELL, (u) => {
        if (!this.hostile(r.team, u.team) || this.hid(u, 0) || dm.hypot(u.x - cx, u.y - cy) > RADAR_R * CELL) return;
        const d = (((dm.atan2(u.y - cy, u.x - cx) - a0) % TAU) + TAU) % TAU;
        if (d <= span) this.blips.set(u, { x: u.x, y: u.y, t: this.time });
      });
    }
    for (const [u, b] of this.blips) if (!this.alive(u) || this.time - b.t > TAU / SWEEP) this.blips.delete(u);
  }
  // how far a defence reaches: its gun's range, and a cannon
  // emplacement inside its side's radar cover out past the field guns (so a fortress can answer a siege: take its radar
  // out first and it can't)
  reachOf(type: string, team: number, x: number, y: number) {
    const wk = DEFENCE[type] ?? 'garrison', r = WEAPONS[wk].range;
    return !this.onRadar(team, x, y) ? r : type === 'emplacement' ? RADAR_CANNON : type === 'flakTower' ? RADAR_FLAK : r; // (flak too: the radar sees aircraft coming, so it opens fire sooner, before the bombs drop)
  }
  onRadar(team: number, x: number, y: number) { return this.radars.some((r) => this.ally[r.team] === this.ally[team] && dm.hypot((r.cx + r.w / 2) * CELL - x, (r.cy + r.h / 2) * CELL - y) < RADAR_R * CELL); }
  // blips on the battlefield: where the beam last caught each contact you can't otherwise see, fading
  drawBlips(vx: number, vy: number) {
    const ctx = this.ctx, life = TAU / SWEEP;
    for (const [u, b] of this.blips) {
      if (this.spot(u)) continue;
      const f = Math.max(0, 1 - (this.time - b.t) / life), [sx, sy] = this.scr({ x: b.x, y: b.y }), x = Math.round(sx - vx), y = Math.round(sy - vy);
      if (x < -8 || y < -8 || x > this.FW + 8 || y > this.FH + 8) continue;
      const s = u.def.vehicle || u.def.air ? 5 : 3, h = s >> 1;
      ctx.fillStyle = `rgba(8,20,10,${0.7 * f})`; ctx.fillRect(x - h - 1, y - h - 1, s + 2, s + 2);
      ctx.fillStyle = `rgba(126,224,138,${f})`; ctx.fillRect(x - h, y - h, s, s);
    }
  }

  // whether a side has eyes on a spot (yours uses the fog; the computer's is worked out the same way)
  seenBy(team: number, x: number, y: number) {
    const S = CELL * 4, r = 16 * CELL, x0 = Math.max(0, Math.floor((x - r) / S)), x1 = Math.min(GB - 1, Math.floor((x + r) / S)), y0 = Math.max(0, Math.floor((y - r) / S)), y1 = Math.min(GB - 1, Math.floor((y + r) / S)), a = this.ally[team];
    const ours = this.teamsOk ? this.teamsWhere((t) => t !== 2 && this.ally[t] === a) : -1;
    // the buckets round the spot from the middle out, ring by ring: anyone who sees it is usually standing close, and the
    // question is only whether anyone does (in a crowd, starting from a corner read hundreds too far off to see first)
    const cx = Math.min(GB - 1, Math.max(0, Math.floor(x / S))), cy = Math.min(GB - 1, Math.max(0, Math.floor(y / S))), rings = Math.max(cx - x0, x1 - cx, cy - y0, y1 - cy);
    const sees = (gx: number, gy: number) => { // anyone of ours in this bucket who sees the spot
      if (gx < x0 || gx > x1 || gy < y0 || gy > y1 || !(this.gridTeams[gy * GB + gx] & ours)) return false;
      for (let j = 0, list = this.grid[gy * GB + gx], at = this.gridAt[gy * GB + gx]; j < list.length; j++) { // (near written out, over the grid's flat copy)
        if (dm.hypot(this.gx[at + j] - x, this.gy[at + j] - y) >= 24 * CELL) continue; // (further than anyone sees: not even read)
        const o = list[j];
        if (o.team !== 2 && this.ally[o.team] === a && dm.hypot(o.x - x, o.y - y) < this.sightOf(o.type) * CELL) return true;
      }
      return false;
    };
    for (let k = 0; k <= rings; k++) { // each ring: its top and bottom rows, then the two sides between
      for (let gx = cx - k; gx <= cx + k; gx++) if (sees(gx, cy - k) || (k && sees(gx, cy + k))) return true;
      for (let gy = cy - k + 1; gy <= cy + k - 1; gy++) if (sees(cx - k, gy) || sees(cx + k, gy)) return true;
    }
    for (const b of this.eyesNow().get(this.ally[team]) ?? []) { const dx = (b.cx + b.w / 2) * CELL - x, dy = (b.cy + b.h / 2) * CELL - y; if (dx > 25 * CELL || dx < -25 * CELL || dy > 25 * CELL || dy < -25 * CELL) continue; if (b.team !== 2 && this.ally[b.team] === this.ally[team] && b.dying < 0 && dm.hypot(dx, dy) < this.bldSight(b) * CELL) return true; } // nothing sees further than 24 squares
    return false;
  }

  *combatParts(dt: number) {
    let n = 0;
    for (const u of [...this.units]) { this.fight(u, dt); if (++n % 64 === 0) yield; }
    // defences and garrisons
    for (const b of this.blds) {
      if (b.dying >= 0 || b.rise < 1 || (b.stun ?? 0) > this.time) continue; // (EMP: its guns are dead for a while)
      const wk = DEFENCE[b.type] ?? (b.garrison > 0 && b.team !== 2 ? 'garrison' : null);
      if (!wk) continue;
      const w = WEAPONS[wk], [bx, by] = this.posOf(b), range = this.reachOf(b.type, b.team, bx, by);
      b.reload -= dt * (b.team === 2 || b.team === MARAUDER ? 1 : this.powerEff(b.team)) * (wk === 'garrison' ? b.garrison : 1); // short of power, guns load slower
      if (!b.target || !this.alive(b.target) || this.reach(bx, by, b.target) > range) b.target = this.nearestEnemy(b.team, bx, by, range, w.min ?? 0, w);
      if (!b.target) continue;
      const [tx, ty] = this.posOf(b.target), want = dm.atan2(ty - by, tx - bx);
      const spin = b.type === 'emplacement' ? 1.8 : b.type === 'flakTower' ? 4 : 0;
      if (spin) b.tHead += Math.max(-dt * spin, Math.min(dt * spin, angDiff(b.tHead, want))); else b.tHead = want;
      if (b.reload <= 0 && Math.abs(angDiff(b.tHead, want)) < 0.12) {
        b.reload = w.reload * (0.9 + Math.random() * 0.2);
        const [sx, sy] = this.scr({ x: bx, y: by }), h = ({ emplacement: 9, guardTower: 21, flakTower: 20 } as Record<string, number>)[b.type] ?? 6;
        const a = b.tHead + YAW, ml = ({ emplacement: 22, flakTower: 10 } as Record<string, number>)[b.type] ?? 6;
        this.shoot(sx + dm.cos(a) * ml, sy + dm.sin(a) * ml - h, b.target, w, b.team, b);
      }
    }
    // shells in flight
    for (const sh of this.shells) sh.t += dt;
    for (const sh of this.shells.filter((x) => x.t >= x.life)) this.explode(sh.gx, sh.gy, sh.w, sh.team, sh.src, sh.alt, sh.arrow);
    this.shells = this.shells.filter((x) => x.t < x.life);
    this.ageShots(dt);
    // a captured repair yard patches up its side's units parked close by
    for (const b of this.blds) {
      if (b.type !== 'repairYard' || b.rise < 1 || b.dying >= 0 || b.team === 2) continue;
      const rate = 15;
      const [bx, by] = this.posOf(b), hits: Unit[] = [];
      this.near(bx, by, 120, (u) => { if (u.team === b.team && !u.def.air && u.hp < u.def.hp && this.reach(u.x, u.y, b) < 96) hits.push(u); });
      for (const u of hits) {
        u.hp = Math.min(u.def.hp, u.hp + rate * dt);
        if (fx() < dt * 4) { const [sx, sy] = this.scr(u); this.puffs.push({ x: sx + (fx() - 0.5) * 8, y: sy - 8, vx: (fx() - 0.5) * 16, vy: -8, t: 0, life: 0.3, c: '#fff4b0', s: 1, g: 60 }); }
      }
    }
    // buildings going up in a chain of explosions
    for (const b of [...this.blds]) {
      if (b.dying < 0) continue;
      b.dying += dt;
      if (fx() < dt * 9) {
        const [sx, sy] = toScreen((b.cx + fx() * b.w) * CELL, (b.cy + fx() * b.h) * CELL);
        this.blasts.push({ x: sx, y: sy - fx() * 14, t: 0, size: 6 + fx() * 6 });
        if (fx() < 0.3) audio.explosion((b.cx + 1) * CELL, (b.cy + 1) * CELL, 1.4);
      }
      if (b.dying > 1.6) this.collapse(b);
    }
  }

  // A second gun (the Colossus's flak) picks its own targets and fires without turning the unit.
  fight2(u: Unit, dt: number) {
    const w = WEAPONS[u.def.weapon2!];
    u.reload2 -= dt;
    let scan = u.scanT < 0.05;
    if (!u.def.weapon) { scan = (u.scanT -= dt) <= 0; if (scan) u.scanT = 0.5; } // a unit with only this gun looks around on its own
    if (!u.target2 || !this.alive(u.target2) || this.reach(u.x, u.y, u.target2) > w.range) u.target2 = scan ? this.nearestEnemy(u.team, u.x, u.y, w.range, 0, w) : null;
    if (!u.target2 || u.reload2 > 0) return;
    u.reload2 = w.reload;
    const [sx, sy] = this.scr(u), big = u.def.radius > 20;
    this.shoot(sx + (Math.random() - 0.5) * (big ? 30 : 4), sy - (big ? 18 : 8), u.target2, w, u.team, u);
  }
  fight(u: Unit, dt: number) {
    if (u.ride || u.stun > this.time) return; // no shooting from the back of a moving vehicle, or while an EMP holds it
    if (u.hp < u.def.hp && u.rank) u.hp = Math.min(u.def.hp, u.hp + Math.min(u.def.hp * 0.004, 2) * u.rank * dt); // veterans patch themselves up
    if (u.fallBack) { if (!u.goal && !u.path.length) u.fallBack = false; else { u.target = null; return; } } // running home: no stopping to fight
    if (u.scouting) { u.target = null; return; } // out scouting: it looks, it doesn't fight
    if (u.def.weapon2) this.fight2(u, dt); // (its second gun too: falling back, the flak kept firing)
    const w0 = u.def.weapon ? WEAPONS[u.def.weapon] : null;
    if (!w0) return;
    const w = !u.def.air && this.high(u.x, u.y) ? HIGH[u.def.weapon!] : w0; // on a plateau it sees and shoots further
    const turret = this.turreted(u), moving = !!u.goal && !u.amove && !u.forced; // moving: on a plain move order
    u.reload -= dt;
    if (u.target && !this.alive(u.target)) { // what it was sent at is gone
      u.target = null; u.forced = false;
      if (u.mopUp) { const [x, y] = u.mopUp; u.mopUp = null; u.goal = [x + (Math.random() - 0.5) * 40, y + (Math.random() - 0.5) * 40]; u.amove = true; u.path = this.route(u, u.goal[0], u.goal[1]); } // a struck target falls: press on to where it stood and finish what's there
    }
    if (u.strike) { // marching on a target: once there (or as soon as it's in reach), it's the one to hit
      if (!this.alive(u.strike)) u.strike = null;
      else {
        const there = !u.goal && !u.path.length, wv = u.wave, waits = wv && (u.team !== 0 || this.computerLeads); // (a computer, either side, still waits for its whole wave)
        if (wv && there && wv.first < 0) wv.first = this.time;
        const all = !waits || wv.members.every((m) => !this.alive(m) || (!m.ride && !m.goal && !m.path.length)) || this.time - wv.first > 40; // everyone gathered (or a fair wait)
        // yours strike the moment they're there or have it in reach: nobody stands about waiting to be picked off
        if ((there && all) || this.reach(u.x, u.y, u.strike) <= w.range) { u.mopUp = this.posOf(u.strike); u.target = u.strike; u.forced = true; u.amove = false; u.goal = null; u.path = []; u.chase = 0; u.strike = null; u.wave = null; }
      }
    }
    if (!u.forced && (u.scanT -= dt) <= 0) {
      u.scanT = 0.3;
      // look for trouble when standing still or attack-moving (a plain move order ignores the enemy)
      // idle units notice enemies a little beyond their reach (and step up to fight them)
      // long guns only fire at what someone can see: the enemy's guns stay within their own sight
      const idle = !u.goal && !u.path.length, reach = u.amove ? w.range + NOTICE * CELL : idle || u.post ? Math.max(w.range + 40, INTERCEPT * CELL) : w.range + 40; // standing about, it notices enemies it can plainly see a fair way off
      if (!u.path.length || u.amove) u.target = this.nearestEnemy(u.team, u.x, u.y, reach, w.min ?? 0, w);
      else if (moving) u.target = this.nearestEnemy(u.team, u.x, u.y, w.range, w.min ?? 0, w); // on the move: it fires at what's already in reach, without stopping or chasing (it used to drive straight past)
    }
    if (u.target && !this.canHit(w, u.target)) { u.target = null; u.forced = false; }
    if (!u.target) { if (u.post && !u.goal && !u.path.length) this.goHome(u); return; } // the fight's over: back to where it stood
    const [tx, ty] = this.posOf(u.target), d = this.reach(u.x, u.y, u.target);
    if (w.min && d < w.min) { if (!u.forced) u.target = null; return; } // too close for the big gun
    if (d > w.range) {
      if (moving) { u.target = null; return; } // never chase while you're being moved away
      const close = d < Math.max(w.range + 46, INTERCEPT * CELL + 10); // an idle unit goes out to meet an enemy it can see, within reason
      if (close && !u.goal && !u.forced && !u.post) u.post = [u.x, u.y]; // (and remembers where it stood)
      if (u.post && dm.hypot(u.x - u.post[0], u.y - u.post[1]) > LEASH * CELL) { u.target = null; this.goHome(u); return; } // not off across the map: back to its spot
      if (u.forced || (close && !u.goal) || (u.amove && d < w.range + NOTICE * CELL)) { // (attack-moving: it turns aside to fight what it notices, then picks its route up again)
        if ((u.chase -= dt) <= 0) {
          const c = u.chaseTo;
          if (c && u.path.length && u.path[u.path.length - 1] === c[2] && dm.hypot(tx - c[0], ty - c[1]) < 2 * CELL) u.chase = 1; // its chase route still leads there (a building never moves): keep it rather than plan the same one again
          else if (this.pathBudget > 0 && pathStats.work < PATH_WORK / 3) { this.pathBudget--; u.path = u.def.air ? [[tx, ty]] : findPath(this.terrain, u.x, u.y, tx, ty, u.def.crush, close ? REPLAN : undefined); u.chaseTo = [tx, ty, u.path[u.path.length - 1]]; u.chase = u.def.air || pathStats.reached ? 1 : 4; }
        }
      } // re-aimed once a second (no way through, say behind a wall: every few), within a slice of the frame's route planning
      else if (!u.amove) u.target = null;
      return;
    }
    if (!moving) u.path = []; // in range: stop and fight (attack-move picks its route up again afterwards)
    const want = dm.atan2(ty - u.y, tx - u.x);
    let aimed: boolean;
    if (turret) { u.tHead += Math.max(-dt * 3, Math.min(dt * 3, angDiff(u.tHead, want))); aimed = Math.abs(angDiff(u.tHead, want)) < 0.15; }
    else if (moving) { aimed = Math.abs(angDiff(u.heading, want)) < 1; u.tHead = u.heading; } // no turret, on the move: it keeps its course and fires at what's roughly ahead
    else { u.heading = u.tHead = want; aimed = true; }
    if (u.reload <= 0 && aimed) {
      u.reload = w.reload * (0.9 + Math.random() * 0.2); u.firedAt = this.time; // shooting gives away a hidden position
      const [sx, sy] = this.scr(u), a = u.tHead + YAW, ml = u.def.vehicle ? 13 : 4, h = u.def.air ? 0 : u.def.vehicle ? 7 : 4;
      if (w.drones) this.release(u, u.target); else this.shoot(sx + dm.cos(a) * ml, sy + dm.sin(a) * ml - h, u.target, w, u.team, u);
    }
  }

  // SWARM: a drone truck sends out the drones it has home at what it's fighting, and turns the ones already out on it
  release(u: Unit, t: Unit | Bld) {
    for (; u.nest > 0; u.nest--) { const d = this.addUnit('drone', u.team, u.x + (fx() - 0.5) * 12, u.y + (fx() - 0.5) * 12); d.mother = u; this.droneDef(d); d.heading = d.tHead = u.heading; }
    for (const d of this.units) if (d.mother === u && (!d.target || !d.forced)) { d.target = t; d.forced = true; d.idleT = 0; }
  }
  // SWARM: drones fall with their carrier (a drone truck or the Hive), keep within its tether of it, and fly home and
  // settle into it when there's nothing left to fight; it makes a new one every so often for each lost (NESTS)
  updateDrones(dt: number) {
    if (!this.factions.includes('swarm')) return; // (only the Swarm has drones)
    const out = new Map<Unit, number>();
    for (const d of this.units) {
      const m = d.mother; if (!m) continue;
      if (!this.alive(m)) { this.killUnit(d); continue; }
      out.set(m, (out.get(m) ?? 0) + 1);
      if (d.target && dm.hypot(...this.posOf(d.target).map((v, i) => v - (i ? m.y : m.x)) as [number, number]) > NESTS[m.type].tether * CELL) { d.target = null; d.forced = false; } // not off after it across the map
      if (d.target) { d.idleT = 0; continue; }
      d.idleT += dt;
      const r = dm.hypot(d.x - m.x, d.y - m.y);
      if (r < 10 && d.idleT > 1.5) { this.drop(d); m.nest++; continue; } // home: back in its cell
      if (d.idleT > 1.5 || r > 3 * CELL) { d.goal = [m.x, m.y]; d.path = [[m.x, m.y]]; d.amove = true; } // nothing left here: back to the truck (noticing anything on the way)
    }
    for (const u of this.units) {
      const n = u.def.weapon === 'drones' && NESTS[u.type]; if (!n || u.gone) continue;
      if (u.brood < 0) { u.nest = n.brood; u.brood = 0; continue; } // a new carrier comes with its drones
      if (u.nest + (out.get(u) ?? 0) < n.brood && u.stun <= this.time && (u.brood += dt) >= n.rebrood) { u.brood = 0; u.nest++; }
    }
  }
  goHome(u: Unit) { const p = u.post!; u.post = null; u.chase = 0; u.goal = [p[0], p[1]]; u.amove = true; u.path = this.route(u, p[0], p[1]); }
  // Fire from a screen point at a target: bullets hit at once with a tracer; shells fly and explode.
  shoot(mx: number, my: number, t: Unit | Bld, w: Weapon, team: number, src: Unit | Bld) {
    const [gx, gy] = this.posOf(t), [ts, tsy] = this.scr({ x: gx, y: gy });
    const tAir = this.isUnit(t) && !!t.def.air, ty = tsy - (tAir ? ALT + 2 : this.isUnit(t) ? (t.def.vehicle ? 4 : 3) : 10);
    if (w.airOnly) for (let i = 0; i < 2; i++) this.puffs.push({ x: ts + (fx() - 0.5) * 10, y: ty + (fx() - 0.5) * 6, vx: 0, vy: -1, t: 0, life: 0.6 + fx() * 0.3, c: fx() < 0.5 ? '#2a2826' : '#4a4642', s: 2 }); // black flak bursts
    const bow = this.nations(team); // (WILD WEST: the Plains Nations loose arrows: no flash, no gunsmoke, no bullet streaks)
    if (!bow) this.puffs.push({ x: mx, y: my, vx: 0, vy: 0, t: 0, life: 0.06, c: '#fff4c0', s: w.kind === 'shell' ? 3 : 1 }); // muzzle flash
    if (!WEST && this.darkness() > 0.5 && fx() < 0.03 && this.flares.length < 8 && !this.flares.some((f) => dm.hypot(f.x - ts, f.y - tsy) < 240)) // a fight in the dark sends up a flare now and then
      this.flares.push({ x: ts + (fx() - 0.5) * 60, y: tsy + (fx() - 0.5) * 40, t: 0, life: 9 + fx() * 3, sway: 6 + fx() * 8 });
    if (w.spread) { // SWARM's salvo: small rockets rippling out, landing scattered round the mark
      for (let k = 0; k < w.spread; k++) {
        const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * (w.scatter ?? 0), bx = gx + dm.cos(a) * r, by = gy + dm.sin(a) * r, [es, esy] = this.scr({ x: bx, y: by }), life = Math.max(0.3, dm.hypot(es - mx, esy - my) / (w.speed ?? 200));
        this.shells.push({ x: 0, y: 0, sx: mx + (fx() - 0.5) * 4, sy: my, tx: es, ty: esy - 2, t: -k * 0.12, life, w, team, arc: dm.hypot(es - mx, esy - my) * (w.arc ?? 0.1), gx: bx, gy: by, src });
      }
      audio.shot(w, ...this.posOf(src), gx, gy);
      return;
    }
    if (w.stick) { // a stick of bombs falling in a line across the target
      const a = this.isUnit(src) ? src.heading : 0;
      for (let k = 0; k < w.stick; k++) {
        const o = (k - (w.stick - 1) / 2) * 16, bx = gx + dm.cos(a) * o, by = gy + dm.sin(a) * o, [es, esy] = this.scr({ x: bx, y: by });
        this.shells.push({ x: 0, y: 0, sx: mx + (Math.random() - 0.5) * 6, sy: my, tx: es, ty: esy - 2, t: -k * 0.12, life: 0.7, w, team, arc: 0, gx: bx, gy: by, src });
      }
      audio.shot(w, ...this.posOf(src), gx, gy, 0.7);
      return;
    }
    if (w.kind === 'bullet') {
      this.tracers.push({ x0: mx, y0: my, x1: ts + (fx() - 0.5) * 4, y1: ty + (fx() - 0.5) * 3, t: 0, ...(bow && { arrow: true }) });
      if (this.isUnit(t) || t.type !== 'bridge') this.damage(t, (w.dmg[this.armourOf(t)] ?? 0) * (0.8 + Math.random() * 0.4), team, src); // bullets just chip timber: only blasts bring a bridge down
      this.puffs.push({ x: ts + (fx() - 0.5) * 4, y: ty, vx: (fx() - 0.5) * 10, vy: -6, t: 0, life: 0.25, c: '#d8c8a0', s: 1 });
      audio.shot(w, ...this.posOf(src), gx, gy, 0, bow);
      return;
    }
    const ex = gx + (Math.random() - 0.5) * 8, ey = gy + (Math.random() - 0.5) * 8, [es, esy] = this.scr({ x: ex, y: ey });
    const dist = dm.hypot(es - mx, esy - my);
    this.shells.push({ x: 0, y: 0, sx: mx, sy: my, tx: es, ty: esy - 3 - (tAir ? ALT : 0), alt: tAir ? ALT : 0, t: 0, life: dist / (w.speed ?? 280), w, team, arc: dist * (w.arc ?? 0.06), gx: ex, gy: ey, ...(bow && { arrow: this.isUnit(src) && src.type === 'rocket' ? 2 : 1 }), src });
    if (!bow) for (let i = 0; i < 4; i++) this.puffs.push({ x: mx, y: my, vx: (fx() - 0.5) * 12, vy: -4 - fx() * 4, t: 0, life: 0.7, c: '#8a8478', s: 2 });
    audio.shot(w, ...this.posOf(src), gx, gy, dist / (w.speed ?? 280), bow);
  }

  explode(gx: number, gy: number, w: Weapon, team: number, src: Unit | Bld, alt = 0, arrow?: 1 | 2) { // arrow: WILD WEST, Plains Nations arrows landing: they strike, with no blast
    const r = w.splash ?? 10, [sx, sy] = this.scr({ x: gx, y: gy });
    if (!arrow) this.blasts.push({ x: sx, y: sy - 3 - alt, t: 0, size: r * 0.8 });
    if (alt) { // an airburst: only aircraft are hurt
      const hit: Unit[] = [];
      this.near(gx, gy, r + 12, (u) => { if (u.def.air && this.hostile(team, u.team) && dm.hypot(u.x - gx, u.y - gy) - u.def.radius < r) hit.push(u); });
      for (const u of hit) this.damage(u, (w.dmg.air ?? 0), team, src);
      return;
    }
    if (arrow) audio.fx('n_hit', gx, gy); else audio.explosion(gx, gy, r / 10);
    if (!arrow) this.quake(Math.min(0.5, Math.max(w.dmg.veh, w.dmg.bld) / 400), sx, sy); // heavy guns kick the view, grenades and rockets barely
    const hit: Unit[] = [];
    this.near(gx, gy, r + 12, (u) => { if (!u.def.air && this.hostile(team, u.team) && dm.hypot(u.x - gx, u.y - gy) - u.def.radius < r) hit.push(u); });
    for (const u of hit) { u.flashAt = this.time; const d = dm.hypot(u.x - gx, u.y - gy) - u.def.radius; this.damage(u, (w.dmg[this.armourOf(u)] ?? 0) * (1 - (Math.max(0, d) / r) * 0.6), team, src); }
    for (const b of this.blds) if (b.max > 0 && (this.hostile(team, b.team) || (b.type === 'bridge' && b.team === 2)) && this.reach(gx, gy, b) < r * 0.5) { b.hitAt = this.time; this.damage(b, w.dmg.bld, team, src); } // (bridges belong to nobody: any blast can bring them down)
    if (w.clears) for (const b of this.blds) if (CAPTURE[b.type] && b.garrison > 0 && this.hostile(team, b.team) && this.reach(gx, gy, b) < r && Math.random() < 0.4) { b.garrison--; b.inside?.pop(); } // a grenade through the window
    if (!arrow) this.scorch(sx, sy, r * 0.6);
    this.knockTrees(gx, gy, r);
    if (r >= 14 && Math.random() < 0.1) this.ignite(gx, gy); // heavy shells and bombs can set the woods alight
    if (arrow) { for (let i = 0; i < 3; i++) this.puffs.push({ x: sx + (fx() - 0.5) * r, y: sy - 1, vx: (fx() - 0.5) * 8, vy: -4 - fx() * 4, t: 0, life: 0.4, c: arrow === 2 ? '#ff9a40' : '#a08a68', s: 1 }); return; } // a spurt of dust where they strike (or of flame)
    for (let i = 0; i < 8; i++) this.puffs.push({ x: sx, y: sy - 2, vx: (fx() - 0.5) * 50, vy: -20 - fx() * 30, t: 0, life: 0.6 + fx() * 0.4, c: fx() < 0.5 ? '#5a4a36' : '#3a3026', s: 1, g: 90 }); // flung earth
    for (let i = 0; i < 4; i++) this.puffs.push({ x: sx + (fx() - 0.5) * r, y: sy - 4, vx: (fx() - 0.5) * 6, vy: -5 - fx() * 5, t: 0, life: 1.5 + fx(), c: '#3a3634', s: 2 });
  }

  damage(t: Unit | Bld, amt: number, team: number, src: Unit | Bld) {
    if (!this.alive(t) || (!this.isUnit(t) && t.max <= 0)) return;
    if (src && this.isUnit(src)) amt *= 1 + src.rank * 0.1; // veterans hit harder...
    if (this.R.hit && this.hostile(0, team) && this.ais.some((a) => a.me === team)) amt *= this.R.hit; // (NIGHTMARE: the enemy computers hit harder)
    if (this.isUnit(t) && this.nations(t.team) && UNARMOURED[t.type]) amt *= UNARMOURED[t.type]; // (WILD WEST: no iron: the Nations' riders and herd aren't armour)
    if (this.isUnit(t)) {
      amt /= 1 + t.rank * 0.1; // ...and take hits better
      if (t.fallBack) amt *= 0.75; // running for home: harder to hit
      if (t.def.vehicle && !t.def.air && src && !t.fallBack) { // armour is thinnest at the side and back (not counted on a unit running home: it has turned its back on purpose)
        const [sx, sy] = this.posOf(src), off = Math.abs(angDiff(t.heading, dm.atan2(sy - t.y, sx - t.x)));
        if (off > Math.PI / 3) {
          amt *= off > (2 * Math.PI) / 3 ? 1.5 : 1.25;
          if (team === 0) this.stats.flanks++;
          if (this.time - t.flankT > 1.5) { t.flankT = this.time; this.words.push({ x: t.x, y: t.y, t: 0, s: off > (2 * Math.PI) / 3 ? 'REAR HIT' : 'FLANKED' }); }
        }
      }
    }
    if (this.friendly(t.team) && this.hostile(team, t.team)) this.ping(...this.posOf(t), amt, src && this.alive(src) ? this.posOf(src) : undefined);
    const victim = this.ais.find((a) => a.me === t.team); if (victim) { victim.grudge[team] = (victim.grudge[team] ?? 0) + amt; if (this.isUnit(src) && src.def.air) victim.airHit(); } // remembered when it picks a target; air raids noticed at once
    if (!this.isUnit(t) && this.fort.has(t)) amt *= 0.75; // a fortified line shrugs off a quarter
    if (this.isUnit(t)) t.hitAt = this.time;
    if (this.isUnit(t) && t.riders.length && amt > 0) { const rs = [...t.riders]; for (const r of rs) this.dismount(r); for (const r of rs) this.damage(r, amt * 0.35, team, src); } // riders are exposed: a hit hurts them and knocks them off
    if (src && this.isUnit(src) && this.hostile(src.team, t.team)) { // experience: the damage that landed (half for buildings)
      const before = src.rank; src.xp += Math.min(amt, Math.max(0, t.hp)) * (this.isUnit(t) ? 1 : 0.5);
      if (src.rank > before && src.team === 0) { const st = this.stats; if (before === 0) st.vets++; if (src.rank === 3) st.elites++; }
      if (src.rank > before && src.team === 0 && this.chatter('promoted')) this.bark = { who: src.def.name, line: ['Promoted!', 'Veteran now.', 'Elite!'][src.rank - 1], t: 2, pri: 0 }; // (chatter: in a big fight promotions come in strings)
    }
    t.hp -= amt;
    if (src && this.nations(src.team) && src.type === 'rocket' && (!this.isUnit(t) || t.def.vehicle)) t.burn = this.time + BURN_T; // (WILD WEST: a fire arrow sets wagons, balloons and buildings burning)
    if (t.team === 0 && this.time - (this.isUnit(t) ? this.alertT : this.alertB) > 25) { // tell the player when they're hit, now and then (the base has its own clock: a skirmish's warning used to hold back the base's until a building had already fallen)
      if (this.isUnit(t)) this.alertT = this.time; else this.alertB = this.time;
      this.warn(this.isUnit(t) ? 'Our units are under attack!' : 'Our base is under attack!', this.posOf(t));
    }
    if (this.isUnit(t)) {
      if (!t.target && !t.fallBack && !t.scouting && t.def.weapon && this.alive(src) && (!t.goal || t.amove)) t.target = src; // shoot back, unless you ordered it away
      if (t.hp <= 0 && this.R.auto && this.sides.includes(t.team)) { // (AUTOPILOT: points come from the fighting, to the troops that made the kill (not a call-in, which would pay for the next one) and to the side that lost it, so whoever is behind still gets help)
        const v = this.costOf(t.type, t.team) * POINT_SHARE;
        if (this.sides.includes(team) && this.hostile(team, t.team) && src && this.isUnit(src)) this.points[team] += v;
        this.points[t.team] += v;
      }
      if (t.hp <= 0) { if (team === 0 && this.hostile(0, t.team)) this.tallyKill(t, src); this.killUnit(t); }
    } else if (t.hp <= 0 && t.dying < 0) {
      t.dying = 0; t.hp = 0;
      this.razedBy(t, team);
      if (t === this.selBld) this.selBld = null;
      if (t.team === 0) this.bark = { who: 'Base', line: `We've lost the ${t.name}!`, t: 3 };
      else if (team === 0) this.bark = { who: 'Field report', line: `Enemy ${t.name} destroyed.`, t: 3 }; // only what your side destroyed: every building falling anywhere was reported, even out in the fog
    }
  }

  // A building brought down by a side: yours count (enemy buildings razed, bridges blown, Field Commands felled)
  razedBy(b: Bld, team: number) {
    if (team !== 0) return;
    const st = this.stats; if (b.type === 'bridge') st.bridges++; else if (this.hostile(0, b.team)) { st.razed[0]++; if (b.type === 'fieldCommand') st.hearts++; }
  }
  // One of yours destroyed an enemy: by what, and the battle's best unit so far
  tallyKill(t: Unit, src: Unit | Bld | null) {
    if (t.mother) return; // (a drone: a Hive makes them back endlessly, so they'd farm kills)
    const st = this.stats; st.slain[t.type] = (st.slain[t.type] ?? 0) + 1;
    const by = src && this.isUnit(src) && src.mother ? src.mother : src; if (!by) return; // (a drone's kill is its truck's or hive's)
    st.kills[by.type] = (st.kills[by.type] ?? 0) + 1;
    if (this.isUnit(by) && ++by.kills >= st.mvp.kills) st.mvp = { type: by.type, kills: by.kills, rank: by.rank, id: by.id };
  }
  // Every 5 seconds: the peaks, your worst moment, and every 30 seconds a point on the battle report's chart
  sampleAt = 0; mapArea = 0;
  sampleStats() {
    const st = this.stats, val = new Map<number, number>(); let army = 0;
    for (const u of this.units) if (u.hp > 0 && !u.mother && u.def.weapon && u.type !== 'builder' && this.sides.includes(u.team)) { val.set(u.team, (val.get(u.team) ?? 0) + this.costOf(u.type, u.team)); if (u.team === 0) army++; }
    const land = (t: number) => ((this.territory.area.get(t) ?? 0) / this.playable()) * 100; // (a share of the whole map, not of the land claimed so far)
    const foes = this.sides.filter((t) => this.hostile(0, t) && !this.out.has(t)), mine = val.get(0) ?? 0, theirs = Math.max(0, ...foes.map((t) => val.get(t) ?? 0));
    st.peakArmy = Math.max(st.peakArmy, army); st.peakLand = Math.max(st.peakLand, Math.round(land(0))); st.peakHubs = Math.max(st.peakHubs, this.hubs(0));
    if (st.time > 300 && theirs > 3000) st.low = Math.min(st.low, Math.round((mine / theirs) * 100) / 100);
    if (st.chart.length <= Math.floor(st.time / 30)) st.chart.push([Math.round(st.time), Math.round(mine), Math.round(theirs), Math.round(land(0) * 10) / 10, Math.round(Math.max(0, ...foes.map(land)) * 10) / 10]);
  }
  killUnit(u: Unit) {
    this.drop(u);
    if (u.type === 'drone') { const [sx, sy] = this.scr(u); this.blasts.push({ x: sx, y: sy - ALT, t: 0, size: 5 }); for (let i = 0; i < 4; i++) this.puffs.push({ x: sx, y: sy - ALT, vx: (fx() - 0.5) * 30, vy: -10 - fx() * 10, t: 0, life: 0.6, c: '#3a3a3e', s: 1, g: 90 }); return; } // a drone: a pop in the air and some falling bits, nothing more
    if (WEST) { this.carrion.push({ x: u.x, y: u.y, t: this.time }); if (this.carrion.length > 60) this.carrion.shift(); } // (WILD WEST: the vultures come)
    if (u.team === 0 && u.rank >= 2 && (!this.bark || this.bark.t < 1) && this.chatter('veteranLost')) this.bark = { who: 'Command', line: u.rank === 3 ? 'We lost an elite crew.' : 'We lost a veteran.', t: 2.5 };
    if (u.team !== 2) this.stats.lost[u.team]++; if (u.team === 0) this.stats.fell[u.type] = (this.stats.fell[u.type] ?? 0) + 1;
    for (const d of this.divisions) if (d) { d.units = d.units.filter((o) => o !== u); d.fresh = d.fresh.filter((o) => o !== u); d.companies = (d.companies ?? []).map((c) => c.filter((o) => o !== u)).filter((c) => c.length); }
    const [sx, sy] = this.scr(u);
    if (!u.def.vehicle) { // he falls where he stood, in a puff of dust, and lies there a while
      for (let i = 0; i < 3; i++) this.puffs.push({ x: sx, y: sy - 2, vx: (fx() - 0.5) * 10, vy: -4 - fx() * 4, t: 0, life: 0.8, c: '#8a8070', s: 1 });
      if (!u.ride) { this.bodies.push({ x: sx, y: sy, s: this.fallenOf(facing(this.looks[u.type + u.team].body, u.heading + YAW)), t: 0, k: u.type + u.team, h: u.heading }); if (this.bodies.length > 200) this.bodies.shift(); }
      return;
    }
    this.blasts.push({ x: sx, y: sy - 4, t: 0, size: 14 });
    this.leaveScrap(u.x, u.y, (this.catalog(u.team)[u.type]?.cost ?? 600) * 0.4, 0);
    audio.explosion(u.x, u.y, 2.2);
    this.quake(Math.min(1, u.def.radius / 22 + 0.15), sx, sy);
    for (let i = 0; i < 14; i++) this.puffs.push({ x: sx, y: sy - 4, vx: (fx() - 0.5) * 70, vy: -30 - fx() * 40, t: 0, life: 0.8 + fx() * 0.5, c: ['#3a3a3e', '#5a5e64', '#2a2a2a', '#7a5a3a'][i % 4], s: 1, g: 90 });
    this.wreck(u.type + u.team, u.heading, sx, sy);
    this.fires.push({ x: sx, y: sy - 4, t: 9, s: 8 });
  }

  // the burnt-out hull stays behind, pressed into the ground (key: the unit's look; only ever drawn)
  wreck(key: string, heading: number, sx: number, sy: number) {
    const look = this.looks[key], spr = facing(look.body, heading + YAW);
    const c = document.createElement('canvas'); c.width = spr.img.width; c.height = spr.img.height;
    const cx2 = c.getContext('2d')!; cx2.drawImage(spr.img, 0, 0);
    cx2.globalCompositeOperation = 'source-atop'; cx2.fillStyle = 'rgba(28,22,18,0.78)'; cx2.fillRect(0, 0, c.width, c.height);
    this.scorch(sx, sy, 9);
    this.terrain.stamp(Math.round(sx), Math.round(sy), (ctx, x, y) => ctx.drawImage(c, Math.round(x - spr.ax), Math.round(y - spr.ay)));
  }

  // The building is gone: scorched rubble where it stood, and the ground is free again.
  // ---- orbital strikes (from the uplink) ----
  strikes: { team: number; sx: number; sy: number; tx: number; ty: number; t: number; dur: number; done?: boolean; emp?: boolean }[] = []; // emp: an EMP pulse, not a strike
  launch(b: Bld, tx: number, ty: number) {
    if (!CHARGE[b.type] || (b.timer ?? 0) < CHARGE[b.type]) return false;
    b.timer = 0;
    if (b.team === 0) { if (b.type === 'empCannon') this.stats.pulses++; else this.stats.strikes++; }
    const sx = (b.cx + 1) * CELL, sy = (b.cy + 1) * CELL, emp = b.type === 'empCannon';
    if (emp && this.nations(b.team)) { // WILD WEST: the Nations' Stampede Grounds drive a herd down the line to the mark and on past it
      const d = dm.hypot(tx - sx, ty - sy) || 1;
      this.stampedes.push({ team: b.team, x0: sx, y0: sy, dx: (tx - sx) / d, dy: (ty - sy) / d, len: d + STAMPEDE_RUN * CELL, s: 0 });
      audio.fx('reinforce', sx, sy);
      if (this.hostile(0, b.team)) this.warn('STAMPEDE! A herd is coming: get behind a wall or get out of its way!', [tx, ty]);
      else { this.bark = { who: b.name, line: 'The herd is running. Let them have it.', t: 3 }; this.alertAt = [tx, ty]; }
      return true;
    }
    this.strikes.push({ team: b.team, sx, sy, tx, ty, t: 0, dur: Math.max(emp ? 4 : 6, dm.hypot(tx - sx, ty - sy) / (emp ? 480 : 320)), emp });
    audio.explosion(sx, sy, emp ? 1 : 1.6);
    if (this.hostile(0, b.team)) this.warn(emp ? 'EMP PULSE INBOUND!' : 'ORBITAL STRIKE INBOUND!', [tx, ty]);
    else this.bark = { who: b.name, line: emp ? 'Pulse away. Their machines go dark in a moment.' : 'Strike called down from orbit.', t: 3 };
    return true;
  }
  updateStrikes(dt: number) {
    // the uplink charges, flak towers under radar reload their interceptor (slower on low power)
    for (const b of this.blds) {
      if (b.rise < 1 || b.dying >= 0 || b.team === 2) continue;
      const rate = (b.team === MARAUDER ? 1 : this.powerEff(b.team));
      if (b.type === 'uplink') { // charges only while one side holds it; a new holder starts from nothing
        if (b.team === 0) this.stats.uplinkT += dt; // (HOLD THE CITADEL's clock)
        if (b.holder !== b.team) { b.holder = b.team; b.timer = 0; }
        const before = b.timer ?? 0; b.timer = Math.min(UPLINK_TIME, before + dt);
        const who = this.friendly(b.team) ? 'Our' : 'The enemy';
        if (before < UPLINK_TIME - 60 && b.timer >= UPLINK_TIME - 60) this.warn(`${who} uplink will be charged in one minute.`, this.posOf(b));
        if (before < UPLINK_TIME && b.timer >= UPLINK_TIME) { this.warn(`${who} uplink is charged: an orbital strike is ready!`, this.posOf(b)); this.banner = { title: 'ORBITAL STRIKE READY', sub: (this.friendly(b.team) ? 'SELECT THE UPLINK AND RIGHT-CLICK A TARGET' : 'TAKE THE UPLINK OR GET UNDER AN INTERCEPTOR'), t: 4, c: C.bad }; }
      }
      if (b.type === 'empCannon') { const before = b.timer ?? 0; b.timer = Math.min(CHARGE.empCannon, before + dt * rate); if (before < CHARGE.empCannon && b.timer >= CHARGE.empCannon && b.team === 0) { if (this.nations(0)) { this.warn('The herd is ready: select the Stampede Grounds and right-click where to run them.', this.posOf(b)); this.banner = { title: 'STAMPEDE READY', sub: 'SELECT THE STAMPEDE GROUNDS, THEN RIGHT-CLICK WHERE TO RUN THE HERD', t: 4, c: C.gold }; } else this.warn('Our EMP Cannon is charged: select it and right-click a target.', this.posOf(b)); } }
      if (b.type === 'flakTower' && b.rise >= 1 && this.onRadar(b.team, ...this.posOf(b))) { b.ammo = b.ammo ?? 0; if (b.ammo < 1) { b.timer = (b.timer ?? 0) + dt * rate; if (b.timer >= INTERCEPT_RELOAD) { b.timer = 0; b.ammo++; } } }
    }
    for (const m of this.strikes) {
      if (!m.emp && m.t < m.dur - 1.2 && m.t + dt >= m.dur - 1.2) audio.fx('orbital', m.tx, m.ty); // (its rumble swells to a peak as it lands)
      m.t += dt;
      const f = Math.min(1, m.t / m.dur), [px, py] = this.strikePos(m);
      if (fx() < dt * 30) this.puffs.push({ x: px, y: py + 2, vx: (fx() - 0.5) * 3, vy: 1, t: 0, life: m.emp ? 0.6 : 1.4, c: m.emp ? (fx() < 0.5 ? '#a8e8ff' : '#e8fcff') : fx() < 0.5 ? '#c8c4bc' : '#9a968e', s: 2 });
      // a flak tower under radar near the target has a go with its interceptor once it starts coming down
      if (f > 0.7 && !m.done) {
        const guard = this.blds.find((b) => b.type === 'flakTower' && this.hostile(m.team, b.team) && b.rise >= 1 && b.dying < 0 && !((b.stun ?? 0) > this.time) && (b.ammo ?? 0) > 0 && dm.hypot((b.cx + 0.5) * CELL - m.tx, (b.cy + 0.5) * CELL - m.ty) < INTERCEPT_RANGE * CELL && this.onRadar(b.team, ...this.posOf(b)));
        if (guard) {
          guard.ammo!--; m.done = true;
          const [gx, gy] = this.scr({ x: (guard.cx + 1) * CELL, y: (guard.cy + 1) * CELL });
          this.tracers.push({ x0: gx, y0: gy - 20, x1: px, y1: py, t: 0 });
          for (let i = 0; i < 4; i++) this.blasts.push({ x: px + (fx() - 0.5) * 16, y: py + (fx() - 0.5) * 10, t: -i * 0.08, size: 14 });
          audio.explosion(m.tx, m.ty, 2);
          audio.fx('intercept', m.tx, m.ty);
          if (guard.team === 0) this.bark = { who: 'Flak Tower', line: m.emp ? 'EMP pulse shot down!' : 'Orbital strike destroyed in flight!', t: 3 };
          else this.bark = { who: m.emp ? 'EMP Cannon' : 'Orbital Uplink', line: m.emp ? 'Our pulse was shot down.' : 'Our strike was intercepted.', t: 3 };
        }
      }
      if (f >= 1 && !m.done) { m.done = true; if (m.emp) this.pulse(m.tx, m.ty); else this.detonate(m.tx, m.ty, m.team); }
    }
    this.strikes = this.strikes.filter((m) => !m.done);
  }
  strikePos(m: { sx: number; sy: number; tx: number; ty: number; t: number; dur: number }): [number, number] {
    const f = Math.min(1, m.t / m.dur), [ax, ay] = toScreen(m.sx, m.sy), [bx, by] = toScreen(m.tx, m.ty);
    return [ax + (bx - ax) * f, ay + (by - ay) * f - dm.sin(f * Math.PI) * Math.min(700, dm.hypot(bx - ax, by - ay) * 0.5)];
  }
  // An orbital strike lands: everything within five cells is hurt, friend or foe.
  detonate(gx: number, gy: number, team = -1) { // team: whose strike it was (what it destroys is theirs)
    const R = 5 * CELL, [sx, sy] = this.scr({ x: gx, y: gy });
    for (let i = 0; i < 18; i++) this.blasts.push({ x: sx + (fx() - 0.5) * 110, y: sy - fx() * 70, t: -fx() * 0.6, size: 16 + fx() * 16 });
    this.quake(1.6, sx, sy); audio.explosion(gx, gy, 3);
    const hit: Unit[] = [];
    this.near(gx, gy, R + 30, (u) => { if (dm.hypot(u.x - gx, u.y - gy) < R) hit.push(u); });
    for (const u of hit) if (this.alive(u)) { u.hp -= 800 * (1 - dm.hypot(u.x - gx, u.y - gy) / R * 0.5); if (u.hp <= 0) { if (team === 0 && this.hostile(0, u.team)) this.tallyKill(u, null); this.killUnit(u); } }
    for (const o of [...this.blds]) if (o.max > 0 && o.dying < 0 && this.reach(gx, gy, o) < R) { o.hp -= 2600; if (o.hp <= 0) { o.hp = 0; o.dying = 0; this.razedBy(o, team); } }
    this.scorch(sx, sy, 50); this.knockTrees(gx, gy, R + 20);
    for (let i = 0; i < 5; i++) this.fires.push({ x: sx + (fx() - 0.5) * 80, y: sy + (fx() - 0.5) * 40, t: 20 + fx() * 20, s: 10 });
  }
  // An EMP pulse lands: every machine within EMP_R squares, friend or foe, stops dead for EMP_STUN seconds (no damage)
  pulse(gx: number, gy: number) {
    const R = EMP_R * CELL, [sx, sy] = this.scr({ x: gx, y: gy }), until = this.time + EMP_STUN;
    for (let k = 0; k < 64; k++) { const a = (k / 64) * TAU, sp = 90 + fx() * 40; this.puffs.push({ x: sx, y: sy - 4, vx: dm.cos(a) * sp, vy: dm.sin(a) * sp * SQ, t: 0, life: 0.9, c: k % 3 ? '#a8e8ff' : '#ffffff', s: 2 }); } // a ring of light rushing out
    for (let i = 0; i < 6; i++) this.blasts.push({ x: sx + (fx() - 0.5) * 30, y: sy - fx() * 20, t: -i * 0.05, size: 10 });
    this.quake(0.6, sx, sy); audio.explosion(gx, gy, 1.2);
    this.near(gx, gy, R + 30, (u) => { if ((u.def.vehicle || u.def.air) && dm.hypot(u.x - gx, u.y - gy) < R) { u.stun = until; u.target = null; } });
    for (const o of this.blds) if (o.dying < 0 && o.rise >= 1 && (DEFENCE[o.type] || o.type === 'radar') && this.reach(gx, gy, o) < R) { o.stun = until; o.target = null; }
  }
  // A destroyed Fusion Reactor goes up in a blast that hurts everyone nearby, friend or foe.
  meltdown(gx: number, gy: number) {
    const R = 5 * CELL, [sx, sy] = this.scr({ x: gx, y: gy });
    for (let i = 0; i < 10; i++) this.blasts.push({ x: sx + (fx() - 0.5) * 60, y: sy - fx() * 40, t: -fx() * 0.4, size: 14 + fx() * 12 });
    this.quake(1.2, sx, sy); audio.explosion(gx, gy, 3);
    const hit: Unit[] = [];
    this.near(gx, gy, R, (u) => { if (dm.hypot(u.x - gx, u.y - gy) < R) hit.push(u); });
    for (const u of hit) if (this.alive(u)) { u.hp -= 450 * (1 - dm.hypot(u.x - gx, u.y - gy) / R * 0.5); if (u.hp <= 0) this.killUnit(u); }
    for (const o of [...this.blds]) if (o.max > 0 && o.dying < 0 && this.reach(gx, gy, o) < R) { o.hp -= 700; if (o.hp <= 0) { o.hp = 0; o.dying = 0; } }
    this.scorch(sx, sy, 30); this.knockTrees(gx, gy, R);
  }
  // ---- things worth grabbing out on the map ----
  crates: { x: number; y: number }[] = []; claimT = 0; crateT = 75;
  // Supply crates fall in symmetric sets on open ground; whoever touches one first gets $800.
  // The first few fall round the middle, the same distance from every base: a race from the start.
  dropCrates(mid = false) {
    const t = this.terrain;
    if (this.crates.length > 6 * t.orbit([0, 0]).length) return;
    for (let k = 0; k < 60; k++) {
      const a0 = Math.random() * Math.PI * 2, r0 = 18 + Math.random() * 22; // round the citadel's moat
      const x = mid ? Math.round(N / 2 + dm.cos(a0) * r0) : 6 + Math.floor(Math.random() * (N - 12)), y = mid ? Math.round(N / 2 + dm.sin(a0) * r0) : 6 + Math.floor(Math.random() * (N - 12)), set = t.orbit([x, y]);
      if (set.some(([a, b]) => !t.open(a, b, false) || t.type[t.idx(a, b)] > T.DIRT || !t.driveable()[t.idx(a, b)] || t.bases.some(([bx, by]) => dm.hypot(bx - a, by - b) < 25))) continue;
      for (const [a, b] of set) this.crates.push({ x: (a + 0.5) * CELL, y: (b + 0.5) * CELL });
      return;
    }
  }
  claimAndCollect() {
    // a supply drop's abandoned machine is claimed by the first side to roll up beside it, repaired to sixty per cent
    for (const d of this.units) {
      if (d.team !== 2 || !d.def.weapon) continue;
      let by: Unit | null = null;
      this.near(d.x, d.y, 30, (o) => { if (o.team !== 2 && !o.def.air && dm.hypot(o.x - d.x, o.y - d.y) < 26) { by = o; return true; } });
      if (!by) continue;
      const who = (by as Unit).team;
      d.team = who; d.hp = d.def.hp * 0.6; d.turret = null; this.teamsOk = false;
      if (who === 0) { this.bark = { who: d.def.name, line: 'Abandoned machine claimed. Back in the fight.', t: 3 }; this.stats.drops++; }
    }
    // crates: first come, first paid
    this.crates = this.crates.filter((c) => {
      let by: Unit | null = null;
      this.near(c.x, c.y, 24, (o) => { if (o.team !== 2 && !o.def.air && o.type !== 'builder' && dm.hypot(o.x - c.x, o.y - c.y) < 18) { by = o; return true; } });
      if (!by) return true;
      const who = (by as Unit).team;
      this.prods[who].credits += 800;
      if (who === 0) this.stats.crates++;
      if (who === 0) { this.bark = { who: 'Supply crate', line: '+$800', t: 2 }; audio.fx('crate', c.x, c.y); }
      const [sx, sy] = this.scr(c);
      for (let i = 0; i < 6; i++) this.puffs.push({ x: sx + (fx() - 0.5) * 8, y: sy - 4, vx: (fx() - 0.5) * 12, vy: -12, t: 0, life: 0.6, c: '#ffd040', s: 1 });
      return false;
    });
  }
  // Wrecks are worth salvaging: scrap is left on the ground around them for salvagers to collect.
  leaveScrap(gx: number, gy: number, worth: number, r: number) {
    const t = this.terrain, cx0 = t.cellOf(gx), cy0 = t.cellOf(gy), cells: number[] = [];
    for (let y = cy0 - r; y <= cy0 + r; y++) for (let x = cx0 - r; x <= cx0 + r; x++) if (t.inside(x, y) && t.type[t.idx(x, y)] !== T.WATER && t.type[t.idx(x, y)] !== T.ROCK) cells.push(t.idx(x, y));
    for (const i of cells) t.scrap[i] += worth / cells.length;
  }
  collapse(b: Bld) {
    this.dropBld(b);
    if (b.type === 'bridge') { this.breakBridge(b); return; }
    if (b.type === 'reactor') this.meltdown((b.cx + 1.5) * CELL, (b.cy + 1.5) * CELL);
    const boom = BOOM[b.type]; // fuel goes up, and can set off what's next to them
    if (boom) this.blowUp((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL, boom[0], boom[1]);
    if (DEF[b.type]) this.leaveScrap((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL, DEF[b.type].cost * 0.3, Math.ceil(Math.max(b.w, b.h) / 2));
    if (b.team === 0 && b.max > 0 && b.type !== 'wall') this.stats.bldsLost++;
    this.clearSpot(b); // (its squares free again, and a derrick's oil)
    this.terrain.changed(b.cx, b.cy, b.cx + b.w - 1, b.cy + b.h - 1);
    this.rubble(b.cx, b.cy, b.w, b.h);
    for (let i = 0; i < b.w * b.h; i++) { const [sx, sy] = toScreen((b.cx + fx() * b.w) * CELL, (b.cy + fx() * b.h) * CELL); this.fires.push({ x: sx, y: sy, t: 10 + fx() * 8, s: 10 }); }
    const [sx, sy] = toScreen((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL);
    this.blasts.push({ x: sx, y: sy - 8, t: 0, size: 10 + b.w * 5 });
    audio.collapse((b.cx + 1) * CELL, (b.cy + 1) * CELL, b.team === 0, this.nations(b.team));
    this.quake(0.6, sx, sy);
  }

  rubble(cx: number, cy: number, w: number, h: number) { // scorched rubble pressed into the ground (only ever drawn)
    const DEB = ['#2a2622', '#3a3430', '#5a5048', '#6a6258', '#1a1816', '#7a5a3a'];
    for (let gy = cy * CELL; gy < (cy + h) * CELL; gy++) for (let gx = cx * CELL; gx < (cx + w) * CELL; gx++) {
      if (fx() < 0.25) continue;
      const [sx, sy] = toScreen(gx, gy), lift = this.terrain.lift(gx, gy);
      const c = DEB[(fx() * DEB.length) | 0];
      this.terrain.stamp(Math.round(sx), Math.round(sy - lift), (ctx, x, y) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), 1, 1); });
    }
  }
  // A soldier's sprite tipped over onto the ground and darkened: how he lies where he fell (made once per facing).
  lying = new WeakMap<Sprite, Sprite>();
  facingOf(key: string, heading: number) { return facing(this.looks[key].body, heading + YAW); }
  fallenOf(s: Sprite) {
    let f = this.lying.get(s);
    if (!f) {
      const w = s.img.width, h = s.img.height, c = document.createElement('canvas'); c.width = h; c.height = w;
      const x = c.getContext('2d')!; x.translate(h, 0); x.rotate(Math.PI / 2); x.drawImage(s.img, 0, 0); // a quarter turn: feet stay put, head to the right
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = 'rgba(30,24,20,0.35)'; x.fillRect(0, 0, h, w);
      const px = x.getImageData(0, 0, h, w).data; let x0 = h, y0 = w, x1 = 0, y1 = 0; // trimmed to the figure itself: hundreds lie about in a big battle
      for (let i = 3; i < px.length; i += 4) if (px[i]) { const X = (i >> 2) % h, Y = Math.floor((i >> 2) / h); x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }
      const t = document.createElement('canvas'); t.width = Math.max(1, x1 - x0 + 1); t.height = Math.max(1, y1 - y0 + 1); t.getContext('2d')!.drawImage(c, -x0, -y0);
      const ax = h - s.ay + 4 - x0, ay = s.ax - y0; f = { img: t, ax, ay, shadow: t, sx: ax, sy: ay, top: ay }; // (anchored mid-body, so he lies across the spot he stood on)
      this.lying.set(s, f);
    }
    return f;
  }
  // Shake the view, less the further from the middle of it (sx, sy: map screen point): a blast across the map
  // never shakes your screen, a big one is felt from further off. Never adds up: a busy battle stays readable.
  quake(amt: number, sx: number, sy: number) {
    const d = dm.hypot(sx - this.vx - this.FW / 2, sy - this.vy - this.FH / 2), reach = Math.max(this.FW, this.FH) * (0.5 + amt * 0.6);
    this.shakeAt = Math.max(this.shakeAt, amt * Math.max(0, 1 - d / reach));
  }
  // A blackened crater pressed into the ground.
  // A blast's scorch on the ground: one of a few ragged marks for its size, drawn once each (a big battle has thousands of blasts)
  scorches = new Map<string, HTMLCanvasElement>();
  scorch(sx: number, sy: number, r: number) {
    const key = r + ':' + Math.floor(fx() * 6), w = Math.ceil(r * 1.3);
    let c = this.scorches.get(key);
    if (!c) {
      c = document.createElement('canvas'); c.width = w * 2 + 1; c.height = r * 2 + 1;
      const g = c.getContext('2d')!;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r * 1.3; dx <= r * 1.3; dx++) {
        const d = dm.hypot(dx / 1.3, dy) / r + (fx() - 0.5) * 0.3;
        if (d > 1) continue;
        g.fillStyle = d < 0.45 ? 'rgba(20,16,12,0.55)' : d > 0.8 && fx() < 0.3 ? 'rgba(120,100,70,0.35)' : 'rgba(30,24,18,0.3)';
        g.fillRect(Math.round(w + dx), Math.round(r + dy), 1, 1);
      }
      this.scorches.set(key, c);
    }
    this.terrain.stamp(Math.round(sx), Math.round(sy), (ctx, x, y) => ctx.drawImage(c, Math.round(x) - w, Math.round(y) - r), w + 1);
  }

  // Blasts topple nearby trees, falling away from the explosion.
  // Clear a building site of trees: they topple.
  fell(b: Bld) {
    for (let r = b.cy - 1; r <= b.cy + b.h; r++) for (const tr of this.trees[r] ?? []) {
      if (tr.fall >= 0 || tr.x < b.cx * CELL - 4 || tr.x > (b.cx + b.w) * CELL + 4 || tr.y < b.cy * CELL - 4 || tr.y > (b.cy + b.h) * CELL + 4) continue;
      this.treeFalls(tr); tr.dir = Math.floor(fx() * 4);
      audio.fx('tree', tr.x, tr.y);
    }
  }
  knockTrees(gx: number, gy: number, r: number) {
    const row = Math.floor(gy / CELL);
    for (let rr = row - 1; rr <= row + 1; rr++) for (const tr of this.trees[rr] ?? []) {
      if (tr.fall >= 0 || dm.hypot(tr.x - gx, tr.y - gy) > r) continue;
      this.treeFalls(tr); tr.dir = ((Math.round(dm.atan2(tr.y - gy, tr.x - gx) / (Math.PI / 2)) % 4) + 4) % 4;
      audio.fx('tree', tr.x, tr.y);
    }
  }

  emptyGarrison(b: Bld) {
    const ox = (b.cx + b.w / 2) * CELL, oy = (b.cy + b.h + 0.7) * CELL;
    const inside = b.inside ?? [];
    for (let i = 0; i < b.garrison; i++) { const s = inside[i], u = this.addUnit(s && this.unitDef(s.type, b.team) ? s.type : 'rifle', b.team, ox - 6 + i * 6, oy); if (s && u.type === s.type) { u.hp = Math.min(u.def.hp, s.hp); u.xp = s.xp; u.kills = s.kills; } u.heading = u.tHead = Math.PI / 2; } // (from a save made before who was inside was kept: riflemen)
    b.garrison = 0; b.inside = []; audio.click();
    this.bark = { who: b.name, line: 'Everybody out.', t: 2 };
  }

  // Damaged buildings smoke, badly damaged ones burn; health shows on anything hurt.
  drawDamage(vx: number, vy: number) { // (through a batch of its own: in a big battle thousands are hurt at once)
    const ctx = this.ctx;
    for (const b of this.blds) {
      if (b.max <= 0 || b.dying >= 0) continue;
      const f = b.hp / b.max, [sx, sy] = toScreen((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL), x = Math.round(sx - vx), y = Math.round(sy - vy);
      if (x < -60 || x > this.FW + 60 || y < -80 || y > this.FH + 40) continue;
      if (f < 0.6 && fx() < 0.15) this.puffs.push({ x: sx + (fx() - 0.5) * b.w * 14, y: sy - 14, vx: 2, vy: -6, t: 0, life: 2, c: f < 0.3 ? '#2a2826' : '#5a5650', s: 2 });
      if (f < 0.3 && fx() < 0.3) this.puffs.push({ x: sx + (fx() - 0.5) * b.w * 10, y: sy - 10, vx: 0, vy: -10, t: 0, life: 0.3, c: '#ff9a30', s: 1 });
      if ((f < 1 || b === this.selBld) && (b.team === 0 || this.seenAt(sx, sy))) bar(ctx, x - 12 * b.w, y - 26 - b.h * 6, 24 * b.w, f);
    }
    for (const u of this.units) {
      if (u.selected || u.hp >= u.def.hp || u.mother) continue; // (a drone's too small for one)
      const [sx, sy] = this.scr(u), x = Math.round(sx - vx), y = Math.round(sy - vy), r = u.def.radius + 2;
      if (x < -20 || x > this.FW + 20 || y < -20 || y > this.FH + 20) continue;
      bar(ctx, x - r + 1, y - (u.def.vehicle ? r + 10 : 15), r * 2 - 1, u.hp / u.def.hp);
    }
  }

  // ---- fog of war ----
  sees(x: number, y: number) { const t = this.terrain, cx = t.cellOf(x), cy = t.cellOf(y); return t.inside(cx, cy) && this.vis[t.idx(cx, cy)] === 2; }
  bldSight(b: Bld) { return b.rise < 1 ? Math.min(2, this.sightOf(b.type)) : this.sightOf(b.type, b.garrison); } // a site under construction sees only its own ground: a radar sees nothing until it stands
  sightOf(type: string, garrison = 0) { const s = type === 'bunker' ? (garrison ? 6 : 0) : SIGHT[type] ?? 5; return Math.min(24, Math.round(s * SIGHT_SCALE)); } // a little wider than the table, for everyone; nothing sees past 24
  fogAt = new Uint32Array(N * N); fogWide = new Uint8Array(N * N); fogMark = 0;
  updateFog() {
    const v = this.vis, t = this.terrain, lit = this.lit, inside = insideMask();
    if (this.litOf === v) for (const i of lit) v[i] = 1; // what was in sight is now only seen before (just the squares lit last time: going over the whole map four times a second was a tenth of a match)
    else for (let i = 0; i < v.length; i++) if (v[i] === 2) v[i] = 1;
    lit.length = 0; this.litOf = v;
    let explored = false; // new ground uncovered? only then do the fog pictures need redrawing
    // a crowd standing on one square lights the same circles: each square's widest so far this time (with this look's number) is enough
    const mark = ++this.fogMark, at = this.fogAt, wide = this.fogWide;
    const reveal = (x: number, y: number, r: number) => {
      const cx = t.cellOf(x), cy = t.cellOf(y);
      if (cx >= 0 && cy >= 0 && cx < N && cy < N) { const c = cy * N + cx; if (at[c] === mark && wide[c] >= r) return; at[c] = mark; wide[c] = r; }
      const disc = (DISCS[r] ??= discOf(r));
      for (let k = 0; k < disc.length; k += 2) {
        const x = cx + disc[k], y = cy + disc[k + 1];
        if (x < 0 || y < 0 || x >= N || y >= N) continue;
        const i = y * N + x;
        if (!inside[i] || v[i] === 2) continue;
        if (v[i] === 0) { explored = true; const sn = this.seen; if (sn.x1 < 0) { sn.x0 = sn.x1 = x; sn.y0 = sn.y1 = y; } else { sn.x0 = Math.min(sn.x0, x); sn.x1 = Math.max(sn.x1, x); sn.y0 = Math.min(sn.y0, y); sn.y1 = Math.max(sn.y1, y); } }
        v[i] = 2; lit.push(i);
      }
    };
    for (const u of this.units) if (this.friendly(u.team)) reveal(u.x, u.y, Math.round(this.sightOf(u.type)));
    for (const b of this.blds) if (this.friendly(b.team) && b.dying < 0) { const r = this.bldSight(b); if (r) reveal((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL, Math.round(r)); }
    if (this.R.see) { if (v.includes(0)) explored = true; v.fill(2); this.litOf = null; Object.assign(this.seen, { x0: 0, y0: 0, x1: N - 1, y1: N - 1 }); } // (SANDBOX: no fog)
    for (const b of this.blds) if (!b.seen) for (let y = b.cy; y < b.cy + b.h && !b.seen; y++) for (let x = b.cx; x < b.cx + b.w; x++) if (v[t.idx(x, y)] === 2) { b.seen = true; break; }
    this.fogPictures(explored);
  }
  // what the fog's look needs after a fresh look round (explored: new ground uncovered). Only ever drawn.
  fogPictures(explored: boolean) {
    const t = this.terrain;
    if (explored) { // an enemy's border shows once you've seen the ground it runs over: redraw the cached borders if more of one is now seen
      let n = 0; for (const [team, seg] of this.territory.lines) if (!this.friendly(team)) for (let k = 0; k < seg.length; k += 6) if (this.vis[t.idx(t.cellOf((seg[k] + seg[k + 2]) / 2), t.cellOf((seg[k + 1] + seg[k + 3]) / 2))]) n++;
      if (n !== this.borderSeen) { this.borderSeen = n; this.borderVer++; }
    }
    if (!explored && this.fogMask.width === N && this.fogMini.width === MINI.s) return;
    this.buildFogMask();
    this.drawFogMini();
  }
  drawFogMini() { // the radar's fog: black where never seen (only ever drawn)
    const v = this.vis, t = this.terrain;
    const M = MINI.s, fm = this.fogMini;
    if (fm.width !== M) { fm.width = M; fm.height = M; }
    const fctx = fm.getContext('2d')!, img = fctx.createImageData(M, M), d = img.data;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const [gx, gy] = fromMini(x + 0.5, y + 0.5, M), cx = t.cellOf(gx), cy = t.cellOf(gy);
      const s = t.inside(cx, cy) ? v[t.idx(cx, cy)] : 0, k = (y * M + x) * 4;
      d[k] = 8; d[k + 1] = 9; d[k + 2] = 10; d[k + 3] = s === 0 ? 255 : 0;
    }
    fctx.putImageData(img, 0, 0);
  }
  // Fog on the map: one small image (a pixel per cell) of where you've never been, blurred so its
  // edges are soft and round, then stretched over the turned map. Explored ground stays clear.
  fogMask = document.createElement('canvas');
  buildFogMask() {
    const m = this.fogMask, v = this.vis;
    if (m.width !== N) { m.width = N; m.height = N; }
    const a = new Float32Array(N * N);
    for (let i = 0; i < a.length; i++) a[i] = v[i] === 0 ? 1 : 0;
    const b = new Float32Array(N * N); // soften: a 3-wide average across, then down, twice
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; b[i] = ((x > 0 ? a[i - 1] : 1) + a[i] + (x < N - 1 ? a[i + 1] : 1)) / 3; }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; a[i] = ((y > 0 ? b[i - N] : 1) + b[i] + (y < N - 1 ? b[i + N] : 1)) / 3; }
    }
    const ctx = m.getContext('2d')!, img = ctx.createImageData(N, N), d = img.data;
    for (let i = 0; i < N * N; i++) { d[i * 4] = 13; d[i * 4 + 1] = 12; d[i * 4 + 2] = 11; d[i * 4 + 3] = Math.round(Math.min(1, a[i] * 1.6) * 255); }
    ctx.putImageData(img, 0, 0); touch(m); // (the battlefield copies it to the graphics card again)
  }
  drawFog(vx: number, vy: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = true; // smooth stretching gives the soft edge
    ctx.setTransform(YC * CELL, YS * CELL * SQ, -YS * CELL, YC * CELL * SQ, YS * MAPSIZE - vx, -vy); // same turn as the map: cell (x, y) lands where the ground does
    ctx.drawImage(this.fogMask, 0, 0);
    ctx.restore();
    ctx.imageSmoothingEnabled = false;
  }
  // Is this screen point somewhere you can currently see? (Effects in the fog stay hidden.)
  seenAt(sx: number, sy: number) {
    if (this.state === 'title') return true;
    const [gx, gy] = toGround(sx, sy + 4), t = this.terrain, cx = t.cellOf(gx), cy = t.cellOf(gy);
    return t.inside(cx, cy) && this.vis[t.idx(cx, cy)] === 2;
  }

  // Field Commands are an empire's hearts. Lose your last one and a last stand begins: build or take
  // a new one within a minute, or you're beaten and your troops lay down their arms. (Before a side's
  // first hub stands, it's beaten only with no buildings and no builder left.)
  hadHub = new Set<number>(); lastStand = new Map<number, number>(); // when each side's last stand runs out
  endWhy = ''; // how the game ended, when it isn't the usual way (BLITZ's clock)
  clockLeft() { return this.R.clock ? this.R.clock - this.stats.time / (this.R.pace ?? 1) : null; } // real seconds left on BLITZ's clock
  groundShares(): [number, number] { // the percent of the whole map your side holds, and the strongest enemy's (exact: rounded first, 23.4% against 23.2% came out a tie, and a tie lost)
    const all = this.playable(), pct = (t: number) => ((this.territory.area.get(t) ?? 0) / all) * 100;
    return [this.sides.filter((t) => this.friendly(t)).reduce((a, t) => a + pct(t), 0), Math.max(0, ...this.sides.filter((t) => this.hostile(0, t)).map(pct))];
  }
  sharesSaid(): [string, string] { const [a, b] = this.groundShares(), r = (v: number) => (Math.round(a) === Math.round(b) && a !== b ? v.toFixed(1) : String(Math.round(v))); return [r(a), r(b)]; } // (to a tenth where whole percents would read as a tie)
  playable() { if (!this.mapArea) { const t = this.terrain; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (t.inside(x, y)) this.mapArea++; } return Math.max(1, this.mapArea); } // the whole playable map's squares, counted once
  bestSurvival() { return Number(this.setting('best-' + this.rules, '0')) || 0; }
  hubs(team: number) { return this.blds.filter((b) => b.team === team && b.type === 'fieldCommand' && (b.rise >= 1 || !!b.camp) && b.dying < 0).length + this.units.filter((u) => u.team === team && u.type === 'camp' && u.hp > 0).length; } // (WILD WEST: a camp packing, travelling or setting up is still a heart)
  checkEnd() {
    const name = (t: number) => ['BLUE', 'RED', '', 'GREEN', 'GOLD'][t];
    const beaten = (t: number) => {
      if (this.hubs(t)) { this.hadHub.add(t); if (this.lastStand.delete(t)) { if (this.friendly(t)) this.banner = { title: 'THE LINE HOLDS', sub: 'A NEW FIELD COMMAND STANDS', t: 4, c: C.ok }; else if (this.hostile(0, t)) this.warn(`${name(t)} has a Field Command again.`); } return false; }
      if (!this.hadHub.has(t)) return !(this.blds.some((b) => b.team === t && b.max > 0 && b.dying < 0 && b.type !== 'wall') || this.units.some((u) => u.team === t && u.type === 'builder'));
      if (t === 0 && this.R.sudden) return true; // (NIGHTMARE: no last stand for you)
      if (!this.lastStand.has(t)) { // the last heart has fallen
        this.lastStand.set(t, this.time + LAST_STAND);
        if (this.friendly(t)) { this.banner = { title: 'LAST STAND', sub: `OUR LAST FIELD COMMAND IS GONE. RAISE OR TAKE ONE IN ${LAST_STAND} SECONDS`, t: 5, c: C.bad }; audio.alarm(); }
        else this.banner = { title: `${name(t)} MAKES A LAST STAND`, sub: `DESTROY ANY FIELD COMMAND THEY RAISE FOR ${LAST_STAND} SECONDS`, t: 5, c: C.gold };
      }
      return this.time >= this.lastStand.get(t)!;
    };
    for (const t of this.sides) if (t !== 0 && !this.out.has(t) && beaten(t)) { // a computer side is beaten: its troops surrender and leave the field
      this.out.add(t); this.lastStand.delete(t);
      for (const u of this.units) if (u.team === t && u.type !== 'civilian') u.gone = true;
      for (const b of this.blds) if (b.team === t) { b.garrison = 0; b.inside = []; } // (the soldiers in its bunkers surrender too)
      const p = this.prods[t]; for (const k of Object.keys(p.queues)) p.queues[k] = []; p.repeat = {}; // (and its factories stop)
      this.units = this.units.filter((u) => !u.gone);
      if (this.sides.length > 2) this.warn(`${name(t)} IS OUT OF THE FIGHT!`);
    }
    const left = this.clockLeft();
    if (left !== null && left <= 60 && !this.told.has('clock60')) { this.told.add('clock60'); this.warn('ONE MINUTE LEFT: MOST GROUND WINS!'); }
    if (left !== null && left <= 0) { const [mine, theirs] = this.groundShares(), [ms, ts] = this.sharesSaid(); this.state = mine > theirs ? 'won' : 'lost'; this.endWhy = `TIME! YOU HELD ${ms}% OF THE MAP, THE ENEMY ${ts}%.`; this.menuHot = 0; return; } // (BLITZ: the clock decides)
    const ch = CHALLENGE[this.challenge], t = this.stats.time; // a challenge's own goal and time limit
    if (ch && ch.goal === 'hold' && this.stats.uplinkT >= ch.need!) { this.state = 'won'; this.endWhy = 'THE CITADEL IS OURS: FIVE MINUTES ON THE UPLINK.'; this.menuHot = 0; return; }
    if (ch && ch.goal === 'survive' && t >= ch.need! && !beaten(0)) { this.state = 'won'; this.endWhy = 'THE LINE HELD. TWENTY MINUTES AGAINST THE ODDS.'; this.menuHot = 0; return; }
    if (ch?.limit && t >= ch.limit) { this.state = 'lost'; this.endWhy = 'TIME IS UP.'; this.menuHot = 0; return; }
    if (beaten(0)) { this.state = 'lost'; this.menuHot = 0; }
    else if (this.sides.every((t) => !this.hostile(0, t) || this.out.has(t))) { this.state = 'won'; this.menuHot = 0; }
    if (this.R.survive && this.state !== 'play' && this.stats.time > this.bestSurvival()) { this.store('best-' + this.rules, String(Math.floor(this.stats.time))); this.endWhy = `A NEW BEST: YOU LASTED ${Math.floor(this.stats.time / 60)}:${String(Math.floor(this.stats.time % 60)).padStart(2, '0')}!`; } // (NIGHTMARE: a new best)
  }

  // A long march: soldiers near the group's vehicles climb aboard, as many as there are seats; the
  // rest march. Returns the riders and how many walk (or null: nothing to ride, or no room at all).
  mountUp(us: Unit[]): { riders: Unit[]; walking: number } | null {
    const feet = us.filter((u) => !u.def.vehicle && !u.def.air && u.def.weapon && !u.enter), cars = us.filter((u) => this.seats(u) && !u.def.air);
    if (!feet.length || !cars.length) return null;
    const free = new Map(cars.map((c) => [c, this.seats(c) - c.riders.length])), riders: Unit[] = [];
    const pairs: [number, Unit, Unit][] = [], filed = new Filed(cars, 10 * CELL); // (each soldier's cars within reach, in the list's order, found through the squares round it)
    for (const u of feet) for (const j of filed.near(u.x, u.y, (j) => dm.hypot(cars[j].x - u.x, cars[j].y - u.y) < 10 * CELL)) pairs.push([dm.hypot(cars[j].x - u.x, cars[j].y - u.y), u, cars[j]]);
    pairs.sort((a, b) => a[0] - b[0]); // nearest seats fill first
    for (const [, u, c] of pairs) if (!u.ride && free.get(c)! > 0) { u.ride = c; u.seat = c.riders.length; c.riders.push(u); free.set(c, free.get(c)! - 1); u.spot = null; u.goal = null; u.path = []; u.queue = []; u.target = null; u.forced = false; riders.push(u); }
    return riders.length ? { riders, walking: feet.length - riders.length } : null;
  }
  mountNote = '';
  // what the group says about it
  mountLine(up: { riders: Unit[]; walking: number }) { return up.walking ? `Mount up! ${up.riders.length} riding, ${up.walking} on foot. We regroup before we hit them.` : 'Mount up! Everyone riding.'; }
  // Off the vehicle, onto open ground beside it
  dismount(u: Unit, hurt = false) {
    const c = u.ride; if (!c) return;
    u.ride = null; c.riders = c.riders.filter((o) => o !== u);
    if (u.team === 0) audio.fx(audio.own('door', this.nations(0)), c.x, c.y);
    const a = c.heading + Math.PI / 2 + (u.seat % 2 ? Math.PI : 0) + (u.seat >> 1) * 0.5, t = this.terrain;
    for (const r of [16, 10, 0]) { const x = c.x + dm.cos(a) * r, y = c.y + dm.sin(a) * r; if (t.open(t.cellOf(x), t.cellOf(y), false)) { u.x = x; u.y = y; this.placed(u); break; } }
    u.goal = null; u.path = []; u.stuck = 0; u.pace = 0;
    if (c.goal && !c.gone) { const g: [number, number] = [c.goal[0] + (u.x - c.x), c.goal[1] + (u.y - c.y)]; u.goal = g; u.amove = true; u.path = this.route(u, g[0], g[1]); } // off early (a fight on the way): on foot the rest of the way
    else if (u.spot && !hurt && dm.hypot(u.spot[0] - c.x, u.spot[1] - c.y) < 12 * CELL) { u.goal = u.spot; u.face = c.face ?? c.heading; u.path = this.route(u, u.spot[0], u.spot[1]); } // there: into its own place in the soldiers' row
    u.spot = null;
    if (hurt) u.hp -= u.def.hp * 0.3; // thrown off a wrecked vehicle
    if (u.hp <= 0) this.killUnit(u);
  }
  // Units that can barely hurt a target say so when sent at it (most of them doing under 4 damage a
  // second to its kind of armour), and say what would.
  weakAgainst(us: Unit[], target: Unit | Bld) {
    const cls = this.isUnit(target) ? ((target as Unit).def.air ? 'air' : (target as Unit).def.vehicle ? 'veh' : 'inf') : 'bld';
    const weak = us.filter((u) => { const w = u.def.weapon ? WEAPONS[u.def.weapon] : null; return !w || ((w.dmg as Record<string, number>)[cls] ?? 0) / w.reload < 4; });
    if (weak.length * 2 <= us.length) return null;
    const who = weak[0].def.name, better = { bld: 'Tanks, grenadiers and artillery break buildings.', veh: 'Rockets and tanks stop armour.', inf: 'Riflemen and grenadiers cut down soldiers.', air: 'Flak and rockets bring aircraft down.' }[cls];
    return { who, line: `We'll barely scratch that. ${better}` };
  }
  // ---- helpers the computer opponent uses ----
  isCapturable(b: Bld) { return !!CAPTURE[b.type]; }
  // The computer's group orders work like yours: a wave forms up (armour in front, infantry behind,
  // guns and flak at the back) facing where it's going, travels at its slowest member's pace, and a
  // group that starts out together shares one route.
  orderUnits(us: Unit[], x: number, y: number, amove: boolean, together = false) {
    if (!us.length) return;
    for (const u of us) if (u.ride) this.dismount(u); // a new order: off any vehicle first
    let cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length, far = dm.hypot(x - cx, y - cy) || 1;
    const fx = (x - cx) / far, fy = (y - cy) / far;
    // A long march together: soldiers ride on the vehicles, as many as fit. If some must walk and it's
    // an attack, everyone first meets at a gathering point short of it, then goes in as one.
    const up = together && us.length > 1 && far > 12 * CELL ? this.mountUp(us.filter((u) => !u.def.air && u.type !== 'builder')) : null;
    let wave: Unit['gather'] = null;
    const mine = us[0].team === 0 && !this.computerLeads; // your orders (a computer's gather short of the target first and march in formation)
    if (!mine && (up ? up.walking : us.length >= 6) && amove && far > 20 * CELL) { wave = { members: [...us], first: -1, go: [x, y], released: false }; x -= fx * 8 * CELL; y -= fy * 8 * CELL; far -= 8 * CELL; }
    const all = us; us = us.filter((u) => !u.ride);
    for (const u of all) for (const r of u.ride ? [u] : u.riders) r.spot = null; // (a plain move gives riders their place at the end; this kind of order doesn't)
    const paceOf = together && us.length > 1 ? this.paces(us) : null; // each group at its own pace
    const spots = together && us.length > 1 && far > 3 * CELL && !(mine && amove) ? this.formation(us, x, y, fx, fy) : null; // (your attacks push straight on: in formation, units already in front turned back to their slot)
    const lead = this.bunchRoutes(us, x, y);
    us.forEach((u, i) => {
      const a = (i / us.length) * Math.PI * 2, r = us.length > 1 ? 14 + (i % 3) * 8 : 0;
      const g: [number, number] = spots?.get(u) ?? [x + dm.cos(a) * r, y + dm.sin(a) * r];
      u.pace = paceOf?.get(u) ?? 0; u.goal = g; u.amove = amove; u.forced = false; u.post = null; u.stuck = 0; u.enter = null; u.strike = null; u.wave = null; u.mopUp = null; u.gather = wave; u.face = spots ? dm.atan2(fy, fx) : null; u.fallBack = false; // a new order replaces any errand
      const l = lead.get(u);
      u.path = u.def.air ? [g] : l ? this.followRoute(u, l.r[u.def.crush ? 1 : 0], l.cx, l.cy, g) : pathStats.work < PATH_WORK ? this.route(u, g[0], g[1]) : []; // past this frame's share, it plans its own route in a moment
    });
    if (wave) for (const u of all) if (u.ride) u.gather = wave;
  }
  sendIn(u: Unit, b: Bld) {
    const [dx, dy] = this.doorFor(u, b);
    u.enter = b; u.goal = [dx, dy]; u.stuck = 0; u.path = pathStats.work < PATH_WORK ? findPath(this.terrain, u.x, u.y, dx, dy, false) : []; // past this frame's share, it plans its own route in a moment
  }
  // the open square beside a building nearest a soldier (any side will do: water, trees or walls may block some)
  doorFor(u: Unit, b: Bld): [number, number] {
    const t = this.terrain; let best: [number, number] = [(b.cx + b.w / 2) * CELL, (b.cy + b.h + 0.5) * CELL], bd = 1e9;
    for (let y = b.cy - 1; y <= b.cy + b.h; y++) for (let x = b.cx - 1; x <= b.cx + b.w; x++) {
      if ((x >= b.cx && x < b.cx + b.w && y >= b.cy && y < b.cy + b.h) || !t.open(x, y, false)) continue;
      const gx = (x + 0.5) * CELL, gy = (y + 0.5) * CELL, d = dm.hypot(gx - u.x, gy - u.y); if (d < bd) { bd = d; best = [gx, gy]; }
    }
    return best;
  }
  tapSeep(o: { cx: number; cy: number; big: boolean; tapped: boolean }, team: number) {
    o.tapped = true;
    this.addBld('derrick', team, o.cx - 1, o.cy - 1, 2, 2, 'Derrick');
    const b = this.blds[this.blds.length - 1];
    this.startSite(b); b.pw = o.big ? 200 : 100;
  }
  // An urgent message for the player, with an alarm.
  alertAt: [number, number] | null = null; alertT = 0; alertB = 0;
  // Attack markers: places your side is taking real damage. They pulse on the radar, and an arrow at
  // the edge of the screen points to any that are out of view. Space jumps to the latest.
  pings: { x: number; y: number; t: number; dmg: number; from?: [number, number] }[] = []; // from: where the last hit came from
  // Lines a big fight would say over and over (a promotion, a veteran lost): each kind at most once a minute, and none
  // while a big fight is going on round your troops, where strings of them were all you heard. (The chevrons still show.)
  chatT: Record<string, number> = {};
  chatter(kind: string) {
    if (this.time - (this.chatT[kind] ?? -1e9) < 60) return false;
    let hurt = 0; for (const p of this.pings) hurt += p.dmg;
    if (hurt > 1500) return false;
    this.chatT[kind] = this.time; return true;
  }
  ping(x: number, y: number, amt: number, from?: [number, number]) {
    let p = this.pings.find((q) => dm.hypot(q.x - x, q.y - y) < 12 * CELL);
    if (!p) { p = { x, y, t: 0, dmg: 0 }; this.pings.push(p); }
    p.dmg += amt; p.t = 0; p.x = x; p.y = y; if (from) p.from = from;
    if (p.dmg >= 120) this.alertAt = [x, y];
  }
  warn(line: string, at?: [number, number]) { this.bark = { who: 'Alert', line: line + (at ? '  (CLICK ALERT TO VIEW)' : ''), t: 4 }; audio.alarm(); if (at) this.alertAt = at; }

  // Where a unit on the ground falls in the draw order. Buildings go by their nearest corner (see render), so by its own
  // depth a unit beside a building's side wall, out past it but higher up the screen than that corner, would be hidden
  // behind a wall it stands in front of: it goes just after that building. But never after one it stands behind (only
  // one it overlaps on screen): in the gap between two buildings, being in front of one's side carried vehicles over the
  // other's front, drawn on top of it.
  // buildings by 8-square block, made afresh each frame drawn: a unit's depth looks only at the buildings near it (with hundreds standing, every unit looking at every building was most of the drawing)
  depthBlocks: Bld[][] = [];
  sortBuildings() {
    const B = Math.ceil(N / 8), g = this.depthBlocks;
    if (g.length !== B * B) { g.length = 0; for (let i = 0; i < B * B; i++) g.push([]); } else for (const l of g) l.length = 0;
    for (const b of this.blds) if (b.type !== 'bridge') g[Math.min(B - 1, Math.max(0, b.cy >> 3)) * B + Math.min(B - 1, Math.max(0, b.cx >> 3))].push(b);
  }
  drawDepth(u: Unit) {
    const gx = u.x / CELL, gy = u.y / CELL, [sx, sy] = toScreen(u.x, u.y), B = Math.ceil(N / 8);
    let lo = sy, hi = Infinity;
    const x0 = Math.max(0, Math.floor((gx - 8) / 8)), x1 = Math.min(B - 1, Math.floor((gx + 8) / 8)), y0 = Math.max(0, Math.floor((gy - 8) / 8)), y1 = Math.min(B - 1, Math.floor((gy + 8) / 8));
    for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) for (const b of this.depthBlocks[by * B + bx]) {
      if (Math.abs(b.cx - gx) >= 8 || Math.abs(b.cy - gy) >= 8) continue;
      const front = toScreen((b.cx + b.w) * CELL, (b.cy + b.h) * CELL)[1];
      if (gx >= b.cx + b.w || gy >= b.cy + b.h) lo = Math.max(lo, front - 3); // in front of it
      else if (Math.abs(sx - toScreen((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL)[0]) < (b.w + b.h) * CELL * YC / 2 + 16) hi = Math.min(hi, front - 5); // behind it, and overlapping it on screen
    }
    return Math.min(lo, hi);
  }

  // ---- mountains ----
  // Each mountain is built once as a tall picture from its height map: every point of its rock is
  // raised by its height and the slope below it filled in, front to back, so it stands up out of the
  // angled view. It's lit from the top left, snow on the summits, scree at the foot, and drawn in
  // depth order like a building, so whatever's behind it is hidden.
  mountains: { img: HTMLCanvasElement; imgs: HTMLCanvasElement[]; x: number; y: number; sortY: number }[] = [];
  buildMountains() {
    { const R = this.hillR, M = N * R, t = this.terrain; this.hillH = new Float32Array(M * M); // raised ground's height, for the land's shadows
      for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) this.hillH[y * M + x] = t.elev[t.idx(Math.floor(x / R), Math.floor(y / R))] * LIFT; }
    const t = this.terrain, STEP = 2, SH = [0x34322e, 0x44423c, 0x5a5750, 0x6e6a60, 0x7c786c, 0x8c887c, 0xa8a294, 0xc4beb2];
    t.peaks.forEach(([px, py, pr], me) => {
      const mesa = WEST || !!t.kind.mesa, K = WEST ? pr * 11 : mesa ? pr * 17 : 126, R = pr * 1.3; // (a badlands mesa stands taller than a Wild West one) // pixels of height per unit (a mountain's own height grows with its size: see mountainH), and reach in squares
      const gx0 = Math.max(0, Math.floor(px - R)) * CELL, gx1 = Math.min(N, Math.ceil(px + R)) * CELL, gy0 = Math.max(0, Math.floor(py - R)) * CELL, gy1 = Math.min(N, Math.ceil(py + R)) * CELL;
      const W = Math.ceil((gx1 - gx0) / STEP), Hh = Math.ceil((gy1 - gy0) / STEP), hm = new Float32Array(W * Hh).fill(-1), mine = new Uint8Array(W * Hh); // mine: this peak's own part of its range (the rest is drawn by its neighbours, so a range has no seams or doubled rock)
      for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
        const gx = gx0 + i * STEP, gy = gy0 + j * STEP, c = t.idx(Math.min(N - 1, Math.floor(gx / CELL)), Math.min(N - 1, Math.floor(gy / CELL)));
        if (t.type[c] !== T.ROCK) continue;
        const h = t.mountainH(gx, gy); if (h > 0) { hm[j * W + i] = h; mine[j * W + i] = +(t.peakOf === me); }
      }
      // distance from the rock's edge (two-pass chamfer), so the slopes rise gently from the foot instead of in steps
      const dist = new Float32Array(W * Hh);
      for (let k = 0; k < W * Hh; k++) dist[k] = hm[k] > 0 ? 1e9 : 0;
      for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (!dist[k]) continue; if (i) dist[k] = Math.min(dist[k], dist[k - 1] + 1); if (j) dist[k] = Math.min(dist[k], dist[k - W] + 1); if (i && j) dist[k] = Math.min(dist[k], dist[k - W - 1] + 1.414); if (j && i < W - 1) dist[k] = Math.min(dist[k], dist[k - W + 1] + 1.414); }
      for (let j = Hh - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) { const k = j * W + i; if (!dist[k]) continue; if (i < W - 1) dist[k] = Math.min(dist[k], dist[k + 1] + 1); if (j < Hh - 1) dist[k] = Math.min(dist[k], dist[k + W] + 1); if (i < W - 1 && j < Hh - 1) dist[k] = Math.min(dist[k], dist[k + W + 1] + 1.414); if (j < Hh - 1 && i) dist[k] = Math.min(dist[k], dist[k + W - 1] + 1.414); }
      for (let pass = 0; pass < 3; pass++) { // smooth the heights (no spikes); fine texture stays in the colouring
        const src = hm.slice();
        for (let j = 1; j < Hh - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i; if (src[k] <= 0) continue; let sum = 0, n = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const v = src[k + dj * W + di]; if (v > 0) { sum += v; n++; } } hm[k] = sum / n; }
      }
      const FOOT = (2.5 * CELL) / STEP; // the first two and a half squares in from the edge rise gently
      for (let k = 0; k < W * Hh; k++) if (hm[k] > 0) { const f = Math.min(1, dist[k] / FOOT); hm[k] *= f * f * (3 - 2 * f); }
      if (mesa) for (let k = 0; k < W * Hh; k++) if (hm[k] > 0) hm[k] = Math.min(0.42, hm[k] * 2.6); // (WILD WEST: a mesa: steep sides up to a flat top, well below the snow)
      const pts: { sx: number; base: number; top: number; floor: number; c: number[]; body: number[] }[] = [];
      for (let j = 1; j < Hh - 1; j++) for (let i = 1; i < W - 1; i++) {
        const h = hm[j * W + i]; if (h <= 0 || !mine[j * W + i]) continue;
        const gx = gx0 + i * STEP, gy = gy0 + j * STEP, [sx, sy] = toScreen(gx, gy), base = sy - t.lift(gx, gy);
        const hx = Math.max(0, hm[j * W + i + 1]) - Math.max(0, hm[j * W + i - 1]), hy = Math.max(0, hm[(j + 1) * W + i]) - Math.max(0, hm[(j - 1) * W + i]);
        const n = hash3(gx, 91, gy), snow = 1.0 + (hash3(gx >> 3, 92, gy >> 3) - 0.5) * 0.16, lift = dm.pow(h, 1.1) * K;
        // lit by each of the day's suns (as the buildings are): the slope's facing against the sun's direction
        const slx = (hx * K) / (2 * STEP), sly = (hy * K) / (2 * STEP), nl = Math.sqrt(slx * slx + 1 + sly * sly);
        const c = SUN_GROUND.map(([gxs, gys, ys]) => (WEST ? frontier(rock(gxs, gys, ys), gx, gy) : mesa ? desert(rock(gxs, gys, ys)) : rock(gxs, gys, ys))); // (badlands: red sandstone) // (WILD WEST: red sandstone and pale caps, as the painted ground)
        function rock(gxs: number, gys: number, ys: number) {
          const light = Math.max(0, Math.min(1, (0.56 * ((-slx * gxs - sly * gys + ys) / nl)) / ys + 0.04));
          if (h > snow) return light > 0.55 ? 0xf0f2f4 : light > 0.32 ? 0xcdd4dc : 0x9aa6b4;
          if (h < 0.12) return n < 0.5 ? 0x7c786c : 0x5c5a52; // scree
          return SH[Math.max(0, Math.min(SH.length - 1, Math.floor(light * (SH.length - 0.01) + (n - 0.5) * 0.9)))];
        }
        // its face runs down to the ground, unless the rock just in front of it on screen is a neighbouring peak's: that peak's own slope covers the rest (else a range shows a wall at every join)
        const kf = (j + 1) * W + i + 1, hf = hm[kf], floor = hf > 0 && !mine[kf] ? Math.min(base, toScreen(gx + STEP, gy + STEP)[1] - t.lift(gx + STEP, gy + STEP) - dm.pow(hf, 1.1) * K + 1) : base;
        pts.push({ sx: Math.round(sx), base: Math.round(base), top: Math.round(base - lift), floor: Math.round(floor), c, body: c.map((v) => shadeHex(v, 0.86)) });
        const R = this.hillR, ti = Math.min(N * R - 1, Math.floor(gy / (CELL / R))) * N * R + Math.min(N * R - 1, Math.floor(gx / (CELL / R)));
        this.hillH[ti] = Math.max(this.hillH[ti], t.lift(gx, gy) + lift); // (and it casts its shadow by this height)
      }
      if (!pts.length) return;
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      for (const p of pts) { minX = Math.min(minX, p.sx); maxX = Math.max(maxX, p.sx + STEP); minY = Math.min(minY, p.top); maxY = Math.max(maxY, p.base); }
      const cw = maxX - minX + 1, chh = maxY - minY + 2;
      pts.sort((a, b) => b.base - a.base); // nearest first: each screen column is filled once, from the top of the nearest slope up
      const imgs = [0, 1, 2].map((k) => { // one picture per sun
        const cv = document.createElement('canvas'); cv.width = cw; cv.height = chh;
        const cx = cv.getContext('2d')!, img = cx.createImageData(cw, chh), d = img.data, ybuf = new Int32Array(cw).fill(chh);
        const put = (x: number, y: number, c: number) => { const q = (y * cw + x) * 4; d[q] = c >> 16; d[q + 1] = (c >> 8) & 255; d[q + 2] = c & 255; d[q + 3] = 255; };
        for (const p of pts) for (let o = 0; o < STEP; o++) {
          const x = p.sx - minX + o, top = p.top - minY;
          if (x < 0 || x >= cw || top >= ybuf[x]) continue;
          for (let y = Math.max(0, top); y < Math.min(ybuf[x], Math.max(top, p.floor - minY) + 1); y++) put(x, y, y === top ? p.c[k] : p.body[k]);
          if (top < ybuf[x]) ybuf[x] = Math.max(0, top);
        }
        cx.putImageData(img, 0, 0);
        return cv;
      });
      const [, csy] = toScreen((px + 0.5) * CELL, (py + 0.5) * CELL);
      this.mountains.push({ img: imgs[1], imgs, x: minX, y: minY, sortY: csy });
    });
  }
  // ---- day and night ----
  // Illumination flares: purely for show (night never hides anything), fired up over fights after dark.
  // Each climbs, hangs on its parachute burning white and swaying, and lights the ground beneath it.
  flares: { x: number; y: number; t: number; life: number; sway: number }[] = [];
  // Where a flare is and how bright: it shoots up, then drifts down on its parachute, swaying, and
  // burns with an uneven, sputtering flicker.
  flareNow(f: { x: number; y: number; t: number; life: number; sway: number }) {
    const up = Math.min(1, f.t / 0.9), h = up < 1 ? up * 110 : 110 - ((f.t - 0.9) / (f.life - 0.9)) * 95, t = f.t;
    const flick = 0.78 + dm.sin(t * 23) * 0.09 + dm.sin(t * 37 + 1) * 0.07 + dm.sin(t * 61 + 2) * 0.05 - (dm.sin(t * 5.3) > 0.93 ? 0.25 : 0); // (now and then it sputters)
    return { x: f.x + dm.sin(t * 0.9) * f.sway + dm.sin(t * 2.3) * f.sway * 0.3, y: f.y, h, burn: up < 1 ? 0.25 : Math.min(1, (f.life - t) / 1.5) * flick };
  }
  // Flares light pools of ground, and everything standing in the pool throws a shadow away from the
  // flare, swinging as it sways. The ground's light is gathered on one layer with the shadows (and the
  // things themselves) cut out of it; the things get the light on a second layer, so no shadow is ever
  // painted across a unit. Both are then added over the night.
  lightLayer = document.createElement('canvas'); lctx = this.lightLayer.getContext('2d')!;
  objLayer = document.createElement('canvas'); octx = this.objLayer.getContext('2d')!;
  drawFlares(vx: number, vy: number, dark: number, items: { sp?: Sprite; sx?: number; sy?: number }[]) {
    const ctx = this.ctx, L = this.lightLayer, lc = this.lctx, O = this.objLayer, oc = this.octx, lit = this.flares.filter((f) => this.seenAt(f.x, f.y)).map((f) => this.flareNow(f));
    if (!lit.length) return;
    for (const c of [L, O]) if (c.width !== this.FW || c.height !== this.FH) { c.width = this.FW; c.height = this.FH; }
    const pool = (g: CanvasRenderingContext2D) => { g.imageSmoothingEnabled = true; for (const F of lit) { const R = 90 + F.h * 0.6; g.globalAlpha = Math.min(1, F.burn * (1.2 - F.h / 300)); g.drawImage(this.flareGlow, Math.round(F.x - vx - R), Math.round(F.y - vy - R), R * 2, R * 2); } g.globalAlpha = 1; g.imageSmoothingEnabled = false; };
    // what stands in the light: lit whole (nothing here shades its own body), the rest of the light goes on the ground
    const near = items.filter((it) => it.sp && lit.some((F) => dm.hypot(it.sx! - (F.x - vx), it.sy! - (F.y - vy)) < 90 + F.h * 0.6 + 40));
    // only the box round the lit flares (and what stands near them) is worked on: a flare lights a circle, not the screen
    let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
    for (const F of lit) { const R = 90 + F.h * 0.6 + 70; bx0 = Math.min(bx0, F.x - vx - R); by0 = Math.min(by0, F.y - vy - R - F.h); bx1 = Math.max(bx1, F.x - vx + R); by1 = Math.max(by1, F.y - vy + R); }
    bx0 = Math.max(0, Math.floor(bx0)); by0 = Math.max(0, Math.floor(by0)); bx1 = Math.min(L.width, Math.ceil(bx1)); by1 = Math.min(L.height, Math.ceil(by1));
    if (bx1 <= bx0 || by1 <= by0) return;
    const bw = bx1 - bx0, bh = by1 - by0;
    lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalCompositeOperation = 'source-over'; lc.clearRect(bx0, by0, bw, bh); pool(lc);
    oc.globalCompositeOperation = 'source-over'; oc.clearRect(bx0, by0, bw, bh);
    lc.globalCompositeOperation = 'destination-out';
    for (const F of lit) { // shadows on the ground, away from each flare
      if (F.burn < 0.2) continue;
      const fx = F.x - vx, fy = F.y - vy, R = 90 + F.h * 0.6;
      for (const it of near) {
        const sp = it.sp!, dx = it.sx! - fx, dy = it.sy! - fy, d = dm.hypot(dx, dy);
        if (d > R || d < 2) continue;
        const k = Math.min(1.6, d / Math.max(20, F.h)), ux = (dx / d) * k, uy = (dy / d) * k;
        // start from whichever baked shadow already points nearest the right way, so it bends least
        const pm = !!sp.lit && ux * LIT_FALL[1][0] + uy * LIT_FALL[1][1] > ux * LIT_FALL[0][0] + uy * LIT_FALL[0][1];
        this.aim(sp.lit ? LIT_FALL[pm ? 1 : 0] : BAKED, { ux, uy });
        lc.globalAlpha = 0.55 * (1 - d / R) + 0.15; // (a shadow under a flare still lets some light in: the night sky, the glow off the ground) lc.setTransform(m[0], m[1], m[2], m[3], Math.round(it.sx!), Math.round(it.sy!));
        lc.drawImage(sp.lit ? sp.lit.shadows[pm ? 1 : 0] : sp.shadow, -sp.sx, -sp.sy);
      }
    }
    lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalAlpha = 1;
    for (const it of near) { const sp = it.sp!, X = Math.round(it.sx! - sp.ax), Y = Math.round(it.sy! - sp.ay); lc.drawImage(sp.img, X, Y); oc.drawImage(sp.img, X, Y); } // (no ground light where they stand; their outlines go on their own layer)
    oc.globalCompositeOperation = 'source-in'; pool(oc); // the flare's light, only on them
    touch(L); touch(O); ctx.globalAlpha = Math.min(1, dark * 0.7); ctx.drawImage(L, bx0, by0, bw, bh, bx0, by0, bw, bh); ctx.drawImage(O, bx0, by0, bw, bh, bx0, by0, bw, bh); // (the caller has 'lighter' on: the light adds to the night)
    for (const F of lit) { // the flare itself, burning white high above
      const fx = F.x - vx, fy = F.y - vy - F.h;
      ctx.globalAlpha = Math.min(1, F.burn * 1.2); ctx.fillStyle = '#fffbea'; ctx.fillRect(Math.round(fx) - 1, Math.round(fy) - 1, 2, 2);
      ctx.globalAlpha = Math.min(1, F.burn * dark * 0.8); ctx.drawImage(this.flareGlow, Math.round(fx - 7), Math.round(fy - 7), 14, 14);
    }
  }
  darkness() { const [r, g, b] = this.lightAt(this.dayPhase()).sky; return Math.max(0, Math.min(1, (210 - (r + g + b) / 3) / 70)); } // 0 by day, 1 at full night
  dayPhase() { return (this.time / DAY_LEN + DAY_START) % 1; }
  lightAt(ph: number) { // the SKY row for this moment, blended between the two nearest
    let k = 0; while (SKY[k + 1][0] < ph) k++;
    const a = SKY[k], b = SKY[k + 1], f = (ph - a[0]) / (b[0] - a[0]), mix = (p: number[], q: number[]) => p.map((v, i) => v + (q[i] - v) * f);
    return { sky: mix(a[1], b[1]), low: mix(a[2], b[2]), high: mix(a[3], b[3]), sat: a[4] + (b[4] - a[4]) * f, con: a[5] + (b[5] - a[5]) * f, water: mix(a[6], b[6]) };
  }
  // Where the sun is. a runs 0 at sunrise to 1 at sunset. Buildings and trees were baked under three
  // suns (morning, noon, evening: see bake.ts SUNS) and show a blend of the two nearest; by night the
  // moon lights them from high up, like noon. Shadows are long and to the right at sunrise, shrink to
  // almost nothing as the sun passes overhead, fall long to the left at sunset, and are gone at night.
  sunNow() {
    const ph = this.state === 'title' ? 0.4 : this.dayPhase(), a = (ph - 0.25) / 0.5;
    const ease = (t: number) => Math.max(0, Math.min(1, t));
    const mix: [number, number, number] = a < 0 ? [1, 0, ease((ph - 0.17) / 0.08)] : a < 0.5 ? [0, 1, a * 2] : a <= 1 ? [1, 2, a * 2 - 1] : [2, 1, ease((ph - 0.75) / 0.08)];
    const step = Math.round(a * SUN_STEPS), q = step / SUN_STEPS; // shadows move in small steps, so each is re-aimed only now and then
    if (q <= 0 || q >= 1) return { a, mix, step, ux: 0, uy: 0, alpha: 0 };
    const up = dm.sin(q * Math.PI), elev = up * 1.45 + 0.08; // the sun's height: 0.08 rad at the horizon, ~88 degrees at noon
    const len = Math.min(2.4, 1 / dm.tan(elev)), dir = q * Math.PI; // shadows point right (0), down (noon), left (pi)
    const alpha = 0.38 * Math.min(1, up / 0.18) * Math.min(1, (len - 0.1) / 0.3); // fading out as the sun climbs overhead
    return { a, mix, step, ux: dm.cos(dir) * len, uy: dm.sin(dir) * len, alpha: Math.max(0, alpha) };
  }
  // The transform that turns a shadow baked falling `from` (screen pixels per pixel of height) into one
  // falling where the sun now sends it. Ground offsets across the baked direction stay put.
  aim(from: number[], day: { ux: number; uy: number }): [number, number, number, number] {
    const [bx, by] = from, wx = -by, wy = bx, det = bx * wy - by * wx;
    const i00 = wy / det, i01 = -wx / det, i10 = -by / det, i11 = bx / det; // inverse of [b w]
    return [day.ux * i00 + wx * i10, day.uy * i00 + wy * i10, day.ux * i01 + wx * i11, day.uy * i01 + wy * i11];
  }
  // The edges of everything standing catch the light on the side it comes from: strongest when the sun is low (from the
  // left in the morning, the right in the evening), lighter at noon, and from above, silver, by the moon.
  rimLight(S: Surface) {
    const ph = this.state === 'title' ? 0.4 : this.dayPhase(), dark = this.darkness(), low = Math.min(1, Math.abs(ph - 0.5) / 0.22);
    S.rim(0.08 + 0.22 * low * (1 - dark) + 0.12 * dark, dark < 0.5 && low > 0.4 ? (ph < 0.5 ? -1 : 1) : 0, -1);
  }
  // ---- the land's own shadows ----
  // Raised ground and mountains shade the ground away from the sun: a small map (two texels a square)
  // marked wherever something taller stands between the ground and the sun. It's worked out a few rows
  // a frame each time the sun takes a step, then laid over the ground softly stretched, like the fog.
  hillR = 2; hillH = new Float32Array(0); hillMax = 0;
  shadeMap = document.createElement('canvas'); shadeImg: ImageData | null = null; shadeRow = 0; shadeWant = -999; shadeShown = -999; shadeD = [0, 0];
  updateHillShade(day: { step: number; ux: number; uy: number; alpha: number }) {
    const R = this.hillR, M = N * R, H = this.hillH;
    if (!H.length) return;
    if (!this.shadeImg) { this.shadeMap.width = this.shadeMap.height = M; this.shadeImg = new ImageData(M, M); this.hillMax = H.reduce((a, b) => Math.max(a, b), 0); }
    if (day.alpha <= 0) return;
    if (day.step !== this.shadeWant) { // start working out the new shadows (the old ones stay up meanwhile)
      this.shadeWant = day.step; this.shadeRow = 0;
      const tx = CELL / R; this.shadeD = [(YC * day.ux + YS * day.uy / SQ) / tx, (-YS * day.ux + YC * day.uy / SQ) / tx]; // ground texels per pixel of height
      if (this.shadeWorker === undefined) try { // off the page: it was a millisecond and a half of every frame for a second each time the sun moved
        const w = (this.shadeWorker = new Worker(new URL('./hills.worker.ts', import.meta.url), { type: 'module', name: 'hills' }));
        w.onmessage = (e) => { if (e.data.step !== this.shadeWant) return; this.shadeImg!.data.set(e.data.px); this.shadeMap.getContext('2d')!.putImageData(this.shadeImg!, 0, 0); touch(this.shadeMap); this.shadeShown = this.shadeWant; };
        w.postMessage({ H, M, top: this.hillMax });
      } catch { this.shadeWorker = null; }
      if (this.shadeWorker) { this.shadeWorker.postMessage({ d: this.shadeD, step: day.step }); this.shadeRow = M; return; }
    }
    if (this.shadeRow >= M) return;
    const end = Math.min(M, this.shadeRow + Math.ceil(M / 60)); // (no workers: done in about a second, a sliver each frame)
    hillRows(H, M, this.hillMax, this.shadeD[0], this.shadeD[1], this.shadeRow, end, this.shadeImg.data);
    this.shadeRow = end;
    if (end >= M) { this.shadeMap.getContext('2d')!.putImageData(this.shadeImg, 0, 0); touch(this.shadeMap); this.shadeShown = this.shadeWant; }
  }
  shadeWorker: Worker | null | undefined = undefined;
  drawHillShade(vx: number, vy: number, day: { alpha: number }) {
    if (day.alpha <= 0 || this.shadeShown === -999) return;
    const ctx = this.ctx, s = CELL / this.hillR;
    ctx.save();
    ctx.imageSmoothingEnabled = true; // soft edges, like a real shadow's
    ctx.setTransform(YC * s, YS * s * SQ, -YS * s, YC * s * SQ, YS * MAPSIZE - vx, -vy);
    ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = Math.min(1, (day.alpha / 0.38) * 0.75);
    ctx.drawImage(this.shadeMap, 0, 0);
    ctx.restore();
    ctx.imageSmoothingEnabled = false;
  }
  flareGlow = (() => { // the hard white light of a burning flare
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(236,244,255,1)'); r.addColorStop(0.4, 'rgba(200,214,236,0.5)'); r.addColorStop(1, 'rgba(180,200,230,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return c;
  })();
  // A vehicle's headlight throw and red tail lights, baked as one small picture for each of 32 headings
  // and each size of vehicle (drawn at the night's strength: the beam at 0.3 of it, the lamps full),
  // so lighting an army is one draw per vehicle, not four.
  lightCache = new Map<string, { c: HTMLCanvasElement; o: number }>();
  vehicleLights(r: number, a: number) {
    const k = Math.round(((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI / 16)) % 32, key = r + ':' + k;
    let e = this.lightCache.get(key);
    if (e) return e;
    const q = (k * Math.PI) / 16, c = dm.cos(q), s = dm.sin(q), len = 10 + r * 1.2, wide = 6 + r * 0.4, o = Math.ceil(len + r + 6), cv = document.createElement('canvas');
    cv.width = cv.height = o * 2;
    const g = cv.getContext('2d')!;
    g.globalAlpha = 0.3; g.setTransform(c, s, -s, c, Math.round(o + c * r * 0.8), Math.round(o - 2 + s * r * 0.8)); g.drawImage(this.beam, 0, -wide / 2, len, wide); g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1; g.fillStyle = '#ff3020'; g.fillRect(Math.round(o - c * r * 0.9 - s * 2), Math.round(o - 3 - s * r * 0.9 + c * 2), 1, 1); g.fillRect(Math.round(o - c * r * 0.9 + s * 2), Math.round(o - 3 - s * r * 0.9 - c * 2), 1, 1);
    this.lightCache.set(key, (e = { c: cv, o }));
    return e;
  }
  beam: HTMLCanvasElement | ImageBitmap = (() => { // a headlight's throw: bright at the lamp, widening and fading along the road
    const c = document.createElement('canvas'); c.width = 64; c.height = 32; const g = c.getContext('2d')!;
    const r = g.createLinearGradient(0, 0, 64, 0); r.addColorStop(0, 'rgba(255,246,214,0.95)'); r.addColorStop(0.5, 'rgba(255,236,190,0.35)'); r.addColorStop(1, 'rgba(255,230,180,0)');
    g.fillStyle = r; g.beginPath(); g.moveTo(0, 13); g.lineTo(64, 0); g.lineTo(64, 32); g.lineTo(0, 19); g.closePath(); g.fill();
    g.globalCompositeOperation = 'destination-in'; const e = g.createLinearGradient(0, 0, 0, 32); e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(0.5, 'rgba(0,0,0,1)'); e.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = e; g.fillRect(0, 0, 64, 32); // soft sides
    return c;
  })();
  glow: HTMLCanvasElement | ImageBitmap = (() => { // one soft warm light, stamped wherever something shines
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,214,150,1)'); r.addColorStop(0.35, 'rgba(255,150,70,0.45)'); r.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return c;
  })();
  // The world lit by the time of day in one pass (see SKY and Surface.daylight); after dark, fires, blasts,
  // muzzle flashes, headlights and lit buildings are drawn as a light map first, so they light the ground under
  // them in its true colours. (Health bars, selection and the fog are drawn after, untouched.)
  drawDaylight(vx: number, vy: number, items: { sp?: Sprite; sx?: number; sy?: number }[] = []) {
    const S = this.surface; if (!S) return;
    const ctx = this.ctx, day = this.lightAt(this.dayPhase()), lift = (c: number[]) => c.map((v) => (v < 1 ? v + (1 - v) * LOOK.night : v)); // (the look may lift the dark: lights still burn as at full night)
    ctx.save(); ctx.beginPath(); // only the land is lit: the dark beyond the map's edge stays black
    for (const [gx, gy] of [[0, 0], [MAPSIZE, 0], [MAPSIZE, MAPSIZE], [0, MAPSIZE]]) { const [sx, sy] = toScreen(gx, gy); ctx.lineTo(sx - vx, sy - vy); }
    ctx.clip();
    S.lightsOn(); this.drawLamps(vx, vy, this.darkness(), items); S.lightsOff();
    S.daylight(lift(day.low), lift(day.high), day.sat, day.con, 1.7, 0.35);
    ctx.restore();
  }
  // the lights, drawn (as light, added up) on the surface's light map: fire, blasts and muzzle flashes light what's round
  // them by day as well (what's violent catches the eye first), the rest only after dark
  drawLamps(vx: number, vy: number, dark: number, items: { sp?: Sprite; sx?: number; sy?: number }[]) {
    const ctx = this.ctx, fire = Math.max(dark, LOOK.glow);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const lamp = (x: number, y: number, rad: number, a: number, k = dark) => {
      if (x < -rad || y < -rad || x > this.FW + rad || y > this.FH + rad || a * k <= 0) return;
      ctx.globalAlpha = Math.min(1, a * k); ctx.drawImage(this.glow, Math.round(x - rad), Math.round(y - rad * 0.75), rad * 2, Math.round(rad * 1.5));
    };
    for (const bl of this.blds) { // windows and yard lights: every working building is a pool of warm light
      if (bl.rise < 1 || bl.dying >= 0 || bl.type === 'wall' || bl.type === 'bridge' || (!this.friendly(bl.team) && bl.team !== 2 && !bl.seen)) continue;
      const [sx, sy] = toScreen((bl.cx + bl.w / 2) * CELL, (bl.cy + bl.h / 2) * CELL), f = bl.max > 0 ? bl.hp / bl.max : 1;
      lamp(sx - vx, sy - vy - 4, 12 + bl.w * 9, 0.42);
      if (f < 0.3) lamp(sx - vx, sy - vy - 10, 12 + bl.w * 4, 0.35 + 0.15 * dm.sin(this.time * 9 + bl.cx), fire); // burning
      if (bl.type === 'derrick' && !WEST) lamp(sx - vx - 16 * YC - 16 * YS, sy - vy - 23, 10, 0.5 + 0.2 * dm.sin(this.time * 12));
    }
    if (dark > 0 && WEST) for (const [cx, cy] of this.campfires()) { // WILD WEST: campfires burning in the towns and camps at night, flickering
      const [sx, sy] = toScreen(cx, cy), x = sx - vx, y = sy - vy; if (!this.seenAt(cx, cy)) continue;
      lamp(x, y - 2, 16, 0.6 + 0.2 * dm.sin(this.time * 11 + cx));
      ctx.globalAlpha = Math.min(1, dark * 1.5); const f = Math.floor(this.time * 10 + cx) % 3;
      ctx.fillStyle = '#ffd24a'; ctx.fillRect(Math.round(x), Math.round(y) - 2 - (f & 1), 1, 2); ctx.fillStyle = '#f07828'; ctx.fillRect(Math.round(x) - 1 + (f === 2 ? 2 : 0), Math.round(y) - 1, 1, 1);
    }
    // vehicles drive with their lights on: a pale beam ahead, red tail lights behind; aircraft blink
    // red and green at the wingtips. Only what you can see shows its lights (the fog keeps its secrets).
    const beam = (x: number, y: number, a: number, len: number, wide: number, lit: number) => {
      if (x < -len || y < -len || x > this.FW + len || y > this.FH + len) return;
      const c = dm.cos(a), s = dm.sin(a);
      ctx.globalAlpha = Math.min(1, lit * dark); ctx.setTransform(c, s, -s, c, Math.round(x), Math.round(y));
      ctx.drawImage(this.beam, 0, -wide / 2, len, wide); ctx.setTransform(1, 0, 0, 1, 0, 0);
    };
    const dot = (x: number, y: number, col: string) => { ctx.fillStyle = col; ctx.fillRect(Math.round(x), Math.round(y), 1, 1); };
    if (dark > 0) for (const u of this.units) {
      if (!u.def.vehicle) continue;
      const [ux, uy] = this.scr(u), x = ux - vx, y = uy - vy, a = u.heading + YAW, r = u.def.radius, c = dm.cos(a), s = dm.sin(a);
      if (x < -60 || y < -60 || x > this.FW + 60 || y > this.FH + 60 || !this.spot(u)) continue;
      if (WEST) { if (!u.target) lamp(x + c * r * 0.5, y - (u.def.air ? 9 : 5) + s * r * 0.5, 6, 0.55 + 0.1 * dm.sin(this.time * 7 + u.id)); continue; } // WILD WEST: a lantern swinging up front, not headlights (doused in a fight)
      if (u.def.air) { // navigation lights: red on the left wingtip, green on the right, a white blink on the tail
        ctx.globalAlpha = Math.min(1, dark * 1.2);
        dot(x + s * r, y - 9 - c * r, '#ff4030'); dot(x - s * r, y - 9 + c * r, '#40ff70');
        if (Math.floor(this.time * 1.5 + u.id * 0.37) % 2 === 0 && (this.time * 1.5 + u.id * 0.37) % 1 < 0.15) lamp(x - c * r, y - 9 - s * r, 5, 0.9);
        continue;
      }
      if (u.target) continue; // in a fight, lights off: a lit vehicle is a target (as real armies drove blacked out)
      const L = this.vehicleLights(r, a); ctx.globalAlpha = Math.min(1, dark * 0.6); ctx.drawImage(L.c, Math.round(x - L.o), Math.round(y - L.o)); // headlight throw and tail lights, one picture
    }
    if (dark > 0) for (const ag of this.agents) { // cars on the village roads
      if ((ag.kind !== 'car' && ag.kind !== 'pickup') || ag.hidden || !this.vis[this.terrain.idx(Math.max(0, Math.min(N - 1, this.terrain.cellOf(ag.x))), Math.max(0, Math.min(N - 1, this.terrain.cellOf(ag.y))))]) continue;
      const [ax, ay] = this.scr(ag), a = ag.heading + YAW;
      if (WEST) lamp(ax - vx + dm.cos(a) * 4, ay - vy - 4 + dm.sin(a) * 4, 5, 0.5); // a buggy's lantern
      else beam(ax - vx + dm.cos(a) * 5, ay - vy - 2 + dm.sin(a) * 5, a, 14, 6, 0.22);
    }
    ctx.lineCap = 'round'; ctx.lineWidth = 2; ctx.strokeStyle = '#ff9a40'; ctx.globalAlpha = Math.min(1, dark * 0.45);
    if (dark > 0) for (const tr of this.tracers) if (!tr.arrow && this.seenAt(tr.x1, tr.y1)) { // tracers glow as they streak across the dark (arrows don't)
      const f = Math.min(1, tr.t / 0.07), b = Math.max(0, f - 0.5);
      ctx.beginPath(); ctx.moveTo(tr.x0 + (tr.x1 - tr.x0) * b - vx, tr.y0 + (tr.y1 - tr.y0) * b - vy); ctx.lineTo(tr.x0 + (tr.x1 - tr.x0) * f - vx, tr.y0 + (tr.y1 - tr.y0) * f - vy); ctx.stroke();
    }
    if (dark > 0) this.drawFlares(vx, vy, dark, items);
    this.flashes((x, y, s, short) => lamp(x - vx, y - vy, short ? 9 + s * 3 : 5, 0.7, fire)); // muzzle flashes and sparks
    for (const bl of this.blasts) if (bl.t >= 0 && this.seenAt(bl.x, bl.y)) lamp(bl.x - vx, bl.y - vy, bl.size * 3, 1 - bl.t / 0.55, fire);
    ctx.restore();
  }
  // each muzzle flash and spark in the air that you can see (short: a flash, not a spark)
  flashes(f: (x: number, y: number, s: number, short: boolean) => void) {
    const P = this.puffs; if (!(P instanceof Puffs)) return;
    for (let i = 0; i < P.n; i++) if (P.glow[i] && this.seenAt(P.x[i], P.y[i] + 10)) f(P.x[i], P.y[i], P.s[i], P.life[i] <= 0.06);
  }
  // ---- divisions ----
  // Command groups, not soldiers: divisions form themselves. Each card on the side panel picks the whole
  // division in one click; orders then go to all of it, in formation. New fighting units from your factories
  // join the division taking troops (feed), marching out in groups of six (not one by one) to wherever it is.
  divName(k: number) {
    const d = this.divisions[k]; if (!d) return '';
    const n = d.units.length || 1, veh = d.units.filter((u) => u.def.vehicle && !u.def.air).length, air = d.units.filter((u) => u.def.air).length;
    return ['1ST', '2ND', '3RD', '4TH', '5TH'][k] + ' ' + (air / n > 0.5 ? 'AIR WING' : veh / n > 0.6 ? 'ARMOURED' : veh / n < 0.25 ? 'INFANTRY' : 'COMBINED');
  }
  pickDivision(k: number) { const d = this.divisions[k]; if (d) this.pickGroup(d.units); }
  // Companies form themselves: a new unit joins the newest company from its kind of factory (infantry, armour, air,
  // super-heavy) until it holds eight; units from one factory come out together, so a company starts in one place.
  joinCompany(d: Division, u: Unit) {
    const line = DEF[u.type]?.from, c = [...d.companies].reverse().find((c) => DEF[c[0].type]?.from === line && c.length < CO_SIZE);
    if (c) c.push(u); else d.companies.push([u]);
  }
  // keep companies true to the division: drop who left, place anyone not in one (a new card, an old save), and fold a
  // company worn below three into a sister company with room
  tidyCompanies(d: Division) {
    const inDiv = new Set(d.units);
    d.companies = (d.companies ?? []).map((c) => c.filter((u) => inDiv.has(u))).filter((c) => c.length);
    const placed = new Set(d.companies.flat());
    for (const u of d.units) if (!placed.has(u)) this.joinCompany(d, u);
    for (const c of [...d.companies]) {
      if (c.length >= 3) continue;
      const to = d.companies.find((o) => o !== c && DEF[o[0].type]?.from === DEF[c[0].type]?.from && o.length + c.length <= CO_SIZE);
      if (to) { to.push(...c); d.companies = d.companies.filter((o) => o !== c); }
    }
  }
  // pick a group (a division or a company); picking it again goes there
  pickGroup(us: Unit[]) {
    if (!us.length) return;
    const again = us.every((u) => u.selected);
    this.select(us, false); this.selBld = null;
    if (again) this.centre(us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.y, 0) / us.length);
  }
  // An attacking division's next move: the nearest enemy building it knows of, else the nearest enemy it can see, else
  // the enemy's home ground (to find them), marched to in formation, fighting whatever is in the way
  pushOn(d: Division) {
    const us = d.units.filter((u) => this.alive(u)); if (!us.length) { d.attack = false; return; }
    const cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length;
    let best: [number, number] | null = null, bd = 1e12, aim: Bld | null = null;
    for (const b of this.blds) if (this.hostile(0, b.team) && b.team !== MARAUDER && b.seen && b.dying < 0 && b.max > 0) { const x = (b.cx + b.w / 2) * CELL, y = (b.cy + b.h / 2) * CELL, dd = dm.hypot(x - cx, y - cy); if (dd < bd) { bd = dd; best = [x, y]; aim = b; } }
    if (!best) for (const o of this.units) if (this.hostile(0, o.team) && o.team !== MARAUDER && this.spot(o)) { const dd = dm.hypot(o.x - cx, o.y - cy); if (dd < bd) { bd = dd; best = [o.x, o.y]; } }
    if (!best) { const foe = this.sides.find((s) => this.hostile(0, s) && !this.out.has(s)); if (foe === undefined) { d.attack = false; return; } const [bx, by] = this.terrain.bases[this.baseOf(foe)]; best = [bx * CELL, by * CELL]; }
    this.orderUnits(us, best[0], best[1], true, true);
    if (aim) for (const u of us) u.strike = aim; // the building it's going for: hit it the moment it's in reach, then press on
  }
  updateDivisions() {
    for (const d of this.divisions) if (d && d.units.some((u) => u.gone)) { d.units = d.units.filter((u) => !u.gone); d.fresh = d.fresh.filter((o) => !o.gone); d.companies = (d.companies ?? []).map((c) => c.filter((o) => !o.gone)).filter((c) => c.length); } // (soldiers gone into a bunker or a camp, or a beaten side's, leave the card: only a death took them off)
    for (const d of this.divisions) if (d?.attack && d.units.length && d.units.filter((u) => !u.goal && !u.path.length && !u.target).length >= d.units.length * 0.7) this.pushOn(d); // arrived and nothing left to shoot: on to the next
    const mid = (d: Division) => [d.units.reduce((s, u) => s + u.x, 0) / d.units.length, d.units.reduce((s, u) => s + u.y, 0) / d.units.length];
    for (const d of this.divisions) { // a division worn below six (not one you formed, nor the one taking new troops) joins the nearest other one
      if (!d || d.feed || !d.units.length || d.units.length >= 6) continue;
      const [x, y] = mid(d), to = this.divisions.filter((o) => o && o !== d && o.units.length).sort((a, b) => { const [ax, ay] = mid(a!), [bx, by] = mid(b!); return dm.hypot(ax - x, ay - y) - dm.hypot(bx - x, by - y); })[0];
      if (to) { to.units.push(...d.units); d.units = []; d.fresh = []; d.companies = []; }
    }
    for (const d of this.divisions) if (d) this.tidyCompanies(d);
    for (const d of this.divisions) { // a division in two places becomes two divisions (if a card is free): its veterans in two groups
      // far apart (each 8 or more), or grown past twice the size. The far group goes; troops still marching to it don't count.
      const k = this.divisions.findIndex((v) => !v || !v.units.length);
      if (!d || k < 0) continue;
      const fresh = new Set(d.fresh), groups = this.clusters(d.units.filter((u) => !fresh.has(u)), 30 * CELL);
      let moved: Unit[] = [];
      if (groups.length > 1 && groups[1].length >= 8) moved = groups.slice(1).flat();
      else if (d.units.length > DIV_SIZE * 2) { while (d.companies.length > 1 && moved.length < d.units.length / 2) moved.push(...d.companies.pop()!); }
      if (!moved.length) continue;
      const out = new Set(moved); d.units = d.units.filter((u) => !out.has(u)); d.fresh = d.fresh.filter((u) => !out.has(u));
      this.divisions[k] = { units: moved, fresh: [], since: 0, feed: false, companies: [] }; this.tidyCompanies(this.divisions[k]!);
    }
    const general = this.computerLeads; // (AUTOPILOT: the general moves the army; marching new troops to the cards took them out of its hands, so it never had a wave to send)
    for (const d of this.divisions) {
      if (!d || !d.fresh.length || (d.fresh.length < 6 && this.time - d.since < 45)) continue;
      const vets = d.units.filter((u) => !d.fresh.includes(u)), go = d.fresh; d.fresh = [];
      if (!vets.length || general) continue;
      const cx = vets.reduce((s, u) => s + u.x, 0) / vets.length, cy = vets.reduce((s, u) => s + u.y, 0) / vets.length;
      this.orderUnits(go, cx, cy, true, true); // off to the front, together
    }
  }
  // ---- banners and strips ----
  // A big centred banner for the moments that matter (last stands, a charged uplink, a lake
  // running dry), and strips across the top for any last-stand countdowns.
  banner: { title: string; sub: string; t: number; c: string } | null = null;
  // The war room (see hud.ts): the fronts across the top of the battlefield, and what's waiting on you down its right
  hudx = new Hud(this); frontsH = 0;
  clearX() { return this.hints && !this.lesson && this.goals.some((_, i) => !this.goalDone[i]) ? 240 : 6; } // keep clear of the NEXT STEPS box
  drawWarRoom() {
    const W = this.FW - SB;
    this.hudx.update();
    if (this.phone) { this.frontsH = 0; this.hudx.badges = []; return; } // (a phone has no room for a strip of cards: its own pieces cover idle builders and low power, see drawPhone)
    this.frontsH = this.hudx.drawFronts(this.ctx, this.clearX(), W - 6, 4);
    this.hudx.drawBadges(this.ctx, W - 4, 4 + this.frontsH);
  }
  drawWarTip() { // what a card or badge under the mouse means
    const M = this.mouse, tip = this.hudx.tip(M.x, M.y); if (!tip) return;
    const r = this.hudx.hit(M.x, M.y)!, f = ('born' in r ? r.rect : r) as { x: number; y: number; w: number; h: number };
    this.drawNote(tip[0], tip[1], Math.min(this.FW - SB - 4, Math.max(174, f.x + f.w)), f.y + f.h + 3);
  }
  // A phone's one voice: whatever matters most right now, in one line at the top between the money and the radar, never
  // over the battle. A last stand first, then an alert, then the battle's banner, then the radio (a tip, news; a unit's reply is heard,
  // not printed), then a medal, then the next step. Something with a place (an alert, a gold rush) ends in > and a tap goes
  // there; an alert stays up 6 seconds. Long words page two lines at a time.
  goalNote = ''; newsAlert: { who: string; line: string } | null = null; // goalNote: the next step, while it's new; newsAlert: the last alert's words, held 6 seconds
  newsItem(): { head: string; line: string; c: string; at?: [number, number] | null } | null {
    const mine = [...this.lastStand].find(([t]) => this.friendly(t)), other = [...this.lastStand].find(([t]) => !this.friendly(t));
    const clock = (until: number) => { const s = Math.max(0, Math.ceil(until - this.time)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    if (mine) return { head: 'LAST STAND', line: `RAISE A FIELD COMMAND  ${clock(mine[1])}`, c: C.bad };
    const look = (l: string) => /CLICK ALERT/i.test(l), strip = (l: string) => l.replace(/\s*\(CLICK ALERT[^)]*\)/i, '').toUpperCase();
    const ak = this.alertAt ? String(this.alertAt) : ''; if (ak !== this.alertSeen) { this.alertSeen = ak; this.alertAt0 = performance.now(); this.newsAlert = null; }
    const b = this.bark, said = b.t > 0 && b.line.toUpperCase() !== this.replied.toUpperCase();
    if (said && look(b.line) && this.alertAt) this.newsAlert = { who: b.who, line: b.line };
    if (this.newsAlert && this.alertAt && performance.now() - this.alertAt0 < 6000) return { head: this.newsAlert.who.toUpperCase(), line: strip(this.newsAlert.line), c: C.bad, at: this.alertAt }; // (danger before news)
    if (this.banner) return { head: this.banner.title, line: strip(this.banner.sub), c: this.banner.c, at: look(this.banner.sub) ? this.alertAt : null };
    if (said) return { head: b.who.toUpperCase(), line: strip(b.line), c: C.gold };
    const q = this.service.toasts.find((t) => this.time - t.t < 6); if (q) { const [h, n] = toastWords(q); return { head: h, line: n, c: C.gold }; }
    if (other) return { head: `${['BLUE', 'RED', '', 'GREEN', 'GOLD'][other[0]]} LAST STAND`, line: clock(other[1]), c: C.gold };
    if (this.goalNote) return { head: 'NEXT', line: this.goalNote, c: C.gold };
    return null;
  }
  drawNews() {
    const n = this.newsItem(); if (!n) { this.capLine = ''; return; }
    const ctx = this.ctx, p = this.buttons.find((b) => b.id === 'pause'), x0 = p ? p.x + p.w + 4 : 112, x1 = this.FW - MINI.s - 10, room = x1 - x0, go = !!n.at, head = n.head + ': ';
    const rows: string[] = []; let row = head;
    for (const word of n.line.split(' ')) { const t = row + (row === head ? '' : ' ') + word; if (textWidth(t) > room - 14 - (go ? 10 : 0) && row !== head) { rows.push(row); row = word; } else row = t; }
    rows.push(row);
    const key = head + n.line; if (this.capLine !== key) { this.capLine = key; this.capT = performance.now(); } // two lines at a time, a page every 2.6 seconds: a word, not a wall
    const pages = Math.ceil(rows.length / 2), page = Math.min(pages - 1, Math.floor((performance.now() - this.capT) / 2600));
    const shown = rows.slice(page * 2, page * 2 + 2), w = Math.min(room, Math.max(...shown.map((r) => textWidth(r))) + 14 + (go ? 10 : 0)), h = Math.max(22, shown.length * 10 + 4), x = Math.round(x0 + (room - w) / 2), y = 3;
    panel(ctx, x, y, w, h); ctx.fillStyle = n.c; ctx.fillRect(x + 1, y + 1, 2, h - 2);
    const ty = y + Math.round((h - shown.length * 10) / 2) + 1;
    shown.forEach((r, i) => { if (i === 0 && page === 0) { text(ctx, head, x + 8, ty, n.c, 1, C.ink); text(ctx, r.slice(head.length), x + 8 + textWidth(head), ty, C.cream, 1, C.ink); } else text(ctx, r, x + 8, ty + i * 10, C.cream, 1, C.ink); });
    if (pages > 1) for (let k = 0; k < pages; k++) { ctx.fillStyle = k === page ? C.gold : C.metalLL; ctx.fillRect(x + w - 6 - (go ? 10 : 0) - (pages - k) * 4, y + h - 3, 2, 1); } // (which page)
    if (go) { text(ctx, '>', x + w - 11, y + Math.round(h / 2) - 3, C.gold, 1, C.ink); this.buttons.push({ id: 'alert', x, y, w, h, label: '' }); } // (a tap looks there)
    this.hudRects.push({ x, y, w, h });
  }
  drawBanners() {
    const now = performance.now(), step = Math.min(0.1, (now - (this.bannerAt || now)) / 1000); this.bannerAt = now; // (by the clock: counted in frames, a slow phone kept it up three times as long)
    if (this.banner && (this.banner.t -= step) <= 0) this.banner = null;
    if (this.phone) { this.drawNews(); return; }
    const ctx = this.ctx, W = this.FW - SB; // centred over the battlefield, not the side panel
    const lines: [string, string][] = []; // strips across the top: any last stands
    for (const [t, until] of this.lastStand) { // last stands: a countdown everyone can see
      const s = Math.max(0, Math.ceil(until - this.time)), clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, mine = this.friendly(t);
      lines.push([mine ? `LAST STAND: RAISE A FIELD COMMAND   ${clock}` : `${['BLUE', 'RED', '', 'GREEN', 'GOLD'][t]} LAST STAND   ${clock}`, mine && Math.floor(this.time * 2) % 2 ? C.bad : mine ? C.cream : C.gold]);
    }
    const clearX = this.clearX();
    lines.forEach(([line, c], k) => { const w = textWidth(line) + 14, x = Math.max(clearX, Math.round((W - w) / 2)), y = 6 + this.frontsH + k * 18; panel(ctx, x, y, w, 15); text(ctx, line, x + 7, y + 4, c, 1, C.ink); });
    if (this.banner) { // the banner: big, centred, fading out
      const b = this.banner, a = Math.min(1, b.t);
      ctx.globalAlpha = a;
      const tw = textWidth(b.title) * 2, sw = textWidth(b.sub), bw = Math.max(tw, sw), x = Math.round((W - tw) / 2), y = Math.round(this.FH * 0.2);
      ctx.fillStyle = 'rgba(8,9,10,0.6)'; ctx.fillRect(Math.round((W - bw) / 2) - 12, y - 6, bw + 24, 36); // wide enough for the longer line
      text(ctx, b.title, x, y, b.c, 2, C.ink); text(ctx, b.sub, Math.round((W - sw) / 2), y + 20, C.cream, 1, C.ink);
      ctx.globalAlpha = 1;
    }
  }
  // ---- anti-sprawl: occupation, cut-off alerts ----
  raided = new Map<number, number>(); // squares of each side's land that enemy soldiers stand on (they don't pay)
  lastLinked = 0; lastHubs = 0; cutT = 0;
  checkOccupation() {
    const t = this.terrain, own = this.territory.owner, mark = new Uint8Array(N * N);
    this.raided.clear();
    for (const u of this.units) {
      if (!u.def.weapon || u.def.air || u.team === 2) continue;
      const cx = t.cellOf(u.x), cy = t.cellOf(u.y);
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const x = cx + dx, y = cy + dy; if (!t.inside(x, y) || dx * dx + dy * dy > 10) continue;
        const i = t.idx(x, y), o = own[i]; if (o < 0 || mark[i] || !this.hostile(o, u.team)) continue;
        mark[i] = 1; this.raided.set(o, (this.raided.get(o) ?? 0) + 1);
      }
    }
    // your network losing a big piece at once, or a hub falling: say so, and which way
    const mine = this.blds.filter((b) => b.team === 0 && b.dying < 0 && b.type !== 'wall' && b.rise >= 1), linked = mine.filter((b) => this.territory.linked.has(b)), hubs = this.hubs(0); // (a camp on the move still counts)
    if (this.time > this.cutT && (this.lastLinked - linked.length >= 4 || hubs < this.lastHubs)) {
      const lost = mine.filter((b) => !this.territory.linked.has(b));
      const [bx, by] = this.terrain.bases[this.baseOf(0)];
      const mx = lost.length ? lost.reduce((s, b) => s + b.cx, 0) / lost.length : bx, my = lost.length ? lost.reduce((s, b) => s + b.cy, 0) / lost.length : by;
      const a = dm.atan2(my - by, mx - bx), dir = ['eastern', 'south-eastern', 'southern', 'south-western', 'western', 'north-western', 'northern', 'north-eastern'][((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
      this.warn(hubs < this.lastHubs ? 'A Field Command has fallen! Our network is breaking up.' : `Our ${dir} network has been cut!`, [(mx + 1) * CELL, (my + 1) * CELL]);
      this.cutT = this.time + 15;
    }
    this.lastLinked = linked.length; this.lastHubs = hubs;
  }
  // ---- chain explosions and forest fires ----
  // A blast that hurts everything nearby (any side), scorches the ground, flattens trees and lights the woods.
  blowUp(gx: number, gy: number, r: number, dmg: number) {
    const [sx, sy] = this.scr({ x: gx, y: gy });
    this.blasts.push({ x: sx, y: sy - 4, t: 0, size: r * 0.7 });
    this.near(gx, gy, r, (u) => { const d = dm.hypot(u.x - gx, u.y - gy); if (d < r && u.team !== 2) this.damage(u, dmg * (1 - d / r), 2, null as any); });
    for (const b of [...this.blds]) if (b.max > 0 && b.dying < 0) { const d = this.reach(gx, gy, b); if (d < r * 0.8) this.damage(b, dmg * (1 - d / r), 2, null as any); }
    this.scorch(sx, sy, r * 0.7); this.knockTrees(gx, gy, r);
    this.quake(Math.min(1, r / 100), sx, sy);
    for (let i = 0; i < 4; i++) this.fires.push({ x: sx + (fx() - 0.5) * r * 0.8, y: sy + (fx() - 0.5) * r * 0.4, t: 8 + fx() * 8, s: 8 });
    this.ignite(gx, gy);
  }
  // Fire in the woods: a burning square lights its neighbours now and then, burns its trees down and
  // hurts whoever is in it, then goes out. Capped, so it can't take the whole map.
  burning = new Map<number, number>(); fireT = 0;
  ignite(gx: number, gy: number) {
    const t = this.terrain, cx = t.cellOf(gx), cy = t.cellOf(gy);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x = cx + dx, y = cy + dy; if (t.inside(x, y) && t.forest[t.idx(x, y)] && this.burning.size < 300 && !this.burning.has(t.idx(x, y))) this.lightSquare(t.idx(x, y)); }
  }
  lightSquare(i: number) {
    const x = i % N, y = (i / N) | 0;
    this.burning.set(i, 9 + Math.random() * 5);
    const [sx, sy] = toScreen((x + 0.5) * CELL, (y + 0.5) * CELL);
    this.fires.push({ x: sx, y: sy - 6, t: 10 + fx() * 4, s: 9 });
    this.knockTrees((x + 0.5) * CELL, (y + 0.5) * CELL, 14);
  }
  updateFire(dt: number) {
    if (!this.burning.size || (this.fireT -= dt) > 0) return;
    this.fireT = 0.5;
    const t = this.terrain;
    if (fx() < 0.15) { const [i] = [...this.burning.keys()].slice(-1); audio.fx('fire', (i % N + 0.5) * CELL, (((i / N) | 0) + 0.5) * CELL); }
    for (const [i, left] of [...this.burning]) {
      const x = i % N, y = (i / N) | 0;
      if (left - 0.5 <= 0) { this.burning.delete(i); t.forest[i] = 0; t.changedAt(i); continue; }
      this.burning.set(i, left - 0.5);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (!t.inside(nx, ny)) continue; const j = t.idx(nx, ny); if (t.forest[j] && !this.burning.has(j) && this.burning.size < 300 && Math.random() < FIRE_SPREAD) this.lightSquare(j); }
      this.near((x + 0.5) * CELL, (y + 0.5) * CELL, 20, (u) => { if (!u.def.air && t.cellOf(u.x) === x && t.cellOf(u.y) === y) this.damage(u, (u.def.vehicle ? 6 : 14) * 0.5, 2, null as any); });
    }
  }
  // ---- marauders ----
  // Marauders hold the map's richer prizes and a few camps of their own. They never roam: guns dig
  // in around a valuable site (more for a richer one), and each camp is a pair of guns and a squad
  // that guard their ground and drift back to it. Clearing a camp pays a bounty to whoever does it.
  // Everything is placed in the map's symmetric sets, so every side faces the same.
  camps: { x: number; y: number; units: Unit[]; blds: Bld[]; done: boolean }[] = [];
  marauderT = 0;
  placeMarauders() {
    const t = this.terrain, mid = N / 2, B = MARAUDER;
    const gun = (key: string, x: number, y: number) => (this.autoPlace(key, B, x, y) ? this.blds[this.blds.length - 1] : null);
    // Every gun is laid for one copy of its symmetric set and copied exactly to the twins (laid one by one, rounding and the search
    // order left half of them a square or more off their twin's spot, and the uplink's all faced east, its cannon 7 squares nearer one base)
    const twinOf = (key: string, cx: number, cy: number, o: number): [number, number] | null => { // a gun's spot turned or mirrored to twin o (guns are square: they turn exactly)
      const d = DEF[key], c = [[cx, cy], [cx + d.w! - 1, cy + d.h! - 1]].map(([x, y]) => t.orbit([x, y])[o]);
      return [Math.min(c[0][0], c[1][0]), Math.min(c[0][1], c[1][1])];
    };
    const lay = (plan: [string, number, number][], twins: number[]) => { // guns for the first copy (key, spot it aims for), then each twin's copy of what was laid
      const laid: [string, number, number][] = [], out: Bld[] = [];
      for (const [k, x, y] of plan) { const g = gun(k, x, y); if (g) { laid.push([k, g.cx, g.cy]); out.push(g); } }
      for (const o of twins) for (const [k, x, y] of laid) { const [tx, ty] = twinOf(k, x, y, o)!; const g = this.fits(k, tx, ty) ? (this.addBld(k, B, tx, ty, DEF[k].w!, DEF[k].h!, DEF[k].name), this.blds[this.blds.length - 1]) : gun(k, tx, ty); if (g) out.push(g); }
      return out;
    };
    const centre = (b: Bld): [number, number] => [b.cx + (b.w - 1) / 2, b.cy + (b.h - 1) / 2], all = t.orbit([0, 0]).length;
    const done = new Set<Bld>();
    for (const s of this.blds.filter((b) => b.team === 2 && SITE_GUNS[b.type] && (b.type === 'uplink' || dm.hypot(b.cx - mid, b.cy - mid) > t.island + 4))) { // guns round the valuable sites, facing the middle (in the citadel only the uplink has them: its bunkers guard the rest)
      if (done.has(s)) continue;
      const flank = t.flanks.some(([fx, fy]) => dm.hypot(s.cx - fx, s.cy - fy) < 8); // a flank compound is one prize: two guns at its depot, so it's worth a real push but not a siege
      const cx = s.cx + s.w / 2, cy = s.cy + s.h / 2;
      if (s.type === 'uplink') { // the middle is its own twin: guns in a set the map's turn maps onto itself, a guard tower and a cannon for each base's quarter (one cannon each where four share it)
        const [b0x, b0y] = t.bases[0], a = dm.atan2(b0y - cy, b0x - cx), kinds = all > 2 ? ['emplacement'] : ['guardTower', 'emplacement'];
        lay(kinds.map((k, i) => [k, Math.round(cx + dm.cos(a + (i - (kinds.length - 1) / 2) * 1.2) * 4.5 - 0.5), Math.round(cy + dm.sin(a + (i - (kinds.length - 1) / 2) * 1.2) * 4.5 - 0.5)] as [string, number, number]), t.orbit([0, 0]).map((_, o) => o).slice(1));
        done.add(s); continue;
      }
      const n = flank ? (s.type === 'fuelDepot' ? 2 : 0) : SITE_GUNS[s.type], a0 = dm.atan2(mid - cy, mid - cx);
      const [sx, sy] = centre(s), twins: number[] = [];
      t.orbit([sx, sy]).forEach(([x, y], o) => { if (!o) return; const tw = this.blds.find((b) => b !== s && b.team === 2 && b.type === s.type && !done.has(b) && dm.hypot(centre(b)[0] - x, centre(b)[1] - y) < 0.6); if (tw) { twins.push(o); done.add(tw); } });
      done.add(s);
      lay(Array.from({ length: n }, (_, k) => { const a = a0 + (k - (n - 1) / 2) * 1.5; return [k === 1 ? 'emplacement' : 'guardTower', Math.round(cx + dm.cos(a) * 4.5 - 0.5), Math.round(cy + dm.sin(a) * 4.5 - 0.5)] as [string, number, number]; }), twins);
    }
    // camps: open ground away from bases, the middle and other prizes, near scrap, oil or a river crossing
    const open = (x: number, y: number) => { for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { if (!t.inside(x + dx, y + dy)) return false; const i = t.idx(x + dx, y + dy), ty = t.type[i]; if (t.occupied[i] || t.elev[i] === 1 || (ty !== T.GRASS && ty !== T.DIRT && ty !== T.SCRAP)) return false; } return true; };
    const score = (x: number, y: number) => {
      if (!open(x, y) || t.bases.some(([bx, by]) => dm.hypot(bx - x, by - y) < 45) || dm.hypot(mid - x, mid - y) < 24 || t.villages.some(([vx, vy]) => dm.hypot(vx - x, vy - y) < 14) || this.blds.some((b) => b.team !== 2 || CAPTURE[b.type] ? dm.hypot(b.cx - x, b.cy - y) < 10 : false) || this.camps.some((c) => dm.hypot(c.x - x, c.y - y) < 30)) return -1;
      let v = 1;
      for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) if (t.inside(x + dx, y + dy)) { const ty = t.type[t.idx(x + dx, y + dy)]; if (ty === T.SCRAP) v += 0.15; if (ty === T.BRIDGE || ty === T.FORD) v += 0.8; }
      for (const o of t.oil) if (dm.hypot(o.cx - x, o.cy - y) < 10) v += 2;
      return v;
    };
    for (let set = 0; set < 2; set++) {
      let best: [number, number] | null = null, bs = 0;
      for (let y = 8; y < N - 8; y += 3) for (let x = 8; x < N - 8; x += 3) { const v = score(x, y); if (v > bs) { bs = v; best = [x, y]; } }
      if (!best) break;
      const [x0, y0] = best, first: [string, number, number][] = [], squad: [string, number, number][] = [];
      for (const [k, dx, dy] of [['guardTower', 2, -1], ['emplacement', -3, 1]] as [string, number, number][]) { const b = gun(k, x0 + dx, y0 + dy); if (b) first.push([k, b.cx, b.cy]); }
      for (const [k, n] of [['rifle', 3], ['rocket', 2], ['scout', 1]] as [string, number][]) for (let i = 0; i < n; i++) squad.push([k, x0 + dm.cos(i * 2.1 + k.length) * 2, y0 + dm.sin(i * 2.1 + k.length) * 2]); // (in squares)
      t.orbit(best).forEach(([x, y], o) => { // each twin camp: the first one's guns and squad, turned or mirrored with the map
        const camp = { x: (x + 0.5) * CELL, y: (y + 0.5) * CELL, units: [] as Unit[], blds: [] as Bld[], done: false };
        for (const [k, gx, gy] of first) { const [tx, ty] = o ? twinOf(k, gx, gy, o)! : [gx, gy]; const b = !o ? this.blds.find((q) => q.team === B && q.type === k && q.cx === gx && q.cy === gy) ?? null : this.fits(k, tx, ty) ? (this.addBld(k, B, tx, ty, DEF[k].w!, DEF[k].h!, DEF[k].name), this.blds[this.blds.length - 1]) : gun(k, tx, ty); if (b) camp.blds.push(b); }
        for (const [k, ux, uy] of squad) { const [px, py] = t.orbit([ux, uy])[o]; const u = this.addUnit(k, B, (px + 0.5) * CELL, (py + 0.5) * CELL); u.home = [u.x, u.y]; camp.units.push(u); }
        this.camps.push(camp);
      });
    }
  }
  // Twice a second-ish: marauders wander back to their posts; a cleared camp pays its bounty.
  updateMarauders() {
    for (const u of this.units) if (u.team === MARAUDER && u.home && !u.target && !u.goal && dm.hypot(u.x - u.home[0], u.y - u.home[1]) > 5 * CELL) { u.goal = [u.home[0], u.home[1]]; u.path = this.route(u, u.home[0], u.home[1]); }
    for (const c of this.camps) {
      if (c.done || c.units.some((u) => u.hp > 0 && !u.gone) || c.blds.some((b) => b.dying < 0 && !b.gone)) continue;
      c.done = true;
      const near: Record<number, number> = {}; // the side with the most armed units close by cleared it
      this.near(c.x, c.y, 14 * CELL, (u) => { if (u.team !== 2 && u.team !== MARAUDER && u.def.weapon) near[u.team] = (near[u.team] ?? 0) + 1; });
      const who = Number(Object.entries(near).sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1);
      if (who < 0) continue;
      this.prods[who].credits += CAMP_BOUNTY;
      if (who === 0) this.stats.bounties++;
      if (who === 0) { this.bark = { who: 'Marauder camp', line: `Cleared! Bounty: +$${CAMP_BOUNTY}.`, t: 3 }; }
      const [sx, sy] = this.scr(c);
      for (let i = 0; i < 12; i++) this.puffs.push({ x: sx + (fx() - 0.5) * 20, y: sy - 4, vx: (fx() - 0.5) * 14, vy: -14, t: 0, life: 0.8, c: '#ffd040', s: 1 });
    }
  }
  // ---- concealment ----
  // Hidden from an alliance? Riflemen, rockets, grenadiers and field guns are while standing still in forest and not shooting. Anything hostile close by, a scout or guard
  // tower a bit further, or a radar tower further still, spots them.
  hid(u: Unit, team: number) { return ((u.cloak >> this.ally[team]) & 1) === 1; }
  spot(u: Unit) { return this.friendly(u.team) || (this.sees(u.x, u.y) && !this.hid(u, 0)); } // can you see it?
  cloakT = 0;
  updateCloak() {
    const t = this.terrain, eyes = this.blds.filter((b) => (b.type === 'guardTower' ? b.rise >= 1 && b.dying < 0 && b.team !== 2 && !((b.stun ?? 0) > this.time) : b.type === 'radar' && this.radars.includes(b))); // (a radar only while it works: an EMP, or no power, blinds it)
    const groups = [...new Set(this.sides.map((s) => this.ally[s]))];
    for (const u of this.units) {
      u.cloak = 0;
      if (u.team === 2 || u.hp <= 0) continue;
      const ci = t.idx(t.cellOf(u.x), t.cellOf(u.y)), woods = t.forest[ci] > 0, scrub = !woods && this.nations(u.team) && (t.type[ci] === T.GRASS || t.type[ci] === T.DIRT); // (WILD WEST: the Nations hide in open scrub too, though seen from further off)
      const camo = CAMO.has(u.type) && u.team !== MARAUDER && !u.moving && !u.ride && this.time - u.firedAt > 3 && (woods || scrub);
      if (!camo) continue;
      const nearR = (scrub ? HIDE_SEEN : DETECT.near) * CELL;
      let mask = 0; for (const g of groups) if (g !== this.ally[u.team]) mask |= 1 << g;
      this.near(u.x, u.y, DETECT.scout * CELL, (o) => { if (o.team === 2 || !this.hostile(o.team, u.team)) return; const d = dm.hypot(o.x - u.x, o.y - u.y); if (d < nearR || (o.type === 'scout' && d < DETECT.scout * CELL)) mask &= ~(1 << this.ally[o.team]); });
      for (const b of eyes) if (this.hostile(b.team, u.team) && dm.hypot((b.cx + b.w / 2) * CELL - u.x, (b.cy + b.h / 2) * CELL - u.y) < DETECT[b.type] * CELL) mask &= ~(1 << this.ally[b.team]);
      u.cloak = mask;
    }
    // anyone aiming at something that just vanished loses it
    for (const o of this.units) if (o.target && this.isUnit(o.target) && this.hid(o.target, o.team)) o.target = null;
    for (const b of this.blds) if (b.target && this.isUnit(b.target) && this.hid(b.target, b.team)) b.target = null;
  }

  // ---- construction ----
  startSite(b: Bld) { b.rise = 0; b.hp = Math.max(1, b.max * 0.1); b.job = ++this.jobSeq; } // each site joins the end of its side's build queue
  // send a builder to the nearest open cell around a site (the closest edge may be walled in)
  assignSite(u: Unit, b: Bld) {
    if (u.buildSite !== b) u.siteTries = 0;
    u.buildSite = b;
    const t = this.terrain, spots: [number, number][] = [];
    for (let y = b.cy - 1; y <= b.cy + b.h; y++) for (let x = b.cx - 1; x <= b.cx + b.w; x++)
      if ((x < b.cx || y < b.cy || x >= b.cx + b.w || y >= b.cy + b.h) && t.open(x, y, u.def.crush)) spots.push([(x + 0.5) * CELL, (y + 0.5) * CELL]);
    spots.sort((p, q) => dm.hypot(p[0] - u.x, p[1] - u.y) - dm.hypot(q[0] - u.x, q[1] - u.y));
    u.stuck = 0; u.queue = [];
    if (!spots[0]) return;
    u.goal = spots[0]; u.path = [];
    // The nearest few open spots beside it, each tried while this frame's share of route planning lasts
    // (past it, the builder plans its own way in a moment). A search that falls short ends as near as it
    // could get, so any spot it ends beside will do; the first searches far, the rest only nearby.
    for (let k = 0; k < Math.min(4, spots.length) && pathStats.work < PATH_WORK; k++) {
      const [gx, gy] = spots[k], path = findPath(t, u.x, u.y, gx, gy, u.def.crush, k ? REPLAN : undefined), end = path[path.length - 1];
      const at = end && spots.find(([sx, sy]) => dm.hypot(end[0] - sx, end[1] - sy) < CELL);
      if (at) { u.goal = at; u.path = path; return; }
      if (!k) u.path = path; // none reached: head as near as the first search got
    }
  }
  cancelSite(b: Bld, quiet = false) {
    const d = DEF[b.type];
    if (d) this.prods[b.team].credits += Math.round(d.cost * (this.nations(b.team) ? LODGE_COST : 1) * b.rise);
    this.dropBld(b);
    this.clearSpot(b); // (its squares free again, and a derrick's oil)
    this.terrain.changed(b.cx, b.cy, b.cx + b.w - 1, b.cy + b.h - 1);
    if (b === this.selBld) this.selBld = null;
    if (!quiet) audio.click();
  }
  // A side's build queue: its unfinished sites, oldest first (a wall line is one job, laid block by block).
  queueOf(team: number) {
    const jobs = new Map<number, Bld[]>();
    for (const b of this.blds) if (b.team === team && b.rise < 1 && b.dying < 0 && b.max > 0 && b.type !== 'bridge' && !b.camp && !(b.blocked! > this.time)) { const k = b.job ?? 0, l = jobs.get(k); if (l) l.push(b); else jobs.set(k, [b]); }
    return [...jobs.values()];
  }
  // The next job for a free builder, weighing how far it is against its place in line (a site next door beats the
  // oldest one across the map; each place further back counts as six squares). It won't set out on a long trip to a site
  // a builder already busy nearby will reach sooner once it's done; it lends a hand (three to a site) only close by;
  // and it skips sites it couldn't get to lately. near: how far it will go at all (a resting builder only next door).
  // a builder's home: the Field Command it works for, or (if that's gone, or it never had one) the nearest of its side's
  homeOf(u: Unit): Bld | null {
    const b = u.base;
    if (b && this.alive(b) && b.team === u.team && b.rise >= 1 && b.dying < 0) return b;
    let best: Bld | null = null, bd = Infinity;
    for (const o of this.blds) if (o.team === u.team && o.type === 'fieldCommand' && o.rise >= 1 && o.dying < 0) { const d = dm.hypot(o.cx - u.x / CELL, o.cy - u.y / CELL); if (d < bd) { bd = d; best = o; } }
    return (u.base = best);
  }
  // the Field Command nearest a spot, within r squares
  hubNear(team: number, x: number, y: number, r: number): Bld | null {
    let best: Bld | null = null, bd = r;
    for (const o of this.blds) if (o.team === team && o.type === 'fieldCommand' && o.rise >= 1 && o.dying < 0) { const d = dm.hypot(o.cx + o.w / 2 - x / CELL, o.cy + o.h / 2 - y / CELL); if (d < bd) { bd = d; best = o; } }
    return best;
  }
  // A builder ordered with no Field Command picked comes out where it's needed: at the one with the most sites waiting
  // round it for each builder it has (it used to be any of them, often across the map from the work)
  neediest(team: number, fs: Bld[]): Bld | null {
    const q = this.queueOf(team).flat(), crew = this.builders(team);
    let best: Bld | null = null, bn = 0;
    for (const f of fs) { const n = q.filter((b) => this.nearHome(b, f)).length - crew.filter((u) => this.homeOf(u) === f).length; if (n > bn) { bn = n; best = f; } }
    return best;
  }
  nearHome(b: Bld, h: Bld | null) { return !!h && dm.hypot(b.cx + b.w / 2 - (h.cx + h.w / 2), b.cy + b.h / 2 - (h.cy + h.h / 2)) <= HOME_R; }
  nextJob(u: Unit, q: Bld[][], ai: boolean, near = Infinity) {
    // loyal to its base: it takes jobs round its own Field Command; one out past every base goes to the builders whose base is
    // nearest it (so a far site still gets built), and a site round another base is that base's builders' work
    const home = this.homeOf(u), homes = [...new Set(this.builders(u.team).map((o) => this.homeOf(o)).filter((h): h is Bld => !!h))];
    const mine = (b: Bld) => { if (!home || this.nearHome(b, home)) return true; if (homes.some((h) => this.nearHome(b, h))) return false; const nh = homes.reduce((p, c) => (dm.hypot(c.cx - b.cx, c.cy - b.cy) < dm.hypot(p.cx - b.cx, p.cy - b.cy) ? c : p)); return nh === home; };
    const on = new Map<Bld, number>(); for (const o of this.units) if (o.buildSite) on.set(o.buildSite, (on.get(o.buildSite) ?? 0) + 1);
    const busy = this.builders(u.team).filter((o) => o !== u && o.buildSite && !o.hold), claimed = new Set<Unit>();
    const doneIn = (o: Unit) => { const b = o.buildSite!; return b.rise < 1 ? ((1 - b.rise) * (DEF[b.type]?.time ?? 10)) / Math.max(1, on.get(b) ?? 1) : 4; }; // seconds till it's free
    let best: Bld | null = null, bs = Infinity, rank = 0;
    for (const j of q) {
      const crew = j.reduce((n, b) => n + (on.get(b) ?? 0), 0), open = j.filter((b) => !((u.cant.get(b) ?? 0) > this.time) && mine(b));
      const place = crew ? -1 : rank++;
      if (!open.length) continue;
      const free = open.filter((b) => !on.get(b)), b = (free.length ? free : open).reduce((p, c) => (this.reach(u.x, u.y, c) < this.reach(u.x, u.y, p) ? c : p));
      const d = this.reach(u.x, u.y, b) / CELL;
      if (d > near) continue;
      let score: number;
      if (!crew) {
        const sooner = d > 12 && busy.find((o) => !claimed.has(o) && doneIn(o) + this.reach(o.x, o.y, b) / o.def.speed < ((d * CELL) / u.def.speed) * 0.7);
        if (sooner) { claimed.add(sooner); continue; } // leave it to the one nearby
        score = d + 6 * place;
      } else if (crew < 3 && d < 15) score = d + 12;
      else continue;
      if (ai && j[0].type === 'wall') score += 200; // the computer lays its sandbags last
      if (score < bs) { bs = score; best = b; }
    }
    return best;
  }
  // Builders never stand about when there's work they're best placed for (see nextJob); with nothing for them they
  // patch up damage within 10 cells. One you've sent somewhere rests there 15 seconds first, but still takes a site right beside it.
  builderHelp() {
    for (const team of this.sides) {
      const q = this.queueOf(team);
      const ai = this.ais.some((a) => a.me === team);
      if (ai) q.sort((a, b) => (a[0].type === 'wall' ? 1 : 0) - (b[0].type === 'wall' ? 1 : 0)); // the computer lays its sandbags last: buildings (a new Field Command above all) come first (since walls became sites, its builders spent the game on sandbags and it stopped spreading)
      for (const u of this.builders(team)) {
        if (u.buildSite || u.goal || u.path.length) continue;
        if (u.moved) { u.moved = false; const h = this.hubNear(team, u.x, u.y, HOME_R); if (h) u.base = h; } // you moved it here: its work is here now, not back where it was trained
        if (u.hold) { u.hold = false; u.rest = this.time + 15; }
        const resting = this.time < u.rest, next = this.nextJob(u, q, ai, resting ? 5 : Infinity);
        if (next) { this.assignSite(u, next); continue; }
        if (resting) continue;
        let best: Bld | null = null, bd = 1e9;
        for (const b of this.blds) {
          if (b.team !== team || b.max <= 0 || b.dying >= 0 || b.rise < 1 || b.type === 'wall' || b.hp >= b.max * 0.9) continue;
          const d = this.reach(u.x, u.y, b);
          if (d < 10 * CELL && d < bd) { bd = d; best = b; }
        }
        if (best) { this.assignSite(u, best); continue; }
        const h = this.homeOf(u); // nothing to do: back to its base, ready for the next job
        if (h && dm.hypot(u.x / CELL - (h.cx + h.w / 2), u.y / CELL - (h.cy + h.h / 2)) > HOME_R / 2) { const a = dm.atan2(u.y / CELL - (h.cy + 1.5), u.x / CELL - (h.cx + 1.5)), gx = (h.cx + 1.5 + dm.cos(a) * 4) * CELL, gy = (h.cy + 1.5 + dm.sin(a) * 4) * CELL; u.goal = [gx, gy]; u.path = this.route(u, gx, gy); }
      }
    }
    this.numberQueue();
  }
  // Which waiting jobs come next, numbered for the player's sites in the order the builders will really take them:
  // played forward, whichever builder is free first picks as nextJob does (distance weighed against place in line),
  // then is busy for the trip and the build, and so on. (Numbered in placing order, the flags said 3rd while a
  // builder next door started it first.)
  numberQueue() {
    this.waitNo.clear();
    const on = new Map<Bld, number>(); for (const o of this.units) if (o.buildSite) on.set(o.buildSite, (on.get(o.buildSite) ?? 0) + 1);
    const jobs = this.queueOf(0).filter((j) => !j.some((b) => on.has(b)));
    if (!jobs.length) return;
    const mid = (b: Bld): [number, number] => [(b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL];
    const work = (j: Bld[]) => j.reduce((s, b) => s + (1 - b.rise) * (DEF[b.type]?.time ?? 10), 0);
    const crew = this.builders(0).map((u) => { // where each will be, and when it's free
      const b = u.buildSite;
      if (!b) return { u, x: u.x, y: u.y, t: Math.max(0, u.rest - this.time), sp: u.def.speed };
      const [x, y] = mid(b);
      return { u, x, y, t: this.reach(u.x, u.y, b) / u.def.speed + (b.rise < 1 ? ((1 - b.rise) * (DEF[b.type]?.time ?? 10)) / (on.get(b) ?? 1) : 4), sp: u.def.speed };
    });
    let n = 0;
    while (jobs.length) {
      if (!crew.length) { for (const j of jobs) this.waitNo.set(j[0], ++n); return; } // no builders: placing order
      const c = crew.reduce((p, q) => (q.t < p.t ? q : p));
      let bi = -1, bs = Infinity;
      const home = this.homeOf(c.u), homes = [...new Set(crew.map((o) => this.homeOf(o.u)).filter((h): h is Bld => !!h))];
      const mine = (b: Bld) => !home || this.nearHome(b, home) || (!homes.some((h) => this.nearHome(b, h)) && homes.reduce((p, q) => (dm.hypot(q.cx - b.cx, q.cy - b.cy) < dm.hypot(p.cx - b.cx, p.cy - b.cy) ? q : p)) === home); // (as nextJob: its base's jobs)
      jobs.forEach((j, i) => { if (!mine(j[0])) return; const [x, y] = mid(j[0]), sc = dm.hypot(x - c.x, y - c.y) / CELL + 6 * i; if (sc < bs) { bs = sc; bi = i; } });
      if (bi < 0) { crew.splice(crew.indexOf(c), 1); continue; } // nothing of its base's left: it drops out
      const j = jobs.splice(bi, 1)[0], [x, y] = mid(j[0]);
      this.waitNo.set(j[0], ++n);
      c.t += dm.hypot(x - c.x, y - c.y) / c.sp + work(j); c.x = x; c.y = y;
    }
  }
  // "2nd in line" and so on
  ordinal(n: number) { return n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'); }
  // WILD WEST: the Plains Nations' Council Camp can pack up, travel and set up again. Its stage is b.camp while it's
  // a building (packing: coming down; pitching: going up, both by themselves, for nothing) and the 'camp' unit while
  // it travels. Packing ends with the unit; setting up ends standing. Neither claims land nor trains until it stands.
  canPack(b: Bld) { return b.type === 'fieldCommand' && this.nations(b.team) && b.rise >= 1 && b.dying < 0 && !b.camp; }
  packCamp(b: Bld) { if (!this.canPack(b)) return false; b.camp = 'packing'; this.landT = 0; return true; }
  pitchCamp(u: Unit) {
    if (u.type !== 'camp' || u.hp <= 0) return false;
    const c0 = Math.round(u.x / CELL - 1.5), r0 = Math.round(u.y / CELL - 1.5);
    for (let r = 0; r < 4; r++) for (let a = 0; a < 16; a++) {
      const cx = Math.round(c0 + dm.cos((a / 16) * Math.PI * 2) * r), cy = Math.round(r0 + dm.sin((a / 16) * Math.PI * 2) * r);
      if (!this.fits('fieldCommand', cx, cy)) continue;
      this.addBld('fieldCommand', u.team, cx, cy, 3, 3, DEF.fieldCommand.name);
      const b = this.blds[this.blds.length - 1]; b.rise = 0; b.camp = 'pitching'; b.hp = Math.max(1, b.max * (u.hp / u.def.hp));
      if (u.selected && u.team === 0) this.handOver(b);
      this.drop(u);
      return true;
    }
    return false;
  }
  handOver(to: Unit | Bld) { if (this.isUnit(to)) { this.selBld = null; this.select([to], false); } else { this.select([], false); this.selBld = to; } } // what you had selected became this (a camp packed up or pitched)
  campStep(b: Bld, dt: number) {
    if (b.camp === 'pitching') { b.rise = Math.min(1, b.rise + dt / PACK_T); if (b.rise >= 1) { b.camp = undefined; this.landT = 0; if (b.team === 0) this.bark = { who: 'Council Camp', line: 'The camp stands.', t: 2.5, pri: 1 }; } return; }
    b.rise = Math.max(0, b.rise - dt / PACK_T);
    if (b.rise > 0) return;
    const u = this.addUnit('camp', b.team, (b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL); u.hp = Math.max(1, u.def.hp * (b.hp / b.max)); u.heading = u.tHead = Math.PI * 0.75;
    this.dropBld(b);
    for (let y = b.cy; y < b.cy + b.h; y++) for (let x = b.cx; x < b.cx + b.w; x++) this.terrain.occupied[this.terrain.idx(x, y)] = 0;
    this.terrain.changed(b.cx, b.cy, b.cx + b.w - 1, b.cy + b.h - 1); // (remembered routes through it are out of date)
    if (this.selBld === b) this.handOver(u);
    if (b.team === 0) this.bark = { who: 'Council Camp', line: 'The camp is packed. Lead us.', t: 2.5, pri: 1 };
  }
  // Builders at a site spend credits and raise the building; up to three can work together.
  updateConstruction(dt: number) {
    const crews = this.units.filter((u) => u.buildSite); // (only these can be at a site: nothing below sends anyone to one, so the few are looked through, not every unit for every site)
    for (const b of this.blds) {
      if (b.dying >= 0 || b.max <= 0) continue;
      if (b.camp) { this.campStep(b, dt); continue; } // (WILD WEST: a camp packing or setting up does it itself)
      const d = DEF[b.type];
      if (!d) { b.rise = 1; continue; }
      if (b.rise >= 1 && b.hp >= b.max) continue;
      const crew = crews.filter((u) => u.buildSite === b && this.reach(u.x, u.y, b) < (b.type === 'bridge' ? 80 : 36)).length;
      if (!crew) { // a site waits its turn in the queue, but one nobody has started in five minutes is forgotten or out of reach: it's cleared away (it cost nothing yet)
        if (crews.some((u) => u.buildSite && u.buildSite.job === b.job)) { b.idle = 0; continue; } // (its wall line is being laid: it's just next)
        if (b.rise === 0 && (b.idle = (b.idle ?? 0) + dt) > 300) {
          if (b.team === 0) { this.bark = { who: 'Builder', line: `${b.type === 'wall' ? 'Sandbags' : b.name} site cleared: nobody got to it in five minutes.`, t: 3.5 }; this.alertAt = [(b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL]; }
          this.cancelSite(b);
        }
        continue;
      }
      b.idle = 0;
      if (b.rise >= 1) { // repairs: a builder restores about 5% a second, for a third of what the lost part cost
        const price = this.priceOf(d, b.team), want = Math.min(b.max - b.hp, b.max * 0.05 * Math.min(crew, 3) * dt), pay = Math.min((want / b.max) * price * 0.33, this.prods[b.team].credits);
        this.prods[b.team].credits -= pay; b.hp += (pay / (price * 0.33)) * b.max;
        if (pay > 0 && fx() < dt * 6) { const [px, py] = toScreen((b.cx + fx() * b.w) * CELL, (b.cy + fx() * b.h) * CELL); this.puffs.push({ x: px, y: py - 6 - fx() * 12, vx: (fx() - 0.5) * 20, vy: -10, t: 0, life: 0.3, c: '#fff4b0', s: 1, g: 60 }); }
        if (b.hp >= b.max) { b.hp = b.max; for (const u of this.units) if (u.buildSite === b) u.buildSite = null; }
        continue;
      }
      const team = b.team;
      const lodge = this.nations(team), cost = d.cost * (lodge ? LODGE_COST : 1); // (WILD WEST: a lodge goes up quicker and cheaper)
      const rate = (Math.min(crew, 3) / d.time) * this.powerEff(team) * (team === 0 ? this.R.build ?? 1 : 1) * (lodge ? LODGE_SPEED : 1);
      const pay = Math.min(cost * rate * dt, this.prods[team].credits, cost * (1 - b.rise));
      if (pay > 0 && !b.cleared) { b.cleared = true; this.fell(b); }
      this.prods[team].credits -= pay;
      b.rise = Math.min(1, b.rise + pay / cost);
      b.hp = Math.min(b.max, b.hp + b.max * 0.9 * (pay / cost));
      if (pay > 0 && fx() < dt * 12) { // welding sparks and dust on the site
        const [px, py] = toScreen((b.cx + fx() * b.w) * CELL, (b.cy + fx() * b.h) * CELL), h = 4 + fx() * 20 * b.rise;
        this.puffs.push({ x: px, y: py - h, vx: (fx() - 0.5) * 20, vy: -10, t: 0, life: 0.3, c: fx() < 0.5 ? '#fff4b0' : '#ffb040', s: 1, g: 60 });
        if (fx() < 0.4) this.puffs.push({ x: px, y: py, vx: (fx() - 0.5) * 6, vy: -4, t: 0, life: 1.2, c: '#8a8070', s: 2 });
      }
      if (b.rise >= 1) {
        b.hp = b.max;
        if (b.type === 'bridge') { for (const u of this.units) if (u.buildSite === b) u.buildSite = null; this.mendBridge(b); continue; }
        for (const u of this.units) if (u.buildSite === b) u.buildSite = null;
        if (b.type === 'scrapyard') { const [ex, ey, ox, oy] = this.door(b, true), u = this.addUnit('harvester', team, ex, ey); u.heading = u.tHead = dm.atan2(oy, ox); } // every scrapyard comes with a salvager
        if (team === 0 && b.type !== 'wall') { this.bark = { who: 'Builder', line: `${d.name} complete.`, t: 3 }; audio.fx('built', (b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL); } // (not for every block of a wall)
      }
    }
  }

  // Corner brackets around a selected building's footprint, on the turned grid.
  outline(b: Bld, vx: number, vy: number, ctx: Paint = this.ctx) {
    const lift = this.terrain.lift((b.cx + 0.5) * CELL, (b.cy + 0.5) * CELL);
    ctx.fillStyle = C.cream;
    for (const [gx, gy] of [[b.cx, b.cy], [b.cx + b.w, b.cy], [b.cx, b.cy + b.h], [b.cx + b.w, b.cy + b.h]]) {
      const [sx, sy] = toScreen(gx * CELL, gy * CELL), x = Math.round(sx - vx), y = Math.round(sy - lift - vy);
      ctx.fillRect(x - 2, y, 5, 1); ctx.fillRect(x, y - 2, 1, 5);
    }
  }

  // Wooden scaffold poles at each corner with rails every few pixels, up to the work in progress.
  // A building under construction, as it would really go up, in five stages: the foundation slab;
  // then the walls course by course from the bottom (open at the top, insides showing) inside a steel
  // frame with a timber working platform just above the newest course; the roof only at the end.
  // Each stage is made from the building's own blocks the first time it's needed.
  stages = new Map<string, Sprite>();
  constructionStage(b: Bld, st: number): Sprite {
    const key = b.type + b.team + ':' + st, have = this.stages.get(key);
    if (have) return have;
    const def = this.looks[this.lookKey(b)].def, full = def.body, top = full.max[1], level = Math.round((top * st) / 5);
    const vb = new VB();
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    full.each((x, y, z, c) => { if (y <= level) vb.set(x, y, z, c); if (y >= 1) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } });
    if (st > 0 && x0 < x1) { // the frame: steel posts round the walls, a timber platform at the working height
      const fh = Math.min(top, level + 4), STEEL = WEST ? 0x6a5030 : 0x6e7278, TIMBER = 0x8a6a3a; // (WILD WEST: scaffolding all of timber)
      for (let x = x0; x <= x1; x += 6) for (const z of [z0, z1]) for (let y = 1; y <= fh; y++) vb.set(x, y, z, STEEL);
      for (let z = z0; z <= z1; z += 6) for (const x of [x0, x1]) for (let y = 1; y <= fh; y++) vb.set(x, y, z, STEEL);
      for (let x = x0; x <= x1; x++) { vb.set(x, fh, z0, TIMBER); vb.set(x, fh, z1, TIMBER); }
      for (let z = z0; z <= z1; z++) { vb.set(x0, fh, z, TIMBER); vb.set(x1, fh, z, TIMBER); }
    }
    const sp = bake({ body: vb, bodyPivot: def.bodyPivot }, 'body', { team: TEAMS[b.team], yaw: YAW })[0];
    this.stages.set(key, sp);
    return sp;
  }

  // The building under a point on the screen (world pixels): its picture, not just its squares (in this view a
  // building stands up off its footprint), the front one where pictures overlap. Unspotted ones don't count.
  bldAtScreen(px: number, py: number) {
    if (this.pickAt && this.pickAt.px === px && this.pickAt.py === py) return this.pickAt.b; // (picked on the page: see command)
    let best: Bld | null = null, bf = -1e9;
    for (const b of this.blds) {
      if (b.type === 'bridge' || (!this.friendly(b.team) && b.team !== 2 && !b.seen)) continue;
      const s = this.looks[this.lookKey(b)]?.body[0]; if (!s) continue;
      const [bx, by] = this.scr({ x: (b.cx + b.w / 2) * CELL, y: (b.cy + b.h / 2) * CELL }), ix = Math.floor(px - bx + s.ax), iy = Math.floor(py - by + s.ay);
      if (ix < 0 || iy < 0 || ix >= s.img.width || iy >= s.img.height) continue;
      const g = (this.pickCtx.get(s.img) ?? this.pickCtx.set(s.img, s.img.getContext('2d', { willReadFrequently: true })!).get(s.img))!;
      if (g.getImageData(ix, iy, 1, 1).data[3] < 40) continue; // a see-through corner of the picture
      const front = toScreen((b.cx + b.w) * CELL, (b.cy + b.h) * CELL)[1]; if (front > bf) { bf = front; best = b; }
    }
    return best ?? this.bldAt(...this.groundAt(px, py)); // (a bridge, or a slab with nothing on it yet)
  }
  pickCtx = new Map<HTMLCanvasElement, CanvasRenderingContext2D>();
  bldAt(gx: number, gy: number) {
    const cx = Math.floor(gx / CELL), cy = Math.floor(gy / CELL);
    return this.blds.find((b) => cx >= b.cx && cx < b.cx + b.w && cy >= b.cy && cy < b.cy + b.h) ?? null;
  }

  // Infantry reach a site: capture it, or climb in to garrison it.
  enter(u: Unit, b: Bld) {
    u.enter = null;
    const c = CAPTURE[b.type];
    if (!c) return;
    if (b.team === u.team && (!c.garrison || b.garrison >= c.garrison)) { u.path = []; u.goal = null; return; } // already ours (a squad sent to take it: the first in took it) or full: wait at the door (they used to walk in and vanish)
    if (b.team !== u.team && b.garrison > 0) { u.path = []; u.goal = null; return; } // held by the other side
    this.drop(u);
    const was = b.team;
    b.team = u.team; this.eyesStale = true;
    if (c.garrison) { b.garrison++; (b.inside ??= []).push({ type: u.type, hp: u.hp, xp: u.xp, kills: u.kills }); } // (who went in comes out: kind, health and rank)
    if (was !== u.team) { b.target = null; if (this.selBld === b && u.team !== 0) { this.selBld = null; this.sellArm = null; } } // (a gun taken keeps no aim from before; the building is no longer yours to give orders to)
    if (u.team === 0) { audio.fx('capture', u.x, u.y); this.bark = { who: c.name, line: was === 0 ? 'Another one inside. Cosy.' : 'Captured. The previous owners left in a hurry.', t: 3 }; audio.click(); }
    else if (was === 0) this.warn(`The enemy has taken our ${c.name}!`, this.posOf(b));
    if (was !== u.team) { b.timer = 0; this.siteBonus(b, true); if (u.team === 0) this.stats.caps++; }
  }

  // Captured sites pay out: vehicles from the motor pool, infantry from the recruiting office.
  siteBonus(b: Bld, first: boolean) {
    const [ox, oy] = this.door(b, false);
    if (b.type === 'motorPool') this.addUnit('tank', b.team, ox, oy).heading = Math.PI / 2;
    if (b.type === 'recruitOffice') for (let i = 0; i < (first ? 3 : 2); i++) this.addUnit('rifle', b.team, ox - 6 + i * 6, oy);
  }
  updateSites(dt: number) {
    for (const b of this.blds) {
      if (b.team === 2 || this.out.has(b.team) || (b.type !== 'motorPool' && b.type !== 'recruitOffice')) continue; // (a beaten side gets no more troops)
      if (!this.blds.some((o) => o.team === b.team && o.max > 0 && o.dying < 0 && o.type !== 'wall')) continue; // no base of your own: the site has nobody to report to
      b.timer += dt;
      const every = b.type === 'motorPool' ? 90 : 60;
      if (b.timer >= every) { b.timer -= every; this.siteBonus(b, false); }
    }
  }

  // A flag on a pole at the site's corner, in the owner's colour, rippling in the wind.
  drawFlag(b: Bld, vx: number, vy: number, ctx: Paint = this.ctx) {
    const [fx, fy] = this.scr({ x: b.cx * CELL + 3, y: b.cy * CELL + 3 });
    const x = Math.round(fx - vx), y = Math.round(fy - vy);
    ctx.fillStyle = '#2a2a2e'; ctx.fillRect(x, y - 22, 1, 22);
    ctx.fillStyle = '#c8c8c0'; ctx.fillRect(x, y - 23, 1, 1);
    const [col, dark] = FLAG[b.team] ?? FLAG[2];
    const wave = Math.floor(this.time * 5 + b.cx) % 2;
    for (let i = 0; i < 7; i++) {
      const dy = i > 2 && (i + wave) % 3 === 0 ? 1 : 0;
      ctx.fillStyle = i % 3 === 2 ? dark : col; ctx.fillRect(x + 1 + i, y - 22 + dy, 1, 4);
    }
    const g = CAPTURE[b.type].garrison;
    if (g) for (let i = 0; i < g; i++) { ctx.fillStyle = i < b.garrison ? C.ok : '#3a3a3a'; ctx.fillRect(x + 1 + i * 3, y - 16, 2, 2); }
  }

  // ---- ambient life ----
  spawnLife() {
    const t = this.terrain, rnd = (a: number, b: number) => a + fx() * (b - a);
    const add = (kind: string, look: Sprite[], x: number, y: number, speed: number) =>
      this.agents.push({ kind, x, y, heading: fx() * 7, look, speed, home: [x, y], goal: null, wait: fx() * 4, scared: 0, step: 0 });
    for (const [vx, vy] of t.villages) {
      for (let i = 0; i < 7; i++) add('civilian', this.lifeLooks['civilian' + (i % 3)], (vx + rnd(-3, 3)) * CELL, (vy + rnd(-3, 3)) * CELL, 7);
      for (let i = 0; i < 4; i++) {
        // cows graze on open grass near the village fields
        const x = (vx + rnd(-8, 8)) * CELL, y = (vy + rnd(-8, 8)) * CELL;
        if (t.open(t.cellOf(x), t.cellOf(y), false)) add('cow', this.lifeLooks.cow, x, y, 4);
      }
    }
    // deer at forest edges
    let deer = 0;
    for (let k = 0; k < 400 && deer < 22; k++) {
      const [x, y] = t.trees[(fx() * t.trees.length) | 0];
      const nx = x + rnd(-30, 30), ny = y + rnd(-30, 30);
      if (t.open(t.cellOf(nx), t.cellOf(ny), false)) { add('deer', this.lifeLooks.deer, nx, ny, 8); deer++; }
    }
    if (WEST) { // WILD WEST: buffalo herds drifting across the open plains, far from the bases; coyotes along the scrub; jackrabbits everywhere
      const far = (x: number, y: number) => this.sides.every((sd) => dm.hypot(x / CELL - t.bases[this.baseOf(sd)][0], y / CELL - t.bases[this.baseOf(sd)][1]) > 26);
      const openAt = (x: number, y: number) => t.inside(t.cellOf(x), t.cellOf(y)) && t.open(t.cellOf(x), t.cellOf(y), false);
      if (this.lifeLooks.buffalo) for (let h = 0, k = 0; h < 6 && k < 300; k++) {
        const hx = rnd(10, N - 10) * CELL, hy = rnd(10, N - 10) * CELL; if (!openAt(hx, hy) || !far(hx, hy) || prairieAt(hx, hy) < 0.6) continue; // (out on the prairie)
        const herd = { home: [hx, hy] as [number, number], t: 0, a: fx() * TAU }; this.herds.push(herd); h++;
        for (let i = 0; i < 12; i++) { const x = hx + rnd(-40, 40), y = hy + rnd(-30, 30), calf = i % 5 === 4 && this.lifeLooks.buffaloCalf; if (openAt(x, y)) { add(calf ? 'buffaloCalf' : 'buffalo', this.lifeLooks[calf ? 'buffaloCalf' : 'buffalo'], x, y, 5); this.agents[this.agents.length - 1].home = herd.home; } } // (the whole herd shares one home, which drifts)
      }
      if (this.lifeLooks.coyote) for (let n = 0, k = 0; n < 14 && k < 400; k++) { const [x, y] = t.trees[(fx() * t.trees.length) | 0], nx = x + rnd(-40, 40), ny = y + rnd(-40, 40); if (openAt(nx, ny) && far(nx, ny)) { add('coyote', this.lifeLooks.coyote, nx, ny, 9); n++; } }
      if (this.lifeLooks.jackrabbit) for (let n = 0, k = 0; n < 24 && k < 400; k++) { const x = rnd(8, N - 8) * CELL, y = rnd(8, N - 8) * CELL; if (openAt(x, y)) { add('jackrabbit', this.lifeLooks.jackrabbit, x, y, 12); n++; } }
    }
    // town traffic: each village's cars live there, driving between its houses, shops and hall
    t.villages.forEach(([vx, vy], vi) => {
      const road = (x: number, y: number) => dm.hypot(x - vx, y - vy) < 16 && (t.type[t.idx(x, y)] === T.ROAD || t.type[t.idx(x, y)] === T.PAVED);
      const doors: [number, number][] = []; // each house's kerb: the road square nearest its door
      for (const b of this.blds) {
        if (b.team !== 2 || dm.hypot(b.cx + b.w / 2 - vx, b.cy + b.h / 2 - vy) >= 12) continue;
        let best: [number, number] | null = null, bd = 5;
        for (let y = b.cy - 4; y < b.cy + b.h + 4; y++) for (let x = b.cx - 4; x < b.cx + b.w + 4; x++) { const d = dm.hypot(x + 0.5 - (b.cx + b.w / 2), y + 0.5 - (b.cy + b.h)); if (d < bd && road(x, y) && t.open(x, y, false)) { bd = d; best = [(x + 0.5) * CELL, (y + 0.5) * CELL]; } }
        if (best && !doors.some(([x, y]) => x === best![0] && y === best![1])) doors.push(best);
      }
      const streets = (ax: number, ay: number, bx: number, by: number) => roadRoute(t, ax, ay, bx, by, road);
      if (doors.length < 2) return;
      for (let i = 0; i < 3; i++) {
        const kind = (i + vi) % 2 ? 'pickup' : 'car', [x, y] = doors[(i * 3 + vi) % doors.length];
        this.agents.push({ kind, x, y, heading: fx() * 6.28, look: this.lifeLooks[kind + ((i + vi) % 4)], speed: 26, home: [x, y], goal: null, wait: 2 + i * 5, scared: 0, route: [], ri: 0, step: 0, doors, streets, stuckT: 0, tries: 0 });
      }
    });
    if (WEST && this.lifeLooks.stage0) { // WILD WEST: stagecoaches running the road from town to town, stopping a while at each
      const anyRoad = (x: number, y: number) => t.inside(x, y) && (t.type[t.idx(x, y)] === T.ROAD || t.type[t.idx(x, y)] === T.PAVED);
      const stops: [number, number][] = [];
      for (const [vx, vy] of t.villages) { let best: [number, number] | null = null, bd = 9; for (let y = Math.round(vy) - 8; y <= vy + 8; y++) for (let x = Math.round(vx) - 8; x <= vx + 8; x++) if (anyRoad(x, y) && t.open(x, y, false) && dm.hypot(x - vx, y - vy) < bd) { bd = dm.hypot(x - vx, y - vy); best = [(x + 0.5) * CELL, (y + 0.5) * CELL]; } if (best) stops.push(best); }
      if (stops.length >= 2) for (let i = 0; i < Math.min(3, stops.length); i++) { const [x, y] = stops[(i * 2) % stops.length]; this.agents.push({ kind: 'car', x, y, heading: fx() * 6.28, look: this.lifeLooks['stage' + (i % 4)], speed: 30, home: [x, y], goal: null, wait: 3 + i * 8, scared: 0, route: [], ri: 0, step: 0, doors: stops, streets: (ax: number, ay: number, bx: number, by: number) => roadRoute(t, ax, ay, bx, by, anyRoad), stuckT: 0, tries: 0 }); }
    }
    for (let i = 0; i < 4; i++) this.birds.push({ x: rnd(0, SW), y: rnd(0, SH), vx: rnd(14, 22) * (i % 2 ? 1 : -1), vy: rnd(-6, 6), n: 4 + (i % 4), seed: i * 7 });
  }

  // the door of the nearest house (a village building) within reach
  houseNear(x: number, y: number, r = 140): [number, number] | null {
    let best: [number, number] | null = null, bd = r;
    for (const b of this.blds) { if (b.team !== 2 || b.max > 0 || CAPTURE[b.type]) continue; const dx = (b.cx + b.w / 2) * CELL, dy = (b.cy + b.h + 0.3) * CELL, d = dm.hypot(dx - x, dy - y); if (d < bd) { bd = d; best = [dx, dy]; } }
    return best;
  }
  lifeTick = 0;
  // WILD WEST: where campfires burn at night: a few round each town, and at each side's camps and lodges
  campfireSpots: [number, number][] | null = null;
  campfires() {
    this.campfireSpots ??= this.terrain.villages.flatMap(([vx, vy], i) => [[(vx + 2.5 + (i % 3)) * CELL, (vy - 1.5) * CELL], [(vx - 3) * CELL, (vy + 2 + (i % 2)) * CELL]] as [number, number][]);
    return [...this.campfireSpots, ...this.blds.filter((b) => b.rise >= 1 && b.dying < 0 && this.nations(b.team) && (b.type === 'fieldCommand' || b.type === 'barracks')).map((b) => [(b.cx + b.w / 2) * CELL, (b.cy + b.h + 0.4) * CELL] as [number, number])];
  }
  herds: { home: [number, number]; t: number; a: number }[] = [];
  weeds: { x: number; y: number; v: number; ph: number; gone: boolean }[] = []; pianoT = 0; // WILD WEST: tumbleweeds (looks only)
  carrion: { x: number; y: number; t: number }[] = []; // WILD WEST: where the fallen lie, for the vultures (looks only) // WILD WEST: buffalo herds, each drifting slowly across the plains as one
  updateLife(dt: number) {
    const t = this.terrain;
    this.lifeTick++;
    if (WEST && this.lifeLooks.tumbleweed) { // tumbleweeds bowling along on the wind near where you're looking, bouncing as they go; one gone off far away turns up again upwind
      const [cx, cy] = toGround(this.vx + this.FW / 2, this.vy + this.FH / 2), wx = dm.cos(WIND), wy = dm.sin(WIND);
      while (this.weeds.length < 7) this.weeds.push({ x: 0, y: 0, v: 0, ph: 0, gone: true });
      for (const w of this.weeds) {
        const far = dm.hypot(w.x - cx, w.y - cy) > 34 * CELL;
        if (w.gone || far) { const side = (fx() - 0.5) * 50 * CELL; w.x = cx - wx * 26 * CELL - wy * side; w.y = cy - wy * 26 * CELL + wx * side; w.v = 22 + fx() * 18; w.ph = fx() * 6; w.gone = !(t.inside(t.cellOf(w.x), t.cellOf(w.y)) && t.open(t.cellOf(w.x), t.cellOf(w.y), false)); continue; }
        const gust = 0.7 + 0.5 * dm.sin(this.time * 0.7 + w.ph), nx = w.x + wx * w.v * gust * dt, ny = w.y + wy * w.v * gust * dt + dm.sin(this.time * 2 + w.ph) * 6 * dt;
        w.ph += w.v * gust * dt * 0.25;
        if (t.inside(t.cellOf(nx), t.cellOf(ny)) && t.open(t.cellOf(nx), t.cellOf(ny), false)) { w.x = nx; w.y = ny; } else w.gone = true; // caught on something: it's done
      }
    }
    if (WEST && (this.pianoT -= dt) <= 0) { // a saloon near the middle of the view: its piano drifts out into the street now and then
      this.pianoT = 9;
      const [cx, cy] = toGround(this.vx + this.FW / 2, this.vy + this.FH / 2), sal = this.blds.find((b) => b.rise >= 1 && b.dying < 0 && ((b.type === 'barracks' && !this.nations(b.team)) || b.type === 'townhouse') && dm.hypot((b.cx + 1) * CELL - cx, (b.cy + 1) * CELL - cy) < 10 * CELL && this.seenAt((b.cx + 1) * CELL, (b.cy + 1) * CELL));
      if (sal) audio.fx('piano', (sal.cx + 1) * CELL, (sal.cy + 1) * CELL);
    }
    for (const h of this.herds) { // grazing their way along, turning off now and then, and away from anything blocking them
      if ((h.t -= dt) <= 0) { h.t = 15 + fx() * 20; h.a += (fx() - 0.5) * 2; }
      const nx = h.home[0] + dm.cos(h.a) * 3 * dt, ny = h.home[1] + dm.sin(h.a) * 3 * dt;
      if (t.inside(t.cellOf(nx), t.cellOf(ny)) && t.open(t.cellOf(nx), t.cellOf(ny), false) && prairieAt(nx, ny) > 0.4) { h.home[0] = nx; h.home[1] = ny; } else h.a += Math.PI * (0.5 + fx()); // (keeping to the grass)
    }
    for (const a of this.agents) {
      a.step += dt * 9;
      // anything armed coming close (or a blast nearby) makes people and animals scatter;
      // people run for the nearest house and shelter inside until it's calm. No one gets hurt.
      const person = a.kind === 'civilian';
      const wild = a.kind === 'deer' || WILDLIFE.includes(a.kind); let threat: { x: number; y: number } | null = null, td = wild ? 90 : person ? 170 : 46; // (wild animals keep further off, and from anyone)
      if (a.kind !== 'car' && a.kind !== 'pickup' && ((this.lifeTick + a.step) % 3) < 1) { // looked at every few frames, through the unit grid
        this.near(a.x, a.y, td, (u) => { if (u.team === 2 || (!person && !wild && !u.def.vehicle) || (person && !u.def.weapon && !u.def.vehicle)) return; const d = dm.hypot(u.x - a.x, u.y - a.y); if (d < td) { td = d; threat = u; } });
        if (person && !threat) for (const b of [...this.blasts, ...this.tracers.map((r) => ({ x: r.x1, y: r.y1 }))]) { const [gx, gy] = toGround(b.x, b.y); if (dm.hypot(gx - a.x, gy - a.y) < 220) { threat = { x: gx, y: gy }; break; } } // explosions and gunfire nearby
      }
      if (a.hidden) { if (threat) a.hidden = 8; else if ((a.hidden -= dt) <= 0) { a.hidden = 0; a.goal = null; } continue; } // indoors: wait for calm
      if (threat) {
        const house = person ? this.houseNear(a.x, a.y) : null;
        if (house) { a.goal = house; a.scared = 3; a.wait = 0; a.shelter = true; }
        else { const ang = dm.atan2(a.y - threat.y, a.x - threat.x) + (fx() - 0.5) * 0.6; a.goal = [a.x + dm.cos(ang) * 60, a.y + dm.sin(ang) * 60]; a.scared = 2.5; a.wait = 0; }
      }
      if (a.doors) { // a car: errands round its own village, along its streets, parking at a kerb between trips
        if (a.wait > 0) { a.wait -= dt; continue; }
        if (!a.route!.length || a.ri! >= a.route!.length) { // off somewhere new: home now and then, otherwise another door in town
          const atHome = dm.hypot(a.x - a.home[0], a.y - a.home[1]) < 20, dest = !atHome && fx() < 0.4 ? a.home : a.doors[(fx() * a.doors.length) | 0];
          if (dm.hypot(dest[0] - a.x, dest[1] - a.y) < 30) { a.wait = 2; continue; }
          a.route = a.streets!(a.x, a.y, dest[0], dest[1]); a.ri = 0; a.stuckT = 0; a.lx = a.x; a.ly = a.y;
          if (!a.route.length) { a.wait = 3; continue; }
        }
        const [tx, ty] = a.route![a.ri!], dx = tx - a.x, dy = ty - a.y, d = dm.hypot(dx, dy);
        if (d < 4) { a.ri!++; if (a.ri! >= a.route!.length) { a.route = []; a.tries = 0; a.wait = 6 + fx() * 10; } continue; } // arrived: park a while
        const want = dm.atan2(dy, dx);
        a.heading += Math.max(-dt * 3, Math.min(dt * 3, angDiff(a.heading, want)));
        const ahead = this.units.some((u) => dm.hypot(u.x - (a.x + dm.cos(a.heading) * 16), u.y - (a.y + dm.sin(a.heading) * 16)) < u.def.radius + 8);
        if (!ahead) {
          const go = Math.max(0.15, dm.cos(angDiff(a.heading, want))), nx = a.x + dm.cos(a.heading) * a.speed * dt * go, ny = a.y + dm.sin(a.heading) * a.speed * dt * go;
          if (t.open(t.cellOf(nx), t.cellOf(ny), false)) { a.x = nx; a.y = ny; } // never into water or a building
        }
        if ((a.stuckT! += dt) > 3) { // hardly moved in three seconds: try another trip; after a few, slip back home
          if (dm.hypot(a.x - a.lx!, a.y - a.ly!) < 8) { a.route = []; if (++a.tries! > 3) { a.x = a.home[0]; a.y = a.home[1]; a.tries = 0; a.wait = 5; } }
          a.stuckT = 0; a.lx = a.x; a.ly = a.y;
        }
        continue;
      }
      if (!a.goal) {
        if ((a.wait -= dt) > 0) continue;
        const r = a.kind === 'cow' ? 40 : a.kind === 'deer' ? 70 : a.kind === 'buffalo' || a.kind === 'buffaloCalf' ? 45 : a.kind === 'coyote' ? 90 : 60, ang = fx() * Math.PI * 2;
        const gx = a.home[0] + dm.cos(ang) * fx() * r, gy = a.home[1] + dm.sin(ang) * fx() * r;
        if (t.open(t.cellOf(gx), t.cellOf(gy), false)) a.goal = [gx, gy];
        a.wait = a.kind === 'cow' || a.kind === 'buffalo' || a.kind === 'buffaloCalf' ? 4 + fx() * 8 : a.kind === 'jackrabbit' ? 0.5 + fx() * 3 : 1 + fx() * 4;
        continue;
      }
      const dx = a.goal[0] - a.x, dy = a.goal[1] - a.y, d = dm.hypot(dx, dy);
      if (d < 2) { if (a.shelter) { a.hidden = 8; a.shelter = false; } a.goal = null; continue; } // reached the door: inside
      a.heading = dm.atan2(dy, dx);
      const sp = a.speed * (a.scared > 0 ? (a.kind === 'cow' ? 2.5 : a.kind === 'buffalo' || a.kind === 'buffaloCalf' ? 4 : 3) : 1) * dt; // (a scared herd thunders off)
      a.scared -= dt;
      const nx = a.x + (dx / d) * sp, ny = a.y + (dy / d) * sp;
      if (t.open(t.cellOf(nx), t.cellOf(ny), false) || a.shelter) { a.x = nx; a.y = ny; } else a.goal = null; // (a door may sit by a wall: keep going)
    }
  }

  // WILD WEST: vultures gathering over a battlefield: where several fell recently, a few dark birds wheel slowly overhead for a minute or two
  drawVultures(vx: number, vy: number) {
    const ctx = this.ctx, spots: { x: number; y: number; n: number }[] = [];
    for (const c of this.carrion) { const age = this.time - c.t; if (age < 6 || age > 120) continue; const s = spots.find((p) => dm.hypot(p.x - c.x, p.y - c.y) < 8 * CELL); if (s) s.n++; else spots.push({ x: c.x, y: c.y, n: 1 }); }
    for (const s of spots) {
      if (s.n < 3 || !this.seenAt(s.x, s.y)) continue;
      const [px, py] = this.scr(s), birds = Math.min(5, 1 + Math.floor(s.n / 3));
      for (let k = 0; k < birds; k++) {
        const a = this.time * (0.4 + k * 0.05) + k * 2.1 + s.x * 0.01, r = 26 + k * 7, x = Math.round(px - vx + dm.cos(a) * r), y = Math.round(py - vy - 60 - k * 4 + dm.sin(a) * r * 0.4), flap = Math.floor(this.time * 3 + k) % 4 === 0;
        ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(x - 2, Math.round(py - vy + dm.sin(a) * r * 0.4), 5, 1); // its shadow far below
        ctx.fillStyle = '#1e1a18'; ctx.fillRect(x - 3, y + (flap ? -1 : 0), 2, 1); ctx.fillRect(x + 2, y + (flap ? -1 : 0), 2, 1); ctx.fillRect(x - 1, y + 1, 3, 1); ctx.fillStyle = '#c8a890'; ctx.fillRect(x, y + 1, 1, 1); // wings spread in a shallow V, the pale head
      }
    }
  }

  // Small flocks crossing the sky, with faint shadows far below.
  drawBirds(vx: number, vy: number) {
    const ctx = this.ctx, dt = 1 / 60;
    for (const f of this.birds) {
      f.x = (f.x + f.vx * dt + SW) % SW; f.y = (f.y + f.vy * dt + SH) % SH;
      for (let i = 0; i < f.n; i++) {
        const bx = Math.round(f.x - vx + ((i * 7 + f.seed) % 11) - 5 - (i * Math.sign(f.vx)) * 4), by = Math.round(f.y - vy + ((i * 5 + f.seed) % 9) - 4 + i * 2);
        if (bx < -10 || by < -10 || bx > this.FW + 10 || by > this.FH + 10) continue;
        const up = Math.floor(this.time * 7 + i) % 2;
        ctx.fillStyle = 'rgba(10,16,24,0.18)'; ctx.fillRect(bx + 14, by + 26, 3, 1);
        ctx.fillStyle = '#2a2622';
        ctx.fillRect(bx, by, 1, 1); ctx.fillRect(bx - 1, by - up, 1, 1); ctx.fillRect(bx + 1, by - up, 1, 1);
      }
    }
  }

  // A little broken chain over a building of yours too far from the rest to link to your network.
  drawCut(x: number, y: number, ctx: Paint = this.ctx) {
    const on = Math.floor(this.time * 2) % 2 === 0;
    ctx.fillStyle = C.ink; ctx.fillRect(x - 6, y - 3, 13, 6);
    ctx.fillStyle = on ? '#ffb040' : '#d08020';
    for (const ox of [-5, 2]) { ctx.fillRect(x + ox, y - 2, 4, 1); ctx.fillRect(x + ox, y + 1, 4, 1); ctx.fillRect(x + ox, y - 1, 1, 2); ctx.fillRect(x + ox + 3, y - 1, 1, 2); }
    ctx.fillStyle = '#ffe0a0'; ctx.fillRect(x, y - 3, 1, 1); ctx.fillRect(x, y + 2, 1, 1);
  }
  // Joined to its side's network? Cut-off buildings work at half rate.
  link(b: Bld) { return (this.territory.linked.has(b) ? 1 : 0.5) * (this.town.has(b) ? 1.25 : 1); } // and a quarter faster in a town centre
  // Work out who owns what (see territory.ts) and repaint the radar's picture of it.
  updateLand() {
    const t = this.terrain, land = this.territory, before = this.state === 'play' ? land.owner.slice() : null;
    land.compute(t, this.sides.filter((s) => !this.out.has(s)), this.blds.filter((b) => b.rise >= 1), (team) => t.bases[this.baseOf(team)], (b) => (b.type === 'fieldCommand' ? 14 : CAPTURE[b.type] && !CAPTURE[b.type].garrison ? SITE_REACH : 0)); // only finished buildings hold land (a site claimed it, and paid out, before a brick was laid). Field Commands are the big hearts; a held site is a small one, so taking prizes far out grows the empire
    this.bordersMoved();
    if (this.state === 'play') this.checkOccupation();
    if (before) { // ground you've just gained glows for a moment, with what it earns
      const won: number[] = []; for (let i = 0; i < before.length; i++) if (land.owner[i] === 0 && before[i] !== 0) won.push(i);
      if (won.length >= 12) {
        let sx = 0, sy = 0; for (const i of won) { sx += i % N; sy += (i / N) | 0; }
        this.gained.push({ cells: won, t: 0, x: (sx / won.length + 0.5) * CELL, y: (sy / won.length + 0.5) * CELL, pay: won.length * this.landRate() });
      }
    }
    // town centre: within TOWN squares of a finished Field Command of its side
    // fortified line: a defence with two more of its side's defences within FORT squares
    this.town.clear(); this.fort.clear();
    const hubs = this.blds.filter((b) => b.type === 'fieldCommand' && b.rise >= 1 && b.dying < 0), guns = this.blds.filter((b) => DEFENCE[b.type] && b.rise >= 1 && b.dying < 0 && b.team !== 2);
    for (const b of this.blds) {
      if (b.team === 2 || b.dying >= 0 || b.type === 'wall' || b.type === 'fieldCommand') continue;
      const x = b.cx + b.w / 2, y = b.cy + b.h / 2;
      if (hubs.some((h) => h.team === b.team && dm.hypot(h.cx + 1.5 - x, h.cy + 1.5 - y) <= TOWN)) this.town.add(b);
      if (DEFENCE[b.type] && guns.filter((o) => o !== b && o.team === b.team && dm.hypot(o.cx - b.cx, o.cy - b.cy) <= FORT).length >= 2) this.fort.add(b);
    }
    // home ground: units inside their own borders, out of the fight, patch themselves up
    for (const u of this.units) if (u.team !== 2 && u.hp > 0 && u.hp < u.def.hp && this.time - u.hitAt > 6 && (land.owner[t.idx(t.cellOf(u.x), t.cellOf(u.y))] === u.team || (this.nations(u.team) && land.owner[t.idx(t.cellOf(u.x), t.cellOf(u.y))] < 0))) u.hp = Math.min(u.def.hp, u.hp + u.def.hp * (land.owner[t.idx(t.cellOf(u.x), t.cellOf(u.y))] === u.team ? 0.02 : 0.005)); // (WILD WEST: the Nations live off the land: open country heals them too, at a quarter of home's pace)
    this.drawLandMini();
  }
  bordersMoved() { let h = 0; for (const [team, seg] of this.territory.lines) { h = (h * 31 + team) | 0; for (let k = 0; k < seg.length; k++) h = (h * 31 + Math.round(seg[k] * 8)) | 0; } if (h !== this.borderHash) { this.borderHash = h; this.borderVer++; } } // (the cached border tiles are redrawn only if the borders really moved)
  drawLandMini() { // territory on the radar (only ever drawn)
    const t = this.terrain, land = this.territory;
    const M = MINI.s, lm = this.landMini;
    if (lm.width !== M) { lm.width = M; lm.height = M; }
    const lctx = lm.getContext('2d')!, img = lctx.createImageData(M, M), d = img.data, own = new Int8Array(M * M).fill(-1);
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const [gx, gy] = fromMini(x + 0.5, y + 0.5, M), cx = t.cellOf(gx), cy = t.cellOf(gy);
      if (t.inside(cx, cy)) own[y * M + x] = land.owner[t.idx(cx, cy)];
    }
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const o = own[y * M + x]; if (o < 0) continue;
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => own[Math.min(M - 1, Math.max(0, y + dy)) * M + Math.min(M - 1, Math.max(0, x + dx))] !== o);
      const c = parseInt(DOT[o].slice(1), 16), k = (y * M + x) * 4;
      d[k] = c >> 16; d[k + 1] = (c >> 8) & 255; d[k + 2] = c & 255; d[k + 3] = edge ? 230 : 70;
    }
    lctx.putImageData(img, 0, 0);
  }
  // Each side's border drawn on the ground, Civ-style: a bold line in its colour with a soft glow
  // fading inward, so you can tell at a glance whose side is whose. Rivals' borders only show where
  // you've explored.
  // Borders, drawn pixel by pixel with a soft glow inside, are cached in screen tiles: a tile is drawn
  // again only when the borders change (about once a second) or new ground is seen, not every frame.
  borderVer = 0; borderHash = 0; borderSeen = -1; borderTiles = new Map<number, { ver: number; c: HTMLCanvasElement | null }>();
  drawBorders(vx: number, vy: number) {
    const ctx = this.ctx, TS = 512, c0 = Math.floor(vx / TS), c1 = Math.floor((vx + this.FW) / TS), r0 = Math.floor((vy - 24) / TS), r1 = Math.floor((vy + this.FH + 24) / TS);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const key = (r + 64) * 1024 + c + 64; let e = this.borderTiles.get(key);
      if (!e || e.ver !== this.borderVer) { e = { ver: this.borderVer, c: this.borderTile(c * TS, r * TS, TS, e?.c ?? null) }; this.borderTiles.set(key, e); }
      if (e.c) ctx.drawImage(e.c, Math.round(c * TS - vx), Math.round(r * TS - vy));
    }
    for (const w of this.gained) { // freshly claimed ground: a soft wash of your colour that fades, and a '+$/S' that rises
      const f = 1 - w.t / GLOW_T, H = CELL / 2;
      ctx.fillStyle = `rgba(110,170,240,${(0.32 * f).toFixed(3)})`; ctx.beginPath();
      for (const i of w.cells) {
        const gx = ((i % N) + 0.5) * CELL, gy = (((i / N) | 0) + 0.5) * CELL, lift = this.terrain.lift(gx, gy);
        const p = [[gx - H, gy - H], [gx + H, gy - H], [gx + H, gy + H], [gx - H, gy + H]].map(([a, b]) => { const [x, y] = toScreen(a, b); return [Math.round(x - vx), Math.round(y - lift - vy)]; });
        if (p[0][0] < -30 || p[0][0] > this.FW + 30 || p[0][1] < -30 || p[0][1] > this.FH + 30) continue;
        ctx.moveTo(p[0][0], p[0][1]); ctx.lineTo(p[1][0], p[1][1]); ctx.lineTo(p[2][0], p[2][1]); ctx.lineTo(p[3][0], p[3][1]); ctx.closePath();
      }
      ctx.fill();
      const [tx, ty] = this.scr({ x: w.x, y: w.y }), label = `+$${w.pay < 10 ? w.pay.toFixed(1) : Math.round(w.pay)}/S LAND`;
      if (w.t < GLOW_T * 0.8) { ctx.globalAlpha = Math.min(1, f * 1.6); text(ctx, label, Math.round(tx - vx - textWidth(label) / 2), Math.round(ty - vy - 18 - w.t * 8), C.gold, 1, C.ink); ctx.globalAlpha = 1; }
    }
    if (this.borderTiles.size > 40) for (const k of this.borderTiles.keys()) { const r = Math.floor(k / 1024) - 64, c = (k % 1024) - 64; if (r < r0 - 1 || r > r1 + 1 || c < c0 - 1 || c > c1 + 1) this.borderTiles.delete(k); } // (only the tiles near the view are kept)
  }
  // one tile of the borders (or null if none cross it)
  borderTile(ox: number, oy: number, TS: number, reuse: HTMLCanvasElement | null): HTMLCanvasElement | null {
    const t = this.terrain, GLOW = [0.5, 0.3, 0.18, 0.1, 0.05];
    let ctx: CanvasRenderingContext2D | null = null, cv = reuse;
    for (const [team, seg] of this.territory.lines) {
      const mine = this.friendly(team), col = DOT[team], c = parseInt(col.slice(1), 16), rgb = `${c >> 16},${(c >> 8) & 255},${c & 255}`;
      const glow = GLOW.map((a) => `rgba(${rgb},${a})`);
      for (let k = 0; k < seg.length; k += 6) {
        const ax = seg[k], ay = seg[k + 1], bx = seg[k + 2], by = seg[k + 3];
        const [sa, ta] = toScreen(ax, ay), [sb, tb] = toScreen(bx, by);
        const x0 = sa - ox, y0 = ta - t.lift(ax, ay) - oy, x1 = sb - ox, y1 = tb - t.lift(bx, by) - oy;
        if ((x0 < -8 && x1 < -8) || (x0 > TS + 8 && x1 > TS + 8) || (y0 < -8 && y1 < -8) || (y0 > TS + 8 && y1 > TS + 8)) continue;
        if (!mine && !this.vis[t.idx(t.cellOf((ax + bx) / 2), t.cellOf((ay + by) / 2))]) continue;
        if (!ctx) { if (!cv) { cv = document.createElement('canvas'); cv.width = cv.height = TS; } ctx = cv.getContext('2d')!; ctx.clearRect(0, 0, TS, TS); }
        const nx = YC * seg[k + 4] - YS * seg[k + 5], ny = (YS * seg[k + 4] + YC * seg[k + 5]) * SQ; // inward, on screen
        const n = Math.max(1, Math.round(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
        for (let s = 0; s <= n; s++) {
          const x = x0 + ((x1 - x0) * s) / n, y = y0 + ((y1 - y0) * s) / n;
          for (let g = GLOW.length; g >= 1; g--) { ctx.fillStyle = glow[g - 1]; ctx.fillRect(Math.round(x + nx * (g + 1)), Math.round(y + ny * (g + 1)), 1, 1); }
          ctx.fillStyle = 'rgba(10,12,14,0.6)'; ctx.fillRect(Math.round(x - nx), Math.round(y - ny) + 1, 1, 1);
          ctx.fillStyle = col; ctx.fillRect(Math.round(x), Math.round(y), 1, 1); ctx.fillRect(Math.round(x + nx), Math.round(y + ny), 1, 1);
        }
      }
    }
    if (ctx) touch(cv!); // (redrawn: the battlefield copies it to the card again)
    return ctx ? cv : null;
  }
  // Run drawing code against the interface layer: its own context, size and mouse position.
  view: [number, number] = [0, 0]; // the battlefield's view in map pixels, kept for the radar's box (FW and FH are the panel's while the panel draws)
  withHud(fn: () => void) {
    const M = this.mouse, keep = [this.ctx, this.FW, this.FH, M.x, M.y] as const;
    this.view = [this.worldW(), this.worldH()];
    this.ctx = this.hctx; this.FW = this.HW; this.FH = this.HH; M.x = M.hx; M.y = M.hy;
    try { fn(); } finally { [this.ctx, this.FW, this.FH, M.x, M.y] = keep as unknown as [CanvasRenderingContext2D, number, number, number, number]; }
  }

  drawLoading() {
    const ctx = this.ctx, w = 160, x = Math.round((this.FW - w) / 2), y = Math.round(this.FH / 2);
    this.logo(Math.round(this.FH / 2) - 50);
    inset(ctx, x, y, w, 7);
    ctx.fillStyle = C.gold; ctx.fillRect(x + 1, y + 1, Math.round((w - 2) * (this.loadStep / this.loadTotal)), 5);
    const msg = this.resuming ? 'RETURNING TO THE BATTLE...' : 'SURVEYING THE BATTLEFIELD...';
    text(ctx, msg, Math.round((this.FW - textWidth(msg)) / 2), y + 12, C.muted);
  }

  // The logo: chunky gold letters with a bevel (bright top edge, dark base), an ink drop shadow,
  // and a red banner underneath.
  logo(y: number, s = 4, cx = this.FW / 2) {
    const ctx = this.ctx, word = 'GROUND RULES', w = textWidth(word, s), x = Math.round(cx - w / 2);
    text(ctx, word, x + 3, y + 3, C.ink, s);
    text(ctx, word, x, y + 1, '#6a4c10', s);
    text(ctx, word, x, y, C.goldD, s);
    ctx.save(); ctx.beginPath(); ctx.rect(x - 2, y - 2, w + 4, 3 * s); ctx.clip();
    text(ctx, word, x, y - 1, '#ffe27a', s);
    ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(x - 2, y + 3 * s - 1, w + 4, 5 * s); ctx.clip();
    text(ctx, word, x, y - 1, C.gold, s);
    ctx.restore();
    const by = y + 7 * s + 4;
    ctx.fillStyle = C.ink; ctx.fillRect(x - 5, by + 1, w + 12, 7);
    ctx.fillStyle = C.redD; ctx.fillRect(x - 6, by, w + 12, 6);
    ctx.fillStyle = C.red; ctx.fillRect(x - 6, by, w + 12, 4);
    ctx.fillStyle = C.redL; ctx.fillRect(x - 6, by, w + 12, 1);
    for (let i = x; i < x + w; i += 10) { ctx.fillStyle = C.gold; ctx.fillRect(i, by + 1, 2, 2); }
  }

  // Propaganda sunburst: alternating red rays fanning out behind the logo, dithered toward the
  // edges so they fade into the battlefield. Drawn once into a cached image (only redrawn on resize).
  private burst: HTMLCanvasElement | null = null;
  sunburst(cx: number, cy: number, r: number) {
    const key = r * 10000 + cx;
    if (!this.burst || (this.burst as any).key !== key) {
      const c = document.createElement('canvas'), w = Math.ceil(r * 3.2), h = r * 2;
      c.width = w; c.height = h; (c as any).key = key;
      const bctx = c.getContext('2d')!, img = bctx.createImageData(w, h), d = img.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = (x - w / 2) / 1.6, dy = y - r, dist = dm.hypot(dx, dy);
        if (dist > r || dist < 6) continue;
        if (!(Math.floor((dm.atan2(dy, dx) / (Math.PI * 2)) * 24 + 24) % 2)) continue;
        const fade = dist / r;
        if ((fade > 0.55 && ((x + y) & 1)) || (fade > 0.8 && ((x | y) & 1))) continue;
        const k = (y * w + x) * 4;
        d[k] = 184; d[k + 1] = 40; d[k + 2] = 28; d[k + 3] = fade < 0.35 ? 64 : 38;
      }
      bctx.putImageData(img, 0, 0);
      this.burst = c;
    }
    this.ctx.drawImage(this.burst, Math.round(cx - this.burst.width / 2), cy - r);
  }

  // The title, two pages (titlePage). The front page: the logo, a card for each kind of game, what the pointed-at thing
  // means, START (beside it the likeliest other step: carry on, or learn to play), and one line saying how the game is set
  // up, which opens the settings. The settings page: every choice in one list (sound and brightness too), explained as you
  // point at it. (It was all on one page: twenty-odd things at once.)
  drawTitle() {
    if (this.titlePage === 'map') { this.drawMapPage(); return; }
    if (this.phone) { if (this.titlePage === 'setup') this.phoneSettings(); else this.phoneTitle(); return; }
    const ctx = this.ctx, items = this.menuItems, L = this.cardLayout(), noteH = 38, bh = 26;
    ctx.fillStyle = 'rgba(8,8,10,0.5)'; ctx.fillRect(0, 0, this.FW, this.FH);
    this.menuRects = [];
    const hot = items[this.menuHot];
    if (this.titlePage === 'setup') {
      const rows = items.filter((m) => m.id !== 'home' && m.id !== 'deploy'), pw = Math.min(this.FW - 16, 300), ph = 17 + rows.length * 16 + 3 * 5;
      const top = this.FH - 20 >= 66 + ph + 8 + noteH + 10 + bh ? 66 : 12; // (a short screen: no logo, so BACK and START stay on it)
      const y = Math.max(top === 66 ? 12 : 4, Math.round((this.FH - (top + ph + 8 + noteH + 10 + bh)) / 2)), px = Math.round((this.FW - pw) / 2);
      if (top === 66) { this.sunburst(Math.round(this.FW / 2), y + 14, Math.round(Math.min(this.FW, this.FH) * 0.26)); this.logo(y); }
      this.drawSettings(rows, px, y + top, pw);
      plate(ctx, `SETTINGS: ${this.R.name}`, px + 8, y + top - 5);
      this.cardRow = [px, pw];
      let yy = y + top + ph + 8;
      this.cardNote(hot?.note || '', C.gold, yy, noteH); yy += noteH + 10;
      const bw = Math.floor((pw - L.gap) / 2);
      this.bigButton(items.find((m) => m.id === 'home')!, px, yy, bw, bh, false);
      this.bigButton(items.find((m) => m.id === 'deploy')!, px + pw - bw, yy, bw, bh, true);
    } else {
      const y = Math.max(12, Math.round((this.FH - (60 + L.rows * (L.ch + L.gap) + noteH + 10 + bh + 8 + 16 + 14)) / 2));
      this.sunburst(Math.round(this.FW / 2), y + 14, Math.round(Math.min(this.FW, this.FH) * 0.26));
      this.logo(y);
      if (this.loadNote) text(ctx, this.loadNote, Math.round((this.FW - textWidth(this.loadNote)) / 2), y + 48, C.bad, 1, C.ink);
      this.cardRow = [L.x0, L.rw];
      const pointed = this.drawModeCards(y + 60);
      let yy = y + 60 + L.rows * (L.ch + L.gap) + 2;
      // what the pointed-at thing means: a card's promise, a button's job, or else the chosen kind of game's
      const k = pointed ?? this.rules, own = !pointed && hot?.note;
      this.cardNote(own ? hot!.note! : MODES[k].note, own ? C.gold : MODE_LOOK[k].accent, yy, noteH); yy += noteH + 10;
      // START, big and red, naming the mode; beside it the likeliest other step: carry on a battle, or (new here) learn to play
      const go = items.find((m) => m.id === 'deploy')!, alt = items.find((m) => m.id === 'continue') ?? (items[0].id === 'learn' ? items[0] : undefined), newHere = alt?.id === 'learn';
      const bw = alt ? Math.floor((L.rw - L.gap) / 2) : Math.min(L.rw, 240);
      if (alt) this.bigButton(alt, L.x0, yy, bw, bh, newHere);
      this.bigButton(go, alt ? L.x0 + L.rw - bw : Math.round((this.FW - bw) / 2), yy, bw, bh, !newHere); // (new here: the lesson is the red one)
      yy += bh + 8;
      // how the game is set up, in a line; it opens the settings
      const plan = this.plan === 'random' ? [] : [`${this.plan.toUpperCase()} PLAN`], teams = storedPlayers() === 4 ? (this.mode === 'teams' ? ', 2 V 2' : ', FREE FOR ALL') : '';
      const sum = [`${this.level.toUpperCase()} ENEMY`, ...plan, `${storedPlayers() - 1} OPPONENT${storedPlayers() > 2 ? 'S' : ''}${teams}`, `${this.sideName(this.side)} V ${this.sideName(this.foe)}`, this.terrain.kind.id === 'classic' ? `${this.sizeName()} MAP` : `${this.terrain.kind.rare === 'RARE' || this.terrain.kind.rare === 'LEGENDARY' ? `${this.terrain.kind.rare}: ` : ''}${this.sizeName()} ${this.terrain.kind.name}`, ...(this.R.endless ? [] : [`$${this.money}`]), ...(this.hints ? [] : ['NO HINTS'])];
      const on = hot?.id === 'setup' || this.under(L.x0, yy, L.rw, 16), cta = 'SETTINGS >';
      while (sum.length > 1 && textWidth(sum.join('  ·  ')) > L.rw - 32 - textWidth(cta)) sum.pop(); // (what doesn't fit is a click away)
      this.menuRects.push({ id: 'setup', x: L.x0, y: yy, w: L.rw, h: 16 });
      panel(ctx, L.x0, yy, L.rw, 16);
      if (on) { ctx.fillStyle = 'rgba(240,192,48,0.07)'; ctx.fillRect(L.x0 + 1, yy + 1, L.rw - 2, 14); }
      text(ctx, sum.join('  ·  '), L.x0 + 8, yy + 5, on ? C.cream : C.muted, 1, C.ink);
      text(ctx, cta, L.x0 + L.rw - 8 - textWidth(cta) - (on ? Math.floor(this.time * 4) % 2 : 0), yy + 5, on ? C.gold : C.goldD, 1, C.ink);
      yy += 16 + 8;
      // the other ways in, as links: a game you saved yourself, or the lesson once you're past it
      this.links(items.filter((m) => (m.id === 'loadsave' || m.id === 'learn' || m.id === 'records') && m !== alt), Math.round(this.FW / 2), yy);
      this.serviceChip(); // (your rank and medals, top left: a click opens the service record)
    }
  }
  // A phone's two title pages: the same pieces as the big screen's, built for a thumb (every target 32 pixels or more:
  // 44 points and up). The front page: the logo and your rank (a tap opens the service record); the modes in one row
  // of small posters, and under them what the picked one is; START and the likeliest other step, big; then how the game
  // is set up, a tap opening the settings, with any other way in (your save, the lesson) as a button beside it.
  phoneTitle() {
    const ctx = this.ctx, W = this.FW, H = this.FH, items = this.menuItems, gap = 4, bh = 34, keys = Object.keys(MODES);
    ctx.fillStyle = 'rgba(8,8,10,0.5)'; ctx.fillRect(0, 0, W, H);
    this.menuRects = [];
    const rw = Math.min(W - 12, 640), x0 = Math.round((W - rw) / 2), cw = Math.floor((rw - (keys.length - 1) * gap) / keys.length), ch = Math.max(56, Math.min(80, H - 186));
    const R = this.R, note = `${R.tag}: ${R.note}`, noteH = 8 + wrapTo(note, rw - 16).length * 10, tall = 40 + ch + 6 + noteH + 6 + bh + 6 + bh;
    const y = Math.max(4, Math.round((H - tall) / 2));
    this.serviceChip();
    const chip = this.menuRects[0], lw = textWidth('GROUND RULES', 3), lx = Math.max(W / 2, chip.x + chip.w + 8 + lw / 2); // (the logo clear of your rank)
    this.sunburst(Math.round(lx), y + 14, Math.round(Math.min(W, H) * 0.26));
    this.logo(y, 3, lx);
    this.menuRects = []; this.serviceChip(); // (again, over the sunburst)
    if (this.loadNote) text(ctx, this.loadNote, Math.round((W - textWidth(this.loadNote)) / 2), y + 32, C.bad, 1, C.ink);
    let yy = y + 40;
    keys.forEach((k, i) => { const x = x0 + i * (cw + gap); this.menuRects.push({ id: 'mode:' + k, x, y: yy - 2, w: cw, h: ch + 2 }); this.drawCard(k, x, yy, cw, ch, MODES[k].name, '', k === this.rules, false); });
    yy += ch + 6;
    this.cardRow = [x0, rw]; this.cardNote(note, MODE_LOOK[this.rules].accent, yy, noteH); yy += noteH + 6;
    const go = items.find((m) => m.id === 'deploy')!, alt = items.find((m) => m.id === 'continue') ?? (items[0].id === 'learn' ? items[0] : undefined), newHere = alt?.id === 'learn';
    const bw = alt ? Math.floor((rw - gap) / 2) : rw;
    if (alt) this.bigButton(alt, x0, yy, bw, bh, newHere);
    this.bigButton(go, alt ? x0 + rw - bw : x0, yy, bw, bh, !newHere);
    yy += bh + 6;
    const more = items.filter((m) => (m.id === 'loadsave' || m.id === 'learn') && m !== alt).map((m) => ({ ...m, label: m.id === 'loadsave' ? 'YOUR SAVE' : m.label }));
    let ex = x0 + rw;
    for (const m of more.reverse()) { const w = textWidth(m.label) + 24; ex -= w; this.bigButton(m, ex, yy, w, bh, false); ex -= gap; }
    const sw = ex - x0, cta = 'SETTINGS >', sum = this.setupLine();
    while (sum.length > 1 && textWidth(sum.join(' · ')) > sw - 24 - textWidth(cta)) sum.pop();
    this.menuRects.push({ id: 'setup', x: x0, y: yy, w: sw, h: bh });
    panel(ctx, x0, yy, sw, bh);
    text(ctx, sum.join(' · '), x0 + 8, yy + 14, C.cream, 1, C.ink);
    text(ctx, cta, x0 + sw - 8 - textWidth(cta), yy + 14, C.gold, 1, C.ink);
  }
  // how the game is set up, in words: the title's line that opens the settings
  setupLine() {
    const plan = this.plan === 'random' ? [] : [`${this.plan.toUpperCase()} PLAN`], teams = storedPlayers() === 4 ? (this.mode === 'teams' ? ', 2 V 2' : ', FREE FOR ALL') : '';
    return [`${this.level.toUpperCase()} ENEMY`, ...plan, `${storedPlayers() - 1} OPPONENT${storedPlayers() > 2 ? 'S' : ''}${teams}`, `${this.sideName(this.side)} V ${this.sideName(this.foe)}`, this.terrain.kind.id === 'classic' ? `${this.sizeName()} MAP` : `${this.terrain.kind.rare === 'RARE' || this.terrain.kind.rare === 'LEGENDARY' ? `${this.terrain.kind.rare}: ` : ''}${this.sizeName()} ${this.terrain.kind.name}`, ...(this.R.endless ? [] : [`$${this.money}`]), ...(this.hints ? [] : ['NO HINTS'])];
  }
  // The map picker: the map START will play, as a picture made from its seed (off the page, so flicking stays smooth), its
  // type and how rare, and its name. < and > flick back through maps you've seen and on to new ones (the next is made
  // before you ask). Down the side, every map type: ask for one you've found (the rest stay ??? until you find one: a rare
  // map is a find, and finding one is cheered). Save the ones you like; a name or a link brings any map back, anywhere.
  // A phone: the same, with tiles for fingers; a tap on either half of the picture flicks.
  drawMapPage() {
    const ctx = this.ctx, P = this.picker, cur = this.chosen, kind = kindOfPick(cur), phone = this.phone, t = this.time, FW = this.FW, FH = this.FH;
    ctx.fillStyle = 'rgba(8,8,10,0.66)'; ctx.fillRect(0, 0, FW, FH);
    this.menuRects = [];
    if (P.filter === 'featured' && !featuredFits(this.players)) P.filter = ''; // (back to the settings for more players: the featured maps are duels)
    const bh = phone ? 34 : 26, rw = phone ? Math.max(150, Math.min(260, FW - 12 - 8 - Math.min(200, FH - 2 * 6 - 14 - bh - 8))) : 214;
    const s = 2 * Math.floor(Math.max(80, Math.min(phone ? 200 : 300, phone ? Math.min(FH - 12 - 14 - bh - 8, FW - 12 - 8 - rw) : FH - 120)) / 2), W = s + (phone ? 8 : 12) + rw;
    const ph = Math.max(236, s + 2), top = phone ? 2 : 14, H = top + (phone ? s : Math.max(s + 30, ph)) + 10 + bh, x0 = Math.round((FW - W) / 2), y0 = Math.max(4, Math.round((FH - H) / 2)), x1 = x0 + s + (phone ? 8 : 12), y = y0 + top;
    if (this.previews?.size !== s) { this.previews?.close(); this.previews = new Previews(this.players, s); }
    const pv = this.previews.get(cur.seed, [P.at < P.trail.length - 1 && !P.filter ? P.trail[P.at + 1].seed : P.ahead.seed, P.trail[P.at - 1]?.seed ?? '']) ?? null;
    if (pv && P.shown !== cur.name) { // a map seen for the first time this visit: a rare one, or the first of its type, is cheered
      P.shown = cur.name; P.last = pv;
      const first = !WEST && noteFound(kind);
      if (shines(kind) || (first && kind.id !== 'classic')) { P.cheer = { name: cur.name, t, first }; if (kind.rare === 'LEGENDARY') audio.fanfare(); else audio.medal(); }
    }
    const cheer = P.cheer.name === cur.name ? t - P.cheer.t : 99, rareC = ({ COMMON: C.muted, UNCOMMON: C.ok, RARE: '#7aa6e8', LEGENDARY: C.gold } as Record<string, string>);
    if (!phone) plate(ctx, 'CHOOSE A MAP', x0 + 8, y - 5); // (a phone: no room over the picture)
    // the picture
    if (cheer < 4 || shines(kind)) this.sunburst(x0 + s / 2, y + s / 2, Math.round(s * (cheer < 4 ? 0.62 + 0.04 * dm.sin(t * 6) : 0.58)));
    ctx.fillStyle = shines(kind) ? (Math.floor(t * 2) % 2 && cheer < 4 ? C.gold : C.goldD) : C.ink; ctx.fillRect(x0 - 2, y - 2, s + 4, s + 4);
    const img = pv ?? P.last;
    if (img) {
      ctx.drawImage(img.img, x0, y);
      if (!pv) { ctx.fillStyle = 'rgba(8,8,10,0.55)'; ctx.fillRect(x0, y, s, s); }
      else { // where everyone starts (you in blue) and the citadel in the middle
        const mx = x0 + Math.round(pv.mid[0]), my = y + Math.round(pv.mid[1]); ctx.fillStyle = C.ink; ctx.fillRect(mx - 2, my - 2, 5, 5); ctx.fillStyle = C.gold; ctx.fillRect(mx - 1, my - 1, 3, 3);
        pv.bases.forEach(([bx, by], i) => { const x = x0 + Math.round(bx), yy = y + Math.round(by); ctx.fillStyle = C.ink; ctx.fillRect(x - 3, yy - 3, 7, 7); ctx.fillStyle = i === 0 ? '#6a9ce0' : '#e05a48'; ctx.fillRect(x - 2, yy - 2, 5, 5); if (i === 0) text(ctx, 'YOU', x - 8, yy - 13, '#9ac0f0', 1, C.ink); });
      }
    } else { ctx.fillStyle = C.screen; ctx.fillRect(x0, y, s, s); }
    if (!pv) { const m = 'MAKING THE MAP' + '...'.slice(0, Math.floor(t * 4) % 4); text(ctx, m, x0 + Math.round((s - textWidth('MAKING THE MAP...')) / 2), y + s / 2 - 3, C.cream, 1, C.ink); }
    // < and > on the picture (a click or tap on either half flicks)
    const half = Math.round(s / 2);
    for (const [id, label, ax] of [['map:prev', '<', x0 + 4], ['map:next', '>', x0 + s - 14]] as [string, string, number][]) {
      const hot = this.under(id === 'map:prev' ? x0 : x0 + half, y, half, s), off = id === 'map:prev' && P.at === 0, bob = hot ? Math.floor(t * 4) % 2 : 0;
      this.menuRects.push({ id, x: id === 'map:prev' ? x0 : x0 + half, y, w: half, h: s });
      if (!off) text(ctx, label, ax + (id === 'map:prev' ? -bob : bob), y + s - 19, hot ? C.gold : C.cream, 2, C.ink); // (low in the corners: the middle of the sides is where the armies start)
    }
    if (cheer < 4) { // the cheer: a ribbon across the picture
      const word = P.cheer.first && !shines(kind) ? 'NEW MAP TYPE FOUND!' : `${kind.rare} MAP!`, sc = textWidth(word, 2) + 16 <= s ? 2 : 1, bw = textWidth(word, sc) + 16, bx = x0 + Math.round((s - bw) / 2), by = y + 10 + Math.round(2 * dm.sin(t * 8));
      ctx.fillStyle = C.ink; ctx.fillRect(bx + 2, by + 2, bw, 7 * sc + 8); ctx.fillStyle = kind.rare === 'LEGENDARY' ? C.redD : C.metalD; ctx.fillRect(bx, by, bw, 7 * sc + 8);
      ctx.fillStyle = kind.rare === 'LEGENDARY' ? C.red : C.metalL; ctx.fillRect(bx, by, bw, 2);
      text(ctx, word, bx + 8, by + 4, Math.floor(t * 6) % 2 ? C.gold : C.cream, sc, C.ink);
      if (P.cheer.first && shines(kind)) { const f = 'A NEW MAP TYPE FOUND'; text(ctx, f, x0 + Math.round((s - textWidth(f)) / 2), by + 7 * sc + 12, C.gold, 1, C.ink); }
    }
    // the words: the type, how rare, what it's like, its name
    let ry = y;
    const nameSc = !phone && textWidth(kind.name, 2) <= rw ? 2 : 1;
    if (phone) { // (beside the picture: the type, how rare, its name and two lines of what it's like)
      text(ctx, kind.name, x1, ry, shines(kind) ? C.gold : C.cream, nameSc, C.ink); ry += 11;
      if (!WEST) { text(ctx, `${kind.rare}: ${kind.weight}% OF MAPS`, x1, ry, rareC[kind.rare], 1, C.ink); ry += 12; }
      const nm = P.typing !== null ? P.typing + (Math.floor(t * 2) % 2 ? '_' : ' ') : cur.name; text(ctx, nm, x1, ry, C.cream, 1, C.ink); if (isSaved(cur)) text(ctx, '*', x1 + textWidth(nm) + 4, ry, C.gold, 1, C.ink); ry += 12;
      wrapTo(kind.note, rw).slice(0, Math.max(1, Math.floor((y + s - 2 * 38 - 8 - ry) / 10))).forEach((l) => { text(ctx, l, x1, ry, C.muted, 1, C.ink); ry += 10; });
      // tiles: the type asked for (turns both ways), save, share
      const tw = Math.floor((rw - 4) / 2), th = 38, ty = y + s - 2 * th - 4, F = P.filter === 'saved' ? 'SAVED MAPS' : P.filter === 'featured' ? 'FEATURED MAPS' : P.filter ? KINDS.find((k) => k.id === P.filter)!.name : 'ANY TYPE';
      if (!WEST) { this.menuRects.push({ id: 'map:filter<', x: x1, y: ty, w: Math.round(rw * 0.35), h: th }, { id: 'map:filter', x: x1 + Math.round(rw * 0.35), y: ty, w: rw - Math.round(rw * 0.35), h: th }); this.tile('MAP TYPE', F, x1, ty, rw, th, this.menuOver === 'map:filter'); }
      this.menuRects.push({ id: 'map:save', x: x1, y: ty + th + 4, w: tw, h: th }, { id: 'map:link', x: x1 + rw - tw, y: ty + th + 4, w: tw, h: th });
      this.tile('THIS MAP', isSaved(cur) ? 'SAVED *' : 'SAVE IT', x1, ty + th + 4, tw, th, this.menuOver === 'map:save', false, isSaved(cur));
      this.tile('SEND A LINK', navigator.share ? 'SHARE' : 'COPY', x1 + rw - tw, ty + th + 4, tw, th, this.menuOver === 'map:link', false);
    } else {
      panel(ctx, x1, y - 2, rw, ph); rivets(ctx, x1, y - 2, rw, ph);
      ry += 6; text(ctx, kind.name, x1 + 8, ry, shines(kind) ? C.gold : C.cream, nameSc, C.ink); ry += nameSc * 7 + 5;
      if (!WEST) { text(ctx, kind.rare, x1 + 8, ry, rareC[kind.rare], 1, C.ink); const odds = `${kind.weight}% OF MAPS`; text(ctx, odds, x1 + rw - 8 - textWidth(odds), ry, C.muted, 1, C.ink); ry += 13; }
      const lines = wrapTo(kind.note, rw - 16).slice(0, 4); lines.forEach((l, i) => text(ctx, l, x1 + 8, ry + i * 10, C.cream, 1, C.ink)); ry += 42;
      if (!WEST) { // every type: the one asked for lit, this map's marked; ones not yet found are ???
        const found = foundKinds(), saved = savedMaps().length, head = `MAP TYPES: ${found.size} OF ${KINDS.length} FOUND`;
        ctx.fillStyle = C.metalD; ctx.fillRect(x1 + 6, ry - 4, rw - 12, 1);
        text(ctx, head, x1 + 8, ry, C.muted, 1, C.ink); ry += 12;
        const rows: [string, string, string, string][] = [['', 'ANY TYPE', '', C.cream], ...(featuredFits(this.players) ? [['featured', `FEATURED MAPS (${FEATURED.length})`, '', C.gold] as [string, string, string, string]] : []), ...KINDS.map((k) => [k.id, found.has(k.id) ? k.name : '???', `${k.weight}%`, rareC[k.rare]] as [string, string, string, string]), ['saved', `SAVED MAPS (${saved})`, '', C.gold]];
        const rh = Math.max(8, Math.min(12, Math.floor((y + ph - 4 - ry) / rows.length)));
        for (const [id, label, odds, col] of rows) {
          const on = P.filter === id, hot = this.under(x1 + 4, ry - 2, rw - 8, rh), mine = id && id === kind.id, dim = label === '???' || (id === 'saved' && !saved);
          this.menuRects.push({ id: 'map:filter=' + id, x: x1 + 4, y: ry - 2, w: rw - 8, h: rh });
          if (on || hot) { ctx.fillStyle = on ? C.red : C.metalL; ctx.fillRect(x1 + 5, ry - 2, rw - 10, rh); }
          ctx.fillStyle = col; ctx.fillRect(x1 + 10, ry + 2, 3, 3);
          text(ctx, label, x1 + 17, ry, dim ? C.muted : on || hot ? C.gold : C.cream, 1, C.ink);
          if (odds) text(ctx, odds, x1 + rw - 10 - textWidth(odds), ry, on ? C.cream : C.muted, 1, C.ink);
          if (mine) text(ctx, '<', x1 + rw - 42, ry, C.gold, 1, C.ink);
          ry += rh;
        }
      }
      // under the picture: its name (click to type one), and save and share
      const ny = y + s + 6, typing = P.typing !== null, nm = typing ? P.typing + (Math.floor(t * 2) % 2 ? '_' : ' ') : cur.name, hot = typing || this.under(x0, ny - 3, s, 13);
      this.menuRects.push({ id: 'map:type', x: x0, y: ny - 3, w: s, h: 13 });
      ctx.fillStyle = typing ? C.screenL : hot ? C.metalL : C.metal; ctx.fillRect(x0, ny - 3, s, 13);
      text(ctx, nm, x0 + Math.round((s - textWidth(nm)) / 2), ny, typing || hot ? C.gold : C.cream, 1, C.ink);
      this.links([{ id: 'map:save', label: isSaved(cur) ? 'SAVED *' : 'SAVE' }, { id: 'map:type', label: typing ? 'ENTER: SHOW IT' : 'TYPE A NAME' }, { id: 'map:link', label: 'COPY LINK' }], x0 + s / 2, ny + 15);
    }
    // a passing word (a link copied, a type not found yet), just over the buttons
    const note = t - P.note.t < 3 ? P.note.text : '';
    if (note) { const nx = Math.round((FW - textWidth(note)) / 2), ny = y0 + H - bh - 13; ctx.fillStyle = C.ink; ctx.fillRect(nx - 4, ny - 3, textWidth(note) + 8, 12); text(ctx, note, nx, ny, C.gold, 1, C.ink); }
    const by = y0 + H - bh, items = this.menuItems;
    this.bigButton(items.find((m) => m.id === 'map:back')!, x0, by, phone ? Math.floor((W - 4) / 3) : s, bh, false);
    this.bigButton(items.find((m) => m.id === 'deploy')!, phone ? x0 + Math.floor((W - 4) / 3) + 4 : x1, by, phone ? W - Math.floor((W - 4) / 3) - 4 : rw, bh, true);
  }
  // A phone's settings: a tile for each choice, its name small above its value, four across. A tap on the right of a tile
  // turns it on a step, on the left back a step (its arrows say so); what the last one touched means sits under them.
  // (THE MAP opens the map picker.)
  phoneSettings() {
    const ctx = this.ctx, W = this.FW, H = this.FH, items = this.menuItems, gap = 4, bh = 34;
    ctx.fillStyle = 'rgba(8,8,10,0.62)'; ctx.fillRect(0, 0, W, H);
    this.menuRects = [];
    const HEAD: Record<string, string> = { level: 'ENEMY', players: 'OPPONENTS', mode: 'SIDES', plan: 'ENEMY PLAN', side: 'YOUR SIDE', foe: 'ENEMY SIDE', size: 'MAP SIZE', money: 'MONEY', hints: 'HINTS', 'map:open': 'THE MAP', sound: 'SOUND', brightness: 'BRIGHTNESS' };
    const tiles = items.filter((m) => HEAD[m.id]), cols = 4, rows = Math.ceil(tiles.length / cols), rw = Math.min(W - 12, 560), x0 = Math.round((W - rw) / 2), tw = Math.floor((rw - (cols - 1) * gap) / cols);
    const touched = items.find((m) => m.id === this.menuOver) ?? items[this.menuHot], note = touched && HEAD[touched.id] ? touched.note ?? '' : 'TAP A SETTING TO CHANGE IT. THE LEFT OF A TILE GOES BACK A STEP.';
    const noteH = 8 + 3 * 10, th = Math.max(32, Math.min(44, Math.floor((H - 8 - 16 - noteH - bh - 3 * 6 - (rows - 1) * gap) / rows))), tall = 16 + rows * th + (rows - 1) * gap + 6 + noteH + 6 + bh;
    let y = Math.max(4, Math.round((H - tall) / 2));
    text(ctx, `SETTINGS: ${this.R.name}`, x0, y + 2, C.gold, 1, C.ink); y += 16;
    tiles.forEach((m, i) => {
      const x = x0 + (i % cols) * (tw + gap), ty = y + Math.floor(i / cols) * (th + gap), on = touched === m, value = m.label.slice(m.label.indexOf(': ') + 2), turns = m.id !== 'map:open';
      if (turns) this.menuRects.push({ id: m.id + '<', x, y: ty, w: Math.round(tw * 0.35), h: th });
      this.menuRects.push({ id: m.id, x: turns ? x + Math.round(tw * 0.35) : x, y: ty, w: turns ? tw - Math.round(tw * 0.35) : tw, h: th });
      this.tile(HEAD[m.id], value, x, ty, tw, th, on, turns, m.id === 'map:open' && shines(kindOfPick(this.chosen)));
    });
    let yy = y + rows * th + (rows - 1) * gap + 6;
    this.cardRow = [x0, rw]; this.cardNote(note, C.gold, yy, noteH); yy += noteH + 6;
    const bw = Math.floor((rw - gap) / 2);
    this.bigButton(items.find((m) => m.id === 'home')!, x0, yy, bw, bh, false);
    this.bigButton(items.find((m) => m.id === 'deploy')!, x0 + rw - bw, yy, bw, bh, true);
  }
  // A phone's setting as a tile: its name small, its value under it, arrows either side (lit red: the one last touched)
  tile(head: string, value: string, x: number, y: number, w: number, h: number, on: boolean, turns = true, shine = false) {
    const ctx = this.ctx, vy = y + Math.round(h / 2) + 2;
    panel(ctx, x, y, w, h);
    if (on) { ctx.fillStyle = C.red; ctx.fillRect(x + 1, y + 1, w - 2, h - 2); ctx.fillStyle = C.redL; ctx.fillRect(x + 1, y + 1, w - 2, 1); ctx.fillStyle = C.redD; ctx.fillRect(x + 1, y + h - 2, w - 2, 1); }
    text(ctx, head, x + Math.round((w - textWidth(head)) / 2), y + Math.round(h / 2) - 9, on ? C.cream : C.muted, 1, C.ink);
    let v = value; while (v.length > 1 && textWidth(v) > w - 24) v = v.slice(0, -1);
    text(ctx, v, x + Math.round((w - textWidth(v)) / 2), vy, on || shine ? C.gold : C.cream, 1, C.ink);
    const bob = on ? Math.floor(this.time * 4) % 2 : 0;
    if (turns) text(ctx, '<', x + 4 - bob, vy - 4, on ? C.gold : C.goldD, 1, C.ink);
    text(ctx, '>', x + w - 9 + bob, vy - 4, on ? C.gold : C.goldD, 1, C.ink);
  }
  under(x: number, y: number, w: number, h: number) { const M = this.mouse; return M.hx > x && M.hx < x + w && M.hy > y && M.hy < y + h; }
  // A row of small links: muted, gold and underlined when pointed at.
  links(ms: { id: string; label: string }[], x: number, y: number) { // (centred on x)
    const ctx = this.ctx, lw = ms.reduce((a, m) => a + textWidth(m.label), 0) + Math.max(0, ms.length - 1) * 18;
    let lx = Math.round(x - lw / 2);
    for (const m of ms) {
      const w = textWidth(m.label), hot = this.menuItems[this.menuHot]?.id === m.id || this.under(lx - 3, y - 3, w + 6, 13);
      this.menuRects.push({ id: m.id, x: lx - 3, y: y - 3, w: w + 6, h: 13 });
      text(ctx, m.label, lx, y, hot ? C.gold : C.muted, 1, C.ink); if (hot) { ctx.fillStyle = C.gold; ctx.fillRect(lx, y + 9, w, 1); }
      lx += w + 18;
    }
  }
  // A big button: red for the one to press, gunmetal for the other; its label large where it fits.
  bigButton(m: { id: string; label: string }, x: number, y: number, w: number, h: number, red: boolean) {
    const ctx = this.ctx, hot = this.menuItems[this.menuHot]?.id === m.id || this.under(x, y, w, h), sc = textWidth(m.label, 2) + 40 <= w ? 2 : 1;
    this.menuRects.push({ id: m.id, x, y, w, h });
    ctx.fillStyle = C.ink; ctx.fillRect(x - 1, y - 1, w + 2, h + 3);
    ctx.fillStyle = red ? (hot ? C.redL : C.red) : (hot ? C.metalLL : C.metalL); ctx.fillRect(x, y, w, h);
    ctx.fillStyle = red ? (hot ? '#ffffff80' : C.redL) : (hot ? '#7a8a9a' : C.metalLL); ctx.fillRect(x, y, w, 1); ctx.fillStyle = red ? C.redD : C.metalD; ctx.fillRect(x, y + h - 2, w, 2);
    text(ctx, m.label, Math.round(x + (w - textWidth(m.label, sc)) / 2), y + Math.round((h - 2 - 7 * sc) / 2), red || hot ? C.gold : C.cream, sc, C.ink);
    if (hot) { const bob = Math.floor(this.time * 4) % 2; text(ctx, '>', x + 8 + bob, y + Math.round((h - 9) / 2), C.gold, 1, C.ink); text(ctx, '<', x + w - 13 - bob, y + Math.round((h - 9) / 2), C.gold, 1, C.ink); }
  }
  // The settings page's list: what each is on the left, its value between arrows on the right (a click turns it to the
  // next), grouped by a little space: the enemy, the sides, the world, the screen and sound.
  drawSettings(rows: { id: string; label: string }[], px: number, py: number, pw: number) {
    const ctx = this.ctx, t = this.time, HEAD: Record<string, string> = { level: 'ENEMY', players: 'OPPONENTS', mode: 'SIDES', plan: 'ENEMY PLAN', side: 'YOUR SIDE', foe: 'ENEMY SIDE', size: 'MAP SIZE', money: 'STARTING MONEY', hints: 'HINTS', 'map:open': 'THE MAP', sound: 'SOUND', brightness: 'BRIGHTNESS' };
    const ph = 17 + rows.length * 16 + 3 * 5;
    panel(ctx, px, py, pw, ph); rivets(ctx, px, py, pw, ph);
    let ty = py + 14; // (under its name plate)
    for (const m of rows) {
      if (m.id === 'side' || m.id === 'size' || m.id === 'sound') ty += 5; // (a gap before the sides, the world, and the screen and sound)
      const hot = this.menuItems[this.menuHot]?.id === m.id || this.under(px, ty - 3, pw, 14), value = m.label.slice(m.label.indexOf(': ') + 2);
      this.menuRects.push({ id: m.id, x: px, y: ty - 3, w: pw, h: 14 });
      if (hot) { ctx.fillStyle = C.red; ctx.fillRect(px + 6, ty - 3, pw - 12, 13); ctx.fillStyle = C.redL; ctx.fillRect(px + 6, ty - 3, pw - 12, 1); ctx.fillStyle = C.redD; ctx.fillRect(px + 6, ty + 9, pw - 12, 1); }
      text(ctx, HEAD[m.id], px + 12, ty, hot ? C.cream : C.muted, 1, C.ink);
      const vw = textWidth(value), vx = px + pw - 22 - vw, bob = hot ? Math.floor(t * 4) % 2 : 0;
      text(ctx, value, vx, ty, hot || (m.id === 'map:open' && shines(kindOfPick(this.chosen))) ? C.gold : C.cream, 1, C.ink); // (a rare map's name shines)
      if (m.id !== 'map:open') text(ctx, '<', vx - 10 - bob, ty, hot ? C.gold : C.goldD, 1, C.ink);
      text(ctx, '>', px + pw - 16 + bob, ty, hot ? C.gold : C.goldD, 1, C.ink); // (THE MAP opens the picker: only forward)
      ty += 16;
    }
  }

  // A riveted panel of menu items; remembers where each item is for clicks.
  drawMenu(cx: number, py: number): number { // (centred on cx; returns where it ends, the note under it included)
    const ctx = this.ctx, items = this.menuItems, ph = 16 + items.length * 16, pw = Math.max(120, ...items.map((m) => textWidth(m.label) + 44)), px = Math.round(cx - pw / 2); // (as wide as its longest label, with room for the pointers)
    panel(ctx, px, py, pw, ph); rivets(ctx, px, py, pw, ph);
    this.menuRects = [];
    items.forEach((m, i) => {
      const label = m.label, ty = py + 9 + i * 16, hot = i === this.menuHot;
      this.menuRects.push({ id: m.id, x: px, y: ty - 3, w: pw, h: 14 });
      if (hot) {
        ctx.fillStyle = C.red; ctx.fillRect(px + 6, ty - 3, pw - 12, 13);
        ctx.fillStyle = C.redL; ctx.fillRect(px + 6, ty - 3, pw - 12, 1);
        ctx.fillStyle = C.redD; ctx.fillRect(px + 6, ty + 9, pw - 12, 1);
        const bob = Math.floor(this.time * 4) % 2; // a small pointer that nudges in and out
        text(ctx, '>', px + 10 + bob, ty, C.gold, 1, C.ink); text(ctx, '<', px + pw - 15 - bob, ty, C.gold, 1, C.ink);
      }
      text(ctx, label, Math.round(px + (pw - textWidth(label)) / 2), ty, hot ? C.gold : C.cream, 1, C.ink);
    });
    const note = items[this.menuHot]?.note; // what the pointed-at choice means, under the menu
    if (note) {
      const w = Math.max(pw, 220), lines = wrapTo(note, w - 16);
      const nx = Math.round(px + pw / 2 - w / 2), ny = py + ph + 6, nh = 8 + lines.length * 10;
      panel(ctx, nx, ny, w, nh);
      lines.forEach((l, i) => text(ctx, l, Math.round(nx + (w - textWidth(l)) / 2), ny + 5 + i * 10, l.includes('SUGGESTED') ? C.gold : C.cream, 1, C.ink));
      return ny + nh;
    }
    return py + ph;
  }
  // The modes, all in view at once: a card each (see drawCard), as many in a row as fit, the rows evened out.
  cardLayout() {
    const n0 = Object.keys(MODES).length, cw = Math.max(98, Math.min(104, Math.floor((this.FW - 10 + 6) / n0) - 6)), n = n0, ch = 96, gap = 6, fit = Math.max(1, Math.min(n, Math.floor((this.FW - 10 + gap) / (cw + gap)))), rows = Math.ceil(n / fit), cols = Math.ceil(n / rows), rw = cols * (cw + gap) - gap; // (cards a little narrower rather than a second row: two rows ran the page off a small screen)
    return { cw, ch, gap, rows, cols, rw, x0: Math.round((this.FW - rw) / 2) };
  }
  // The one picked stands up, lit in its colour; the rest sit back, a little dimmer, until pointed at. Returns the one pointed at.
  drawModeCards(y: number): string | null {
    const { cw, ch, gap, cols, x0 } = this.cardLayout();
    let pointed: string | null = null;
    Object.keys(MODES).forEach((k, i) => {
      const m = MODES[k], x = x0 + (i % cols) * (cw + gap), y0 = y + 2 + Math.floor(i / cols) * (ch + gap), over = this.under(x, y0 - 2, cw, ch + 2);
      if (over) pointed = k;
      this.menuRects.push({ id: 'mode:' + k, x, y: y0 - 2, w: cw, h: ch + 2 });
      const best = m.survive ? this.setting('best-' + k, '0') : '0', tag = Number(best) ? `BEST ${Math.floor(+best / 60)}:${String(+best % 60).padStart(2, '0')}` : m.tag; // (NIGHTMARE shows your best time once you have one)
      this.drawCard(k, x, y0, cw, ch, m.name, tag, k === this.rules, over);
    });
    return pointed;
  }
  // A card like a little poster: its own sky and scene (MODE_LOOK, modeScene), its picture (MODE_CAST), a name and a
  // promise. on: lit in its colour and standing up a little; the others sit back until pointed at (over).
  drawCard(k: string, x: number, y0: number, cw: number, ch: number, name: string, tag: string, on: boolean, over: boolean) {
    const ctx = this.ctx, L = MODE_LOOK[k], t = this.time, cy = y0 - (on ? 2 : 0);
    if (on) { ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(x + 2, cy + ch, cw - 2, 3); } // its shadow on the page
    panel(ctx, x, cy, cw, ch);
    // the scene: a banded sky, its own motif, and ground for the picture to stand on
    const sx = x + 4, sy = cy + 4, sw = cw - 8, sh = ch - (tag ? 30 : 18), gy = sy + sh - 9; // (no promise under the name: a phone's small cards, the picture taller)
    ctx.save(); ctx.beginPath(); ctx.rect(sx, sy, sw, sh); ctx.clip();
    const band = Math.ceil((gy - sy) / L.sky.length);
    L.sky.forEach((c, j) => { ctx.fillStyle = c; ctx.fillRect(sx, sy + j * band, sw, band); if (j) { ctx.fillStyle = L.sky[j - 1]; for (let px = sx + (j & 1); px < sx + sw; px += 2) ctx.fillRect(px, sy + j * band, 1, 1); } }); // (a dithered row where bands meet)
    // the picture stands with its front row on the ground line, and the ground runs back to a horizon just behind its
    // back row, so nothing at the back stands in the sky
    const { img: art, feet } = this.modeArt(k), mx = x + cw / 2, bob = on ? Math.round(dm.sin(t * 3) * 0.6) : 0, front = Math.max(...feet.map((q) => q[1])), back = Math.min(...feet.map((q) => q[1]));
    const ax = Math.round(mx - art.width / 2), top = gy + 2 - Math.round(front), hz = Math.max(sy + 12, Math.min(gy - 2, top + Math.round(back) - 5)), my = top + art.height / 2;
    this.modeScene(k, sx, sy, sw, hz, t);
    const glow = ctx.createRadialGradient(mx, my, 4, mx, my, 40); glow.addColorStop(0, L.glow); glow.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = glow; ctx.fillRect(sx, sy, sw, hz - sy); // a backlight to pick it out
    const land = ctx.createLinearGradient(0, hz, 0, sy + sh); land.addColorStop(0, L.ground[1]); land.addColorStop(1, L.ground[0]); ctx.fillStyle = land; ctx.fillRect(sx, hz, sw, sy + sh - hz); // (lighter far off, darker close up)
    const haze = ctx.createLinearGradient(0, hz, 0, hz + 8); haze.addColorStop(0, L.sky[L.sky.length - 1]); haze.addColorStop(1, 'rgba(0,0,0,0)'); ctx.globalAlpha = 0.6; ctx.fillStyle = haze; ctx.fillRect(sx, hz, sw, 8); ctx.globalAlpha = 1; // (the far ground fades into the sky)
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; for (const [fx, fy, fw] of feet) { ctx.beginPath(); ctx.ellipse(ax + fx, top + fy + 1, Math.max(0.5, fw * 0.55), Math.max(1.5, fw * 0.12), 0, 0, Math.PI * 2); ctx.fill(); } // a shadow under each one
    ctx.drawImage(art, ax, top + bob);
    const vig = ctx.createRadialGradient(mx, sy + sh / 2, sh * 0.45, mx, sy + sh / 2, sw * 0.72); vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.5)'); ctx.fillStyle = vig; ctx.fillRect(sx, sy, sw, sh); // darker at the edges, like a photo
    ctx.restore();
    ctx.fillStyle = C.metalD; ctx.fillRect(sx - 1, sy - 1, sw + 2, 1); ctx.fillRect(sx - 1, sy - 1, 1, sh + 2); ctx.fillStyle = C.metalL; ctx.fillRect(sx - 1, sy + sh, sw + 2, 1); // (the picture sits in the panel)
    if (!on && !over) { ctx.fillStyle = 'rgba(8,8,10,0.4)'; ctx.fillRect(sx, sy, sw, sh); } // (the others' pictures sit back until pointed at; their names stay readable)
    text(ctx, name, Math.round(x + (cw - textWidth(name)) / 2), sy + sh + 3, on || over ? C.gold : C.cream, 1, C.ink);
    text(ctx, tag, Math.round(x + (cw - textWidth(tag)) / 2), sy + sh + 14, on || over ? L.accent : '#aaa690', 1, C.ink);
    if (on) { // lit in its colour, with gold corners
      ctx.fillStyle = L.accent; ctx.fillRect(x, cy, cw, 2); ctx.fillRect(x, cy + ch - 2, cw, 2); ctx.fillRect(x, cy, 2, ch); ctx.fillRect(x + cw - 2, cy, 2, ch);
      ctx.fillStyle = C.gold; for (const [qx, qy] of [[x, cy], [x + cw - 4, cy], [x, cy + ch - 4], [x + cw - 4, cy + ch - 4]]) ctx.fillRect(qx, qy, 4, 4);
    } else if (over) { ctx.fillStyle = L.accent; ctx.fillRect(x + 4, cy + ch - 3, cw - 8, 1); }
  }
  // What the pointed-at thing means, in a panel as wide as the row (cardRow) and nh tall, trimmed in its colour.
  cardRow: [number, number] = [0, 0];
  cardNote(note: string, accent: string, ny: number, nh: number) {
    const ctx = this.ctx, [nx, w] = this.cardRow, lines = wrapTo(note, w - 16);
    panel(ctx, nx, ny, w, nh); ctx.fillStyle = accent; ctx.fillRect(nx + 1, ny + 1, 2, nh - 2);
    const ty = ny + Math.round((nh - lines.length * 10 + 3) / 2);
    lines.forEach((l, i) => text(ctx, l, Math.round(nx + (w - textWidth(l)) / 2), ty + i * 10, l.includes('SUGGESTED') ? C.gold : C.cream, 1, C.ink));
  }
  // Each mode card's picture, made once: its cast (MODE_CAST) baked fresh from the models at whatever size fills the
  // frame, so a 3-pixel rifleman and a building both come out crisp and the same size on screen, then outlined in ink so
  // it stands out from the sky. (Blowing up the game's small icons came out blurry, tiny or cut off.)
  private modeArts = new Map<string, { img: HTMLCanvasElement; feet: [number, number, number][] }>(); // (feet: where each model stands in the picture, and how wide its shadow)
  modeArt(k: string, coat?: number[]): { img: HTMLCanvasElement; feet: [number, number, number][] } { // coat: your army in another paint (the armoury)
    const had = this.modeArts.get(coat ? k + coat.join() : k); if (had) return had;
    const W = 480, H = 360, paint = (sc: number) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const cg = c.getContext('2d')!, feet: [number, number, number][] = [];
      for (const { m: key, x: dx, y: dy, haze, size, team, left } of [...MODE_CAST[k]].sort((p, q) => p.y - q.y)) { // (back row first)
        const u = haze ? document.createElement('canvas') : c, g = u.getContext('2d')!; if (haze) { u.width = W; u.height = H; }
        const yaw = left ? Math.PI - CARD_YAW : CARD_YAW, def = ((k === 'west' && WILD[key]) || ART[key] || BASE[key])(), px = W / 2 + dx * sc, py = H * 0.7 + dy * sc, opts = { team: coat && !team ? coat : TEAMS[team ?? 0], yaw, scale: sc * (size ?? 1), tilt: { axis: { x: 1, y: 0, z: 0 }, angle: CARD_TILT } };
        const body = bake(def, 'body', opts)[0]; feet.push([px, py, opts.scale * (BASE[key] || key === 'fieldCommand' || key === 'colossus' ? 22 : 12)]);
        g.drawImage(body.img, Math.round(px - body.ax), Math.round(py - body.ay));
        if (def.turret) { // on its body where the game puts it: its mount turned and tipped like the body, then seen as the bake's camera sees it
          const tur = bake(def, 'turret', opts)[0], at = def.turretAt!, v = turned(turned({ x: (at[0] - def.bodyPivot[0]) * opts.scale, y: (at[1] - def.bodyPivot[1]) * opts.scale, z: (at[2] - def.bodyPivot[2]) * opts.scale }, { x: 0, y: 1, z: 0 }, -yaw), opts.tilt.axis, CARD_TILT);
          g.drawImage(tur.img, Math.round(px + v.x - tur.ax), Math.round(py + SQ * v.z - v.y - tur.ay));
        }
        if (haze) { g.globalCompositeOperation = 'source-atop'; g.globalAlpha = haze; g.fillStyle = MODE_LOOK[k].sky[MODE_LOOK[k].sky.length - 1]; g.fillRect(0, 0, W, H); cg.drawImage(u, 0, 0); } // (washed towards the sky's colour)
      }
      const px = cg.getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return { c, x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1, feet };
    };
    const first = paint(1), [fw, fh] = MODE_FIT[k] ?? FIT, f = Math.min(fw / first.w, fh / first.h), pic = paint(f); // (measure, then bake again at the size that fills the frame)
    const out = document.createElement('canvas'); out.width = pic.w + 2; out.height = pic.h + 2;
    const ink = document.createElement('canvas'); ink.width = out.width; ink.height = out.height;
    const ig = ink.getContext('2d')!; ig.drawImage(pic.c, pic.x0, pic.y0, pic.w, pic.h, 1, 1, pic.w, pic.h); ig.globalCompositeOperation = 'source-in'; ig.fillStyle = C.ink; ig.fillRect(0, 0, ink.width, ink.height);
    const og = out.getContext('2d')!; for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) og.drawImage(ink, ox, oy);
    og.drawImage(pic.c, pic.x0, pic.y0, pic.w, pic.h, 1, 1, pic.w, pic.h);
    const art = { img: out, feet: pic.feet.map(([fx, fy, fw]): [number, number, number] => [fx - pic.x0 + 1, fy - pic.y0 + 1, fw]) };
    this.modeArts.set(coat ? k + coat.join() : k, art);
    return art;
  }
  // Each mode card's motif, painted in its sky above the horizon gy.
  modeScene(k: string, x: number, y: number, w: number, gy: number, t: number) {
    const ctx = this.ctx, cx = x + w / 2, f = (c: string, rx: number, ry: number, rw: number, rh: number) => { ctx.fillStyle = c; ctx.fillRect(Math.round(rx), Math.round(ry), rw, rh); };
    const disc = (c: string, dx: number, dy: number, r: number) => { ctx.fillStyle = c; for (let j = -r; j <= r; j++) { const hw = Math.round(Math.sqrt(r * r - j * j)); ctx.fillRect(Math.round(dx - hw), Math.round(dy + j), hw * 2, 1); } };
    if (k === 'standard' || k === 'west') { // a big low sun and its rays, like the title
      ctx.fillStyle = 'rgba(240,192,48,0.16)';
      for (let a = 0; a < 12; a++) { const r0 = a / 12 * Math.PI - Math.PI, r1 = r0 + Math.PI / 24; ctx.beginPath(); ctx.moveTo(cx, gy); ctx.lineTo(cx + dm.cos(r0) * 80, gy + dm.sin(r0) * 80); ctx.lineTo(cx + dm.cos(r1) * 80, gy + dm.sin(r1) * 80); ctx.fill(); }
      disc('#f0b040', cx, gy, 14); disc('#f8d070', cx, gy, 10);
    } else if (k === 'sandbox' || k === 'autopilot') { // a sunny day: sun and drifting clouds
      disc('#fff0a0', x + w - 16, y + 10, 6); f('#fff8d0', x + w - 18, y + 8, 3, 2);
      for (const [o, cy2, cwid] of [[0, 9, 18], [44, 17, 14], [78, 6, 12]]) { const qx = x + ((o + t * 4) % (w + 30)) - 20; f('#f4f4f0', qx, y + cy2, cwid, 3); f('#f4f4f0', qx + 3, y + cy2 - 2, cwid - 8, 2); f('#c8d8e8', qx, y + cy2 + 3, cwid, 1); }
    } else if (k === 'blitz') { // speed: streaks racing across a hot sky
      for (let j = 0; j < 7; j++) { const ly = y + 4 + ((j * 37) % (gy - y - 8)), len = 10 + ((j * 13) % 14), lx = x + w - ((t * 90 + j * 41) % (w + len)); f(j & 1 ? '#fff4c0' : '#ffd060', lx, ly, len, 1); }
    } else if (k === 'nightmare') { // night: a pale moon, stars, and a red glow where the enemy is
      for (let j = 0; j < 14; j++) { const s = (j * 2654435761) >>> 0, tw = dm.sin(t * 2 + j) > 0.6; f(tw ? '#ffffff' : '#9a98c0', x + (s % w), y + ((s >> 8) % (gy - y - 14)), 1, 1); }
      disc('#e8e4d0', x + 16, y + 11, 6); disc(MODE_LOOK.nightmare.sky[0], x + 19, y + 9, 5); // (a crescent)
      ctx.fillStyle = 'rgba(200,40,30,0.35)'; ctx.fillRect(x, gy - 6, w, 6); ctx.fillStyle = 'rgba(200,40,30,0.2)'; ctx.fillRect(x, gy - 12, w, 6);
    }
  }
  menuHit() {
    const M = this.mouse;
    return this.menuRects.find((r) => M.hx > r.x && M.hx < r.x + r.w && M.hy > r.y && M.hy < r.y + r.h)?.id ?? null;
  }

  drawPause() {
    if (this.phone) { this.phonePause(); return; }
    const ctx = this.ctx, FW = this.FW - SB; // (centred over the battlefield, clear of the side panel)
    ctx.fillStyle = 'rgba(8,8,10,0.55)'; ctx.fillRect(0, 0, this.FW, this.FH);
    const t = 'PAUSED', s = 3, w = textWidth(t, s), y = Math.max(8, Math.round(this.FH * 0.5) - 150);
    text(ctx, t, Math.round((FW - w) / 2), y, C.gold, s, C.ink);
    const menuEnd = this.drawMenu(Math.round(FW / 2), y + 28);
    // the controls, on a card under the menu: the mouse is all you need; a few keys are quicker, if you like
    const groups: [string, [string, string][]][] = TOUCH ? [
      ['A FINGER IS ALL YOU NEED', [['TAP', 'PICK A UNIT OR A BUILDING'], ['TAP TWICE', 'EVERY ONE OF THAT TYPE IN VIEW'], ['THEN TAP THE MAP', 'MOVE, ATTACK, CAPTURE, BUILD, REPAIR'],
        ['DRAG / FLICK', 'SLIDE THE MAP'], ['PINCH', 'ZOOM IN AND OUT'], ['TWO-FINGER TAP', 'BACK: PUT AWAY, CLOSE OR LET GO'], ['HOLD, THEN DRAG', 'BOX A GROUP OF UNITS IN'], ['HOLD THE MAP', 'A PICKED BUILDING SENDS ITS UNITS THERE'],
        ['PLACING A BUILDING', 'SLIDE IT INTO PLACE, THEN TAP BUILD'], ['HOLD A BUILD BUTTON', 'TAKE ONE OFF THE QUEUE'], ['DIVISION CARD', 'PICK IT (TAP AGAIN: GO THERE)']]],
    ] : [
      ['THE MOUSE IS ALL YOU NEED', [['CLICK / DRAG', 'SELECT UNITS OR A BUILDING'], ['DOUBLE-CLICK', 'EVERY ONE OF THAT TYPE IN VIEW'], ['RIGHT-CLICK', 'MOVE, ATTACK, BUILD, REPAIR'],
        ['DRAG A BUILDING', 'PLACE A ROW OR A BLOCK OF THEM'], ['DIVISION CARD', 'PICK IT (CLICK AGAIN: GO THERE)'], ['COMPANY CHIP', 'PICK JUST THAT COMPANY']]],
      ['SHORTCUTS, IF YOU LIKE', [['1 - 5', 'PICK A DIVISION'], ['A', 'ATTACK-MOVE'], ['S', 'STOP'], ['R', 'RETREAT HOME TO HEAL'], ['G', 'GUARD A SPOT OR BUILDING, OR DRAG A PATROL'],
        ['C', 'SCOUT ON ITS OWN'], ['F', 'THE WHOLE ARMY'], ['SPACE / H', 'LATEST ALERT / HOME'], ['ARROWS', 'SCROLL THE MAP'], ['- / +', 'ZOOM OUT / IN']]],
    ];
    const all = groups.flatMap(([, r]) => r), kw = Math.max(...all.map(([k]) => textWidth(k))) + 14, vw = Math.max(...all.map(([, v]) => textWidth(v)), ...groups.map(([h]) => textWidth(h) - kw));
    const pw = kw + vw + 20, ph = groups.reduce((h, [, r]) => h + 16 + r.length * 10, 0) + 8, px = Math.max(4, Math.round((FW - pw) / 2)), py = menuEnd + 8; // under the menu and its note, however long they are
    panel(ctx, px, py, pw, ph); rivets(ctx, px, py, pw, ph);
    let ry = py + 8;
    for (const [head, rows] of groups) {
      text(ctx, head, px + 10, ry, C.muted); ry += 13;
      for (const [k, v] of rows) { text(ctx, k, px + 10, ry, C.gold); text(ctx, v, px + 10 + kw, ry, C.cream); ry += 10; }
      ry += 3;
    }
  }

  // A phone's pause: RESUME big and red, then save and restart, sound and brightness as tiles, and quit; beside them what
  // a finger does, in short (the big screen's list of keys has no place on a phone).
  phonePause() {
    const ctx = this.ctx, W = this.FW, H = this.FH, items = this.menuItems, gap = 4, bh = 34, by = (id: string) => items.find((m) => m.id === id)!;
    ctx.fillStyle = 'rgba(8,8,10,0.62)'; ctx.fillRect(0, 0, W, H);
    this.menuRects = [];
    const guide: [string, string][] = [['TAP', 'PICK A UNIT OR BUILDING'], ['TAP TWICE', 'ALL OF THAT KIND IN VIEW'], ['TAP THE MAP', 'MOVE, ATTACK, CAPTURE'], ['DRAG', 'SLIDE THE MAP'], ['PINCH', 'ZOOM IN AND OUT'], ['TWO FINGERS', 'BACK: CLOSE OR LET GO'], ['TAP ITS CARD', 'LET GO'], ['HOLD, DRAG', 'BOX UNITS IN'], ['HOLD THE MAP', 'RALLY POINT'], ['BIG BUTTON', 'THE LIKELIEST NEXT STEP'], ['ROUND ONES', 'THE REST (HINTS: NAMED)']];
    const kw = Math.max(...guide.map(([k]) => textWidth(k))) + 8, gw = kw + Math.max(...guide.map(([, v]) => textWidth(v))) + 16, gh = 24 + guide.length * 11;
    const side = W - 24 - gw >= 170, mw = Math.min(240, side ? W - 24 - gw : W - 16), tw = side ? mw + 8 + gw : mw, x0 = Math.round((W - tw) / 2);
    const mh = 28 + bh + gap + bh + gap + 40 + gap + bh, y = Math.max(4, Math.round((H - mh) / 2)), half = Math.floor((mw - gap) / 2);
    text(ctx, 'PAUSED', x0 + Math.round((mw - textWidth('PAUSED', 3)) / 2), y, C.gold, 3, C.ink);
    let yy = y + 28;
    this.bigButton(by('resume'), x0, yy, mw, bh, true); yy += bh + gap;
    this.bigButton(by('save'), x0, yy, half, bh, false); this.bigButton(by('restart'), x0 + mw - half, yy, half, bh, false); yy += bh + gap;
    for (const [id, head, i] of [['sound', 'SOUND', 0], ['brightness', 'BRIGHTNESS', 1]] as const) {
      const m = by(id), x = x0 + i * (mw - half); this.menuRects.push({ id: id + '<', x, y: yy, w: Math.round(half * 0.35), h: 40 }, { id, x: x + Math.round(half * 0.35), y: yy, w: half - Math.round(half * 0.35), h: 40 });
      this.tile(head, m.label.slice(m.label.indexOf(': ') + 2), x, yy, half, 40, false);
    }
    yy += 40 + gap;
    this.bigButton(by('quit'), x0, yy, mw, bh, false);
    if (side) { // what a finger does
      const gx = x0 + mw + 8, gy = y + Math.round((mh - gh) / 2);
      panel(ctx, gx, gy, gw, gh); rivets(ctx, gx, gy, gw, gh);
      text(ctx, 'A FINGER IS ALL YOU NEED', gx + 8, gy + 7, C.muted);
      guide.forEach(([k, v], i) => { text(ctx, k, gx + 8, gy + 20 + i * 11, C.gold); text(ctx, v, gx + 8 + kw, gy + 20 + i * 11, C.cream); });
    }
  }

  // Victory or defeat: the battle's report. Its numbers and its chart (both armies' worth and land, minute by minute),
  // then what it did for your service record: the medals it earned, the experience filling in, a promotion, and
  // anything newly unlocked.
  drawEnd() {
    const ctx = this.ctx, won = this.state === 'won', S = this.service, rep = S.report;
    ctx.fillStyle = won ? 'rgba(8,10,8,0.55)' : 'rgba(14,6,6,0.65)'; ctx.fillRect(0, 0, this.FW, this.FH);
    const st = this.stats, real = st.time / (this.R.pace ?? 1), kills = Object.values(st.slain).reduce((a, b) => a + b, 0); // (real minutes: BLITZ runs three to the minute)
    const rows: [string, string][] = [['BATTLE TIME', clockOf(real)], ['UNITS TRAINED', num(st.built[0])], ['UNITS LOST', num(st.lost[0])], ['ENEMIES DESTROYED', num(kills)], ['BUILDINGS RAZED', num(st.razed[0])], ['SITES CAPTURED', num(st.caps)],
      ...(this.R.endless ? [] : [['MONEY EARNED', '$' + num(st.earned)]] as [string, string][]), ['BIGGEST ARMY', num(st.peakArmy)],
      ...this.ais.filter((a) => this.hostile(0, a.me)).map((a) => [`${['', 'RED', '', 'GREEN', 'GOLD'][a.me]} STRATEGY`, a.planName.toUpperCase()] as [string, string]),
      ...(CHALLENGE[this.challenge] ? [[CHALLENGE[this.challenge].rival ? 'RIVAL' : 'CHALLENGE', this.challengeResult()]] as [string, string][] : []),
      ...(this.R.survive ? [['YOUR BEST', clockOf(this.bestSurvival())]] as [string, string][] : []), ...(this.rules !== 'standard' ? [['MODE', this.R.name]] as [string, string][] : []), ['MAP', this.terrain.kind.name], ['MAP NAME', this.seedName]]; // (the map and its name: to play a good one again, or share it)
    const phone = this.phone, FW = this.FW - SB, W = Math.min(FW - 12, 580), x0 = Math.round((FW - W) / 2), wide = !phone && W >= 440, half = Math.ceil(rows.length / 2), ph = phone ? half * 11 + 10 : Math.max(rows.length * 11 + 10, 104), top = phone ? 38 : 50, tall = top + ph + 6 + 62 + 8 + (phone ? 34 : this.menuItems.length * 16 + 16); // (centred over the battlefield, clear of the side panel) (a phone: the numbers in two columns, no chart, big buttons)
    const y = Math.max(phone ? 4 : 6, Math.round((this.FH - tall) / 2) - (phone ? 0 : 6)), title = won ? 'VICTORY' : 'DEFEAT', s = phone ? 3 : 4, x = Math.round((FW - textWidth(title, s)) / 2);
    if (won) this.sunburst(Math.round(FW / 2), y + 14, Math.round(Math.min(FW, this.FH) * 0.24));
    text(ctx, title, x + 3, y + 3, C.ink, s); text(ctx, title, x, y, won ? C.gold : C.bad, s);
    const quip = this.endWhy || (won ? 'THE MINISTRY THANKS YOU FOR YOUR PATIENCE.' : 'YOUR BASE HAS BEEN REZONED.');
    text(ctx, quip, Math.round((FW - textWidth(quip)) / 2), y + top - 14, C.cream, 1, C.ink);
    // the numbers, and beside them the chart
    const pw = wide ? 232 : W, px = x0, py = y + top;
    panel(ctx, px, py, pw, ph); rivets(ctx, px, py, pw, ph);
    const cw = phone ? Math.floor(pw / 2) : pw; // (a phone: two columns of them)
    rows.forEach(([k, v], i) => { const c = phone && i >= half ? 1 : 0, r = i - c * half, rx = px + c * cw; text(ctx, k, rx + 10, py + 7 + r * 11, C.muted); text(ctx, v, rx + cw - 10 - textWidth(v), py + 7 + r * 11, C.gold); });
    if (phone) { ctx.fillStyle = C.metalD; ctx.fillRect(px + cw, py + 5, 1, ph - 10); }
    if (wide) { const cx = px + pw + 6, cw = W - pw - 6; panel(ctx, cx, py, cw, ph); chart(ctx, st.chart, cx + 4, py + 4, cw - 8, ph - 18); text(ctx, 'YOU', cx + 8, py + ph - 11, '#7aa6e8', 1, C.ink); text(ctx, 'STRONGEST ENEMY', cx + 32, py + ph - 11, C.bad, 1, C.ink); }
    // your service record: experience filling in, medals, a promotion, what's new
    const sy = py + ph + 6, H = this.host();
    panel(ctx, x0, sy, W, 62); rivets(ctx, x0, sy, W, 62);
    if (rep) {
      const f = Math.min(1, Math.max(0, (this.time - rep.at - 0.6) / 1.6)), cwid = Math.round(W * 0.56), now = rankOf(S.career.xp - rep.battle.xp * (1 - f));
      commander(H, S.career, x0 + 6, sy + 5, cwid - 20, rep.battle.xp, f); // (a gap before the medals column)
      const opened = [...CHALLENGES, ...RIVALS].filter((ch) => rep.battle.medals.includes(ch.unlock) || (ch.unlock === this.challenge && rep.battle.chal?.first)); // (a new challenge, or the next rival)
      const gift = [...rep.battle.medals.flatMap((id) => rewardsOf(id)), ...RANKS.map((_, i) => i).filter((i) => i > rep.rankWas && i <= now).flatMap((i) => rewardsOf(undefined, i)), ...opened.map((ch) => ({ name: (ch.rival ? 'RIVAL ' : 'CHALLENGE ') + ch.name }))];
      const line = now > rep.rankWas ? `PROMOTED TO ${RANKS[now]}!${gift.length ? '  NEW: ' + gift.map((g) => g.name).join(', ') : ''}` : gift.length ? `UNLOCKED: ${gift.map((g) => g.name).join(', ')} (SERVICE RECORD, ARMOURY)` : rep.battle.xp ? `+${num(rep.battle.xp * f)} XP` : 'SANDBOX: NO EXPERIENCE OR MEDALS';
      text(ctx, line, x0 + 8, sy + 49, now > rep.rankWas || gift.length ? (Math.floor(this.time * 3) % 2 ? C.gold : C.cream) : C.gold, 1, C.ink);
      const mx = x0 + cwid + 4, mw = W - cwid - 10;
      text(ctx, rep.battle.medals.length ? `MEDALS EARNED: ${rep.battle.medals.length}` : 'NO NEW MEDALS', mx, sy + 6, C.muted, 1, C.ink);
      rep.battle.medals.forEach((id, i) => { const m = MEDAL[id], at = mx + i * 20; if (!m || at + 18 > mx + mw) return; if (this.time - rep.at > 0.4 + i * 0.25) { medalIcon(ctx, m, at, sy + 17, true, this.time); if (this.mouse.hx >= at && this.mouse.hx < at + 18 && this.mouse.hy >= sy + 17 && this.mouse.hy < sy + 43) this.endNote(m.name, m.how, at + 9, sy + 17); } });
      if (!rep.battle.medals.length) { // the medal you're closest to, and how close
        const k = { st: this.blank, info: this.battleInfo(), c: S.career, end: null, real: 0 }, near = MEDALS.filter((m) => !S.career.medals[m.id]).map((m) => ({ m, p: m.test(k) })).filter((q) => q.p[1] > 1 && q.p[0] < q.p[1]).sort((a, b) => b.p[0] / b.p[1] - a.p[0] / a.p[1])[0];
        if (near) { text(ctx, 'CLOSEST TO EARNING:', mx, sy + 20, C.muted, 1, C.ink); text(ctx, near.m.name, mx, sy + 30, C.cream, 1, C.ink); text(ctx, `${num(near.p[0])} / ${num(near.p[1])}`, mx, sy + 40, C.gold, 1, C.ink); }
      }
    }
    if (!phone) { this.drawMenu(Math.round(FW / 2), sy + 70); return; }
    this.menuRects = []; // (a phone: the ways on as big buttons, PLAY AGAIN red)
    const items = this.menuItems, n = items.length, gap = 4, bw = Math.floor((W - (n - 1) * gap) / n), yy = sy + 62 + 6;
    items.forEach((m, i) => this.bigButton(m, x0 + i * (bw + gap), yy, i === n - 1 ? W - (n - 1) * (bw + gap) : bw, 34, i === 0));
  }
  endNote(title: string, body: string, x: number, y: number) { const ctx = this.ctx, w = Math.max(textWidth(title), textWidth(body)) + 12; const nx = Math.round(Math.max(4, Math.min(this.FW - w - 4, x - w / 2))); panel(ctx, nx, y - 30, w, 26); text(ctx, title, nx + 6, y - 26, C.gold, 1, C.ink); text(ctx, body, nx + 6, y - 16, C.cream, 1, C.ink); }

  // ------------------------------------------------------------------ the service record (career.ts, records.ts)
  // Your paint and console colour, as the record says (the paint before anything is baked: changing it reloads)
  wear() {
    const c = this.service.career, p = PAINTS.find((q) => q.id === c.paint && unlocked(q, c)), t = TRIMS.find((q) => q.id === c.trim && unlocked(q, c)) ?? TRIMS[0];
    if (p && p.id !== 'field') TEAMS[0] = p.team; // (FIELD BLUE is the army's own: left exactly as it is)
    [C.red, C.redD, C.redL] = t.c;
  }
  // What the service record's screen needs from the game
  private blank = newStats();
  host(): Host {
    return { ctx: this.ctx, FW: this.FW, FH: this.FH, time: this.time, mouse: this.mouse, blank: this.blank,
      rect: (id, x, y, w, h) => this.menuRects.push({ id, x, y, w, h }), icon: (k, x, y, w, h) => { if (!DEF[k]) return; const p = this.iconParts(DEF[k])[0], bx = p && trimBox(p), z = bx && bx.w * 2 <= w && bx.h * 2 <= h ? 2 : 1, g = this.ctx; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.imageSmoothingEnabled = false; g.translate(x, y); g.scale(z, z); this.drawIcon(DEF[k], 0, 0, w / z, h / z); g.restore(); }, // (twice the size where it fits; kept inside its box either way)
      unitName: (k) => this.catalog(0)[k]?.name ?? DEF[k]?.name ?? k, modeName: (k) => MODES[k]?.name ?? k.toUpperCase(),
      paintArt: (id, big) => { const p = PAINTS.find((q) => q.id === id); return p ? this.modeArt(big ? 'armoury' : 'armourySmall', p.team).img : null; } };
  }
  challengeResult() { // how this challenge battle went, in words
    const ch = CHALLENGE[this.challenge], won = this.state === 'won', g = graded(ch, won, this.stats.time), best = this.service.report?.battle.chal?.better;
    if (ch.rival) return won ? 'BEATEN!' : 'NOT THIS TIME';
    return g.grade ? `${['', 'BRONZE', 'SILVER', 'GOLD'][g.grade]} ${clockOf(g.score)}${best ? ' (BEST)' : ''}` : 'NO MEDAL';
  }
  battleInfo() { return { rules: this.rules, level: this.level, side: this.factions[0] ?? 'army', players: this.players, lesson: this.learned(), challenge: this.challenge, mode: this.players === 4 ? this.mode : 'ffa' }; }
  // Each frame on the page: once a second in a battle, any medal just earned (kept at once, with a toast); as it ends,
  // the battle into the record. (Never in the rules: they never draw.)
  serviceTick() {
    const S = this.service;
    if (this.state === 'play' && this.time >= S.checkAt && this.rules !== 'sandbox') {
      S.checkAt = this.time + 1;
      const info = this.battleInfo(), real = this.stats.time / (this.R.pace ?? 1), c = withBattle(S.career, this.stats, info, null, real), ids = earnedNow(S.career, { st: this.stats, info, c, end: null, real });
      if (ids.length) { award(S.career, ids); S.during.push(...ids); for (const id of ids) S.toasts.push({ id, t: this.time }); audio.medal(); }
      const os = ordersNow(S.career, this.stats, info, null, real); // this week's orders, the moment they're done
      if (os.length) { orderDone(S.career, os); S.orders.push(...os); for (const id of os) S.toasts.push({ id, t: this.time, order: true }); audio.medal(); }
    }
    if (S.toasts.length) S.toasts = S.toasts.filter((q) => this.time - q.t < 6);
    if ((this.state === 'won' || this.state === 'lost') && !S.report) {
      const r = recordBattle(S.career, this.stats, this.battleInfo(), this.state, this.stats.time / (this.R.pace ?? 1), S.during);
      S.career = r.c; S.report = { battle: r.battle, rankWas: r.rankWas, at: this.time };
      forgetSave('auto'); // (a finished battle is no battle to carry on: CONTINUE offered it, and winning it again counted twice)
      const info = this.battleInfo(), real = this.stats.time / (this.R.pace ?? 1), os = ordersNow(r.c, this.stats, info, this.state, real); // orders a win completes, and any medal they complete (FULL WEEK, DUTY CALLS)
      if (os.length) { orderDone(r.c, os); const more = earnedNow(r.c, { st: this.stats, info, c: r.c, end: this.state, real }); if (more.length) { award(r.c, more); r.battle.medals.push(...more); r.battle.xp += more.reduce((a, id) => a + MEDAL_XP[MEDAL[id].grade], 0); } }
      const done = [...S.orders, ...os]; if (done.length) { r.battle.orders = done; r.battle.xp += done.reduce((a, id) => a + (ORDERS.find((o) => o.id === id)?.xp ?? 0), 0); saveCareer(r.c); }
      S.report.rankWas = rankOf(r.c.xp - r.battle.xp); // (from before everything this battle earned, orders included)
      this.menuHot = 0; // (the end screen's menu: its first item lit, whatever was lit on the way in)
      if (r.battle.medals.length > S.during.length) setTimeout(() => audio.medal(), 900);
    }
  }
  serviceMenu(id: string) {
    const S = this.service, c = S.career;
    if (id === 'records') { S.view = { tab: 'overview', sel: 0 }; this.menuHot = 0; return; }
    if (!S.view) return;
    if (id === 'rec:back') { S.view = null; this.menuHot = 0; return; }
    if (id.startsWith('rec:tab:')) { S.view.tab = id.slice(8) as View['tab']; if (S.view.tab === 'medals') { c.seen = Object.keys(c.medals).length; saveCareer(c); } return; }
    if (id.startsWith('rec:battle:')) { S.view.sel = Number(id.slice(11)) || 0; return; }
    if (id.startsWith('rec:form:')) { S.view = { tab: 'battles', sel: Number(id.slice(9)) || 0 }; return; }
    if (id.startsWith('rec:trim:')) { const t = TRIMS.find((q) => q.id === id.slice(9)); if (t && unlocked(t, c)) { c.trim = t.id; saveCareer(c); this.wear(); } return; }
    if (id === 'rec:backup' && typeof document !== 'undefined') { // (the page's: the rules' copy has no browser to save from)
      const view = S.view;
      void makeBackup().then((b) => {
        const name = `ground-rules-backup-${new Date(b.at).toLocaleDateString('en-CA')}.json`, a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        view.keep = { step: 'said', text: `BACKUP SAVED TO YOUR DOWNLOADS: ${name.toUpperCase()}`, t: this.time };
      }, () => { view.keep = { step: 'said', text: 'THE BACKUP COULD NOT BE MADE. TRY AGAIN.', t: this.time }; });
      return;
    }
    if (id === 'rec:restore' && typeof document !== 'undefined') { // pick the file (in the click itself, as browsers ask), then ask before replacing anything
      const view = S.view, pick = document.createElement('input'); pick.type = 'file'; pick.accept = '.json,application/json';
      pick.onchange = () => void pick.files?.[0]?.text().then((t) => {
        const b = readBackup(t);
        view.keep = b ? { step: 'ask', from: readCareer(b.keys['conquer-career']), at: b.at, data: b } : { step: 'said', text: "THAT FILE ISN'T A GROUND RULES BACKUP.", t: this.time };
      });
      pick.click(); return;
    }
    if (id === 'rec:cancel') { S.view.keep = undefined; return; }
    const keep = S.view.keep;
    if (id === 'rec:replace' && keep?.step === 'ask' && typeof document !== 'undefined') { // then the page starts afresh on it, back here
      const view = S.view;
      void restoreBackup(keep.data).then(() => { try { sessionStorage.setItem('conquer-records', 'restored'); } catch {} location.reload(); },
        () => { view.keep = { step: 'said', text: 'THE BACKUP COULD NOT BE RESTORED. TRY AGAIN.', t: this.time }; });
      return;
    }
    if (id.startsWith('rec:paint:')) { // the army's pictures are baked in their paint as the page loads: a new paint loads it again, back here
      const p = PAINTS.find((q) => q.id === id.slice(10));
      if (p && unlocked(p, c) && c.paint !== p.id) { c.paint = p.id; saveCareer(c); try { sessionStorage.setItem('conquer-records', 'armoury'); } catch {} location.reload(); }
    }
  }
  // On the title: your rank and medals, top left; a click opens the service record
  serviceChip() {
    const ctx = this.ctx, c = this.service.career, r = rankOf(c.xp), n = Object.keys(c.medals).length, fresh = n - c.seen, M = this.mouse;
    const od = c.orders.week === weekNo() ? c.orders.done.length : 0, room = (this.FW - textWidth('GROUND RULES', this.phone ? 3 : 4)) / 2 - 56, sub = [`${n}/${MEDALS.length} MEDALS`, fresh > 0 ? `${fresh} NEW` : '', `ORDERS ${od}/3`].filter(Boolean).reduce((a, w) => (textWidth(a + '  ' + w) <= room ? a + '  ' + w : a)), x = 6, y = 6, h = this.phone ? 33 : 30, w = 42 + Math.max(textWidth(RANKS[r]), textWidth(sub)), hot = M.hx >= x && M.hx < x + w && M.hy >= y && M.hy < y + h; // (sub: as much as fits beside the logo)
    this.menuRects.push({ id: 'records', x, y, w, h });
    panel(ctx, x, y, w, h); inset(ctx, x + 3, y + 3, 28, 24, '#1a1c22'); insignia(ctx, r, x + 6, y + 6);
    text(ctx, RANKS[r], x + 36, y + 6, hot ? C.gold : C.cream, 1, C.ink);
    text(ctx, sub, x + 36, y + 17, fresh > 0 && Math.floor(this.time * 2) % 2 ? C.gold : C.muted, 1, C.ink);
    if (hot) { ctx.fillStyle = C.gold; ctx.fillRect(x + 3, y + h - 2, w - 6, 1); }
  }

  // ------------------------------------------------------------------ the side panel
  // Drawn on its own layer at a fixed pixel size (see withHud), so it never changes size when
  // you zoom the battlefield. Credits and power, the radar, what's selected, the build grid, orders.
  drawSidebar() {
    if (this.phone) { this.drawPhone(); return; }
    const ctx = this.ctx, W = this.FW, H = this.FH, x0 = W - SB, M = this.mouse;
    panel(ctx, x0, 0, SB, H);
    ctx.fillStyle = C.redD; ctx.fillRect(x0, 0, 3, H); ctx.fillStyle = C.red; ctx.fillRect(x0, 0, 2, H);
    for (let y = 8; y < H; y += 24) { ctx.fillStyle = C.gold; ctx.fillRect(x0, y, 2, 2); }
    this.buttons = []; this.hudTips = []; this.arrows = [];
    // header: name and a pause button
    ctx.fillStyle = C.red; ctx.fillRect(x0 + 7, 4, 6, 6); ctx.fillStyle = C.gold; ctx.fillRect(x0 + 9, 6, 2, 2);
    if (CHALLENGE[this.challenge]) { // a challenge: its name, or how it's going against its goal
      const ch = CHALLENGE[this.challenge], st = this.stats;
      text(ctx, ch.goal === 'hold' ? `UPLINK HELD ${clockOf(st.uplinkT)} OF ${clockOf(ch.need!)}` : ch.goal === 'survive' ? `LASTED ${clockOf(st.time)} OF ${clockOf(ch.need!)}` : ch.limit ? `${ch.name} ${clockOf(Math.max(0, ch.limit - st.time))}` : ch.name, x0 + 16, 4, C.gold, 1, C.ink);
    } else if (this.rules === 'standard') text(ctx, 'GROUND RULES', x0 + 16, 4, C.gold, 1, C.ink);
    else { // a mode game says so all game; BLITZ shows its clock and NIGHTMARE how long you've lasted
      const clk = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`, left = this.clockLeft(), [mine, theirs] = this.sharesSaid();
      const head = left !== null ? `${this.R.name}  ${clk(Math.max(0, left))}` : this.R.survive ? `${this.R.name}  ${clk(this.stats.time)}` : `${this.R.name} MODE`;
      text(ctx, head, x0 + 16, 4, left !== null && left < 60 && Math.floor(this.time * 2) % 2 ? C.gold : C.bad, 1, C.ink);
      this.hudTips.push({ x: x0 + 6, y: 2, w: SB - 30, h: 11, title: `${this.R.name} MODE`, body: left !== null ? `TIME LEFT, THEN MOST GROUND WINS. YOU HOLD ${mine}% OF THE MAP, THE ENEMY ${theirs}%.` : this.R.survive ? `HOW LONG YOU HAVE LASTED. YOUR BEST: ${clk(this.bestSurvival())}.` : this.R.note });
    }
    if (!this.R.clock && !this.R.survive) { // how long the battle has run, every game (BLITZ and NIGHTMARE show theirs in the name)
      const sec = Math.floor(this.stats.time), clk = sec >= 3600 ? `${Math.floor(sec / 3600)}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, cx = x0 + SB - 24 - textWidth(clk);
      text(ctx, clk, cx, 4, C.cream, 1, C.ink);
      this.hudTips.push({ x: cx - 2, y: 2, w: textWidth(clk) + 4, h: 11, title: 'BATTLE TIME', body: 'HOW LONG THIS BATTLE HAS BEEN GOING (PAUSES DON\'T COUNT).' });
    }
    this.buttons.push({ id: 'pause', x: x0 + SB - 20, y: 2, w: 16, h: 11, label: 'II' });
    // credits and power
    const cr = this.R.endless ? '$ ENDLESS' : '$ ' + Math.floor(this.prod.credits).toLocaleString('en-US');
    inset(ctx, x0 + 6, 16, SB - 12, 12, C.screen);
    const raid = this.raided.get(0) ?? 0, land = Math.round(Math.max(0, (this.territory.area.get(0) ?? 0) - raid) * this.landRate()), rate = Math.round(this.hudx.rate);
    if (this.R.endless) text(ctx, cr, Math.round(x0 + SB / 2 - textWidth(cr) / 2), 19, C.gold);
    else { // your money on the left, what's coming in on the right (or that enemy soldiers are standing on your land)
      text(ctx, cr, x0 + 10, 19, C.gold);
      const inc = raid > 20 ? 'RAIDED' : rate > 0 ? `+$${rate}/S` : '';
      text(ctx, inc, x0 + SB - 10 - textWidth(inc), 19, raid > 20 ? (Math.floor(this.time * 2) % 2 ? C.bad : C.redD) : C.ok);
    }
    const low = this.power.used > this.power.made;
    { // money and power
    this.hudTips.push({ x: x0 + 6, y: 16, w: SB - 12, h: 12, title: 'MONEY', body: `EARNING ABOUT $${rate} A SECOND, $${land} OF IT FROM YOUR LAND. ` + (this.nations(0) ? 'YOUR LAND AND CAPTURED SITES EARN IT.' : 'SCRAP, YOUR LAND AND CAPTURED SITES EARN IT.') + ' THE GROUND INSIDE YOUR BORDER (THE BLUE LINE) PAYS EVERY SECOND: BUILD OUTWARD TO STRETCH IT.' + (raid > 20 ? ' RAIDED: ENEMY SOLDIERS ARE ON YOUR LAND, AND THE GROUND THEY STAND ON PAYS NOTHING.' : '') },
      { x: x0 + 6, y: 30, w: SB - 12, h: 11, title: 'POWER', body: `USING ${Math.round(this.power.used)} OF ${Math.round(this.power.made)}. THE BAR IS THE POWER YOU HAVE TO SPARE (THE NUMBER SAYS HOW MUCH): FULL IS PLENTY, AND IT EMPTIES AS YOU BUILD. NEARLY EMPTY: BUILD A GENERATOR. RED: OUT OF POWER, EVERYTHING SLOWS.` });
    if (this.nations(0)) { // (WILD WEST: the Nations make and use no power: say so where the bar would be)
      this.hudTips[this.hudTips.length - 1] = { x: x0 + 6, y: 30, w: SB - 12, h: 11, title: 'NO POWER NEEDED', body: 'THE PLAINS NATIONS NEED NO POWER: THEIR CAMPS JUST WORK, NEVER SLOWED BY A SHORTAGE. OPEN LAND PAYS THEM A QUARTER MORE THAN IT PAYS THE SETTLERS.' };
      const say = 'THE PLAINS FEED US'; text(ctx, say, Math.round(x0 + SB / 2 - textWidth(say) / 2), 32, C.ok);
    } else {
    text(ctx, 'POWER', x0 + 6, 32, low ? C.bad : C.goldD);
    { // one bar, read like a battery: the power you have to spare. Full is plenty; it empties as you build; out of power,
      // it flashes red right across. The number after it says how much: +100 to spare, or red -40 short. (It used to
      // fill with what was in use, and a nearly empty bar read as running low.)
      const spare = Math.round(this.power.made - this.power.used), say = spare >= 0 ? `+${spare}` : String(spare), nw = textWidth(say), bw = SB - 46 - nw - 4;
      inset(ctx, x0 + 40, 31, bw, 9, C.ink);
      const left = this.power.made > 0 ? Math.max(0, spare) / this.power.made : 0;
      ctx.fillStyle = low ? (Math.floor(this.time * 3) % 2 ? '#ff8060' : C.bad) : C.ok;
      ctx.fillRect(x0 + 41, 32, Math.round((low ? 1 : left) * (bw - 2)), 7);
      text(ctx, say, x0 + SB - 6 - nw, 32, low ? C.bad : C.cream);
    }
    }
    }
    // how your money gets spent, with the money: by hand, repeat, or smart (AUTOPILOT's general spends it anyway)
    const spendRow = !this.R.auto;
    if (spendRow) {
      text(ctx, 'SPEND', x0 + 6, 46, C.goldD);
      const bx = x0 + 40, bw = Math.floor((SB - 46 - 2) / 2);
      (['hand', 'smart'] as const).forEach((sp, i) => { const x = bx + i * (bw + 2); this.buttons.push({ id: 'spend:' + sp, x, y: 43, w: bw, h: 12, label: SPEND[sp].label, on: this.spend === sp }); this.hudTips.push({ x, y: 43, w: bw, h: 12, title: SPEND[sp].title, body: SPEND[sp].tip }); });
    }
    // radar
    const mm = MINI.s, mx = x0 + Math.round((SB - mm - 2) / 2), my = spendRow ? 58 : 45;
    this.mm = { x: mx + 1, y: my + 1, s: mm };
    inset(ctx, mx, my, mm + 2, mm + 2, C.ink);
    this.drawRadar(mx, my, mm, low);
    // what's selected
    const iy = my + mm + 8, ih = 46;
    inset(ctx, x0 + 6, iy, SB - 12, ih, C.screen);
    ctx.save(); ctx.beginPath(); ctx.rect(x0 + 7, iy + 1, SB - 14, ih - 2); ctx.clip();
    this.drawInfo(x0 + 10, iy + 4, SB - 20);
    ctx.restore();
    glass(ctx, x0 + 6, iy, SB - 12, ih);
    // build grid: a selected factory shows what it makes; otherwise the tabs decide
    const { factory, tab, defs, all: BUILDS } = this.buildMenu();
    const gen = this.general, ty = iy + ih + 5; // (AUTOPILOT: the commander's panel takes the build grid's place: the general builds, you command)
    if (gen) this.drawGeneral(x0 + 6, ty, SB - 12, H - 46 - 4 - this.divisions.filter((d) => d && d.units.length).length * 16 - 20);
    this.tabs = gen ? [] : [{ id: 'structure', x: x0 + 6, y: ty, w: (SB - 14) / 2, h: 11 }, { id: 'unit', x: x0 + 8 + (SB - 14) / 2, y: ty, w: (SB - 14) / 2, h: 11 }];
    for (const tb of this.tabs) {
      const on = tab === tb.id;
      ctx.fillStyle = C.metalD; ctx.fillRect(tb.x, tb.y, tb.w, tb.h);
      ctx.fillStyle = on ? C.red : C.metal; ctx.fillRect(tb.x + 1, tb.y + 1, tb.w - 2, tb.h - 2);
      if (on) { ctx.fillStyle = C.redL; ctx.fillRect(tb.x + 1, tb.y + 1, tb.w - 2, 1); }
      const label = tb.id === 'structure' ? 'BASE' : factory ? (this.short(factory) ? (textWidth(this.short(factory)[0]) <= tb.w - 4 ? this.short(factory)[0] : this.short(factory)[1]) : 'ARMY') : 'ARMY'; // a selected factory's own name
      const idle = tb.id === 'unit' && Object.keys(this.prod.queues).some((k) => k !== 'fieldCommand' && k !== 'scrapyard' && !this.prod.queues[k].length && this.owns(k)); // (builders and salvagers are bought now and then, not kept coming) // a factory standing idle
      const fresh = !on && (idle || BUILDS.some((d) => d.kind === tb.id && this.fresh(d))) && Math.floor(this.time * 3) % 2;
      text(ctx, label, Math.round(tb.x + (tb.w - textWidth(label)) / 2), tb.y + 2, on || fresh ? C.gold : C.muted);
    }
    this.slots = []; this.hoverSlot = null;
    const live = this.divisions.map((d, k) => (d && d.units.length ? k : -1)).filter((k) => k >= 0); // not when the selection already is one
    const sel = this.selected(), open = sel.length ? live.find((k) => sel.every((u) => this.divisions[k]!.units.includes(u))) ?? -1 : -1; // the division your selection is part of shows its companies
    const chipRows = (k: number) => (k === open ? Math.min(2, Math.ceil((this.divisions[k]!.companies ?? []).length / 4)) : 0), divH = live.reduce((h, k) => h + 16 + chipRows(k) * 13, 0) + (live.length ? 4 : 0);
    const rep = factory && factory !== 'fieldCommand' && factory !== 'scrapyard' && !this.R.auto && this.spend === 'hand' ? 15 : 0, // (every fighting factory has its own; builders and salvagers never repeat)
      gy0 = ty + 14 + rep, room = H - 46 - divH - gy0; // (rep: a selected factory's REPEAT switch, over its units)
    // the roomiest layout that shows every card: three wide (names in full), then shorter, then four narrow, then shorter still
    const fits = ([c, h]: number[]) => Math.floor(room / (h + 2)) * c >= defs.length, [cols, ch] = ([[3, 34], [3, 30], [4, 34], [4, 30], [4, 26], [4, 22], [4, 18], [5, 22], [5, 18]].filter(([c]) => c === 3 || (SB - 12 - (c - 1) * 2) / c >= 40).find(fits) ?? [4, 18]), rows = Math.max(1, Math.floor(room / (ch + 2)));
    const cw = Math.floor((SB - 12 - (cols - 1) * 2) / cols);
    if (rep && factory) {
      const on = !!this.prod.repeat[factory];
      this.buttons.push({ id: 'repeat', x: x0 + 6, y: ty + 14, w: SB - 12, h: 13, label: on ? 'REPEAT: ON' : 'REPEAT: OFF', on });
      this.hudTips.push({ x: x0 + 6, y: ty + 14, w: SB - 12, h: 13, title: 'REPEAT', body: 'WHILE ON, EVERY FIGHTING UNIT THIS KIND OF FACTORY FINISHES GOES BACK ON ITS QUEUE, SO IT NEVER STANDS IDLE. ONLY THIS KIND OF FACTORY: THE OTHERS STOP WHEN THEIR QUEUES RUN OUT.' });
    }
    defs.slice(0, rows * cols).forEach((d, i) => {
      const sx = x0 + 6 + (i % cols) * (cw + 2), sy = gy0 + Math.floor(i / cols) * (ch + 2);
      this.slots.push({ def: d, x: sx, y: sy, w: cw, h: ch });
      this.drawSlot(d, sx, sy, cw, ch, M.x > sx && M.x < sx + cw && M.y > sy && M.y < sy + ch);
    });
    // orders along the bottom
    const by = H - 21, bw = Math.floor((SB - 14) / 2); // (idle builders: a badge by the battlefield, see hud.ts)
    const idleA = this.army().filter((u) => this.idle(u)).length;
    this.buttons.push({ id: 'army', x: x0 + 6, y: by - 18, w: bw, h: 16, label: 'ARMY', key: 'F' }, { id: 'idleArmy', x: x0 + 8 + bw, y: by - 18, w: bw, h: 16, label: idleA ? `IDLE ${idleA}` : 'IDLE', key: '' });
    this.hudTips.push( // what each one does, on hover
      { x: x0 + 6, y: by - 18, w: bw, h: 16, title: 'ARMY (F)', body: 'SELECTS EVERY FIGHTING UNIT YOU HAVE. THEN RIGHT-CLICK WHERE TO SEND THEM: THEY FIGHT ANYTHING ON THE WAY.' },
      { x: x0 + 8 + bw, y: by - 18, w: bw, h: 16, title: 'IDLE (SHIFT+F)', body: 'SELECTS ONLY THE FIGHTING UNITS STANDING ABOUT WITH NOTHING TO DO (NEW TROOPS, ONES WHOSE FIGHT IS OVER), SO YOU CAN SEND THEM WITHOUT PULLING THE REST OUT OF THEIR FIGHTS. THE NUMBER IS HOW MANY.' });
    const acts = this.actions(), ab = Math.floor((SB - 12 - (acts.length - 1) * 2) / acts.length); // as many across as there are orders
    acts.forEach((a, i) => { const bw = ab; this.buttons.push({ ...a, x: x0 + 6 + i * (bw + 2), y: by, w: bw, h: 16 }); if (a.id === 'guard') this.hudTips.push({ x: x0 + 6 + i * (bw + 2), y: by, w: bw, h: 16, title: 'GUARD (G)', body: 'THEN CLICK A SPOT OR ONE OF YOUR BUILDINGS: THE UNITS HOLD THE MIDDLE AND GO STRAIGHT TO ANY ENEMY INSIDE THE RING, THEN COME BACK. DRAG A LINE INSTEAD TO PATROL IT. ANY NEW ORDER ENDS IT.' }); if (a.id === 'scout') this.hudTips.push({ x: x0 + 6 + i * (bw + 2), y: by, w: bw, h: 16, title: 'SCOUT (C)', body: 'THE SCOUT GOES EXPLORING ON ITS OWN: GROUND YOU HAVEN\'T SEEN, TOWARD THE ENEMY. IT KEEPS OUT OF FIGHTS AND COMES HOME WHEN BADLY HURT. ANY NEW ORDER STOPS IT.' }); if (a.id === 'fallBack') this.hudTips.push({ x: x0 + 6 + i * (bw + 2), y: by, w: bw, h: 16, title: 'RETREAT (R)', body: 'THE SELECTED UNITS STOP FIGHTING AND RUN FOR THE NEAREST FIELD COMMAND OR REPAIR YARD, FASTER AND HARDER TO HIT, TO HEAL ON HOME GROUND. SURVIVORS KEEP THEIR RANKS.' }); });
    // divisions: a card each (click picks it; new troops join them on their own)
    let dy = by - 22 - divH + 4;
    const bars: [number, number, number][] = [];
    for (const k of live) {
      const d = this.divisions[k]!, all = d.units.every((u) => u.selected), hp = d.units.reduce((s, u) => s + u.hp, 0) / d.units.reduce((s, u) => s + u.def.hp, 0);
      this.buttons.push({ id: 'div' + k, x: x0 + 6, y: dy, w: SB - 34, h: 14, label: '', on: all }); // its name (which says its key: 1ST is 1) and size are written over it below
      this.buttons.push({ id: 'atk' + k, x: x0 + SB - 26, y: dy, w: 20, h: 14, label: 'ATK', on: !!d.attack });
      this.hudTips.push({ x: x0 + SB - 26, y: dy, w: 20, h: 14, title: d.attack ? 'ATTACKING' : 'ATTACK', body: 'THE DIVISION MARCHES ON THE NEAREST ENEMY IT KNOWS OF AND KEEPS PUSHING ON ITS OWN, FIGHTING ALONG THE WAY. NEW TROOPS JOIN IT AT THE FRONT. CLICK AGAIN, OR GIVE IT ANY ORDER, TO STOP.' });
      bars.push([dy, hp, k]); dy += 16;
      const cos = k === open ? d.companies ?? [] : [], cwid = Math.floor((SB - 12 - 6) / 4), more = cos.length > 8 ? cos.length - 7 : 0;
      cos.slice(0, more ? 7 : 8).forEach((c, i) => { const x = x0 + 6 + (i % 4) * (cwid + 2), y = dy + Math.floor(i / 4) * 13; this.buttons.push({ id: `co${k}_${i}`, x, y, w: cwid, h: 11, label: `${CO_KIND[DEF[c[0].type]?.from ?? ''] ?? 'MIX'} ${c.length}`, on: c.every((u) => u.selected) }); });
      if (more) this.buttons.push({ id: 'div' + k, x: x0 + 6 + 3 * (cwid + 2), y: dy + 13, w: cwid, h: 11, label: `+${more}` }); // the rest: picks the whole division
      if (cos.length) this.hudTips.push({ x: x0 + 6, y: dy, w: SB - 12, h: chipRows(k) * 13, title: 'COMPANIES', body: 'EACH DIVISION SORTS ITS UNITS INTO COMPANIES OF UP TO 8 BY WHERE THEY WERE MADE: INFANTRY, ARMOUR, AIR. CLICK ONE TO PICK JUST THOSE UNITS; CLICK AGAIN TO GO THERE. THEY FORM THEMSELVES.' });
      dy += chipRows(k) * 13;
      { const vets = d.units.filter((u) => u.rank).length, cy = bars[bars.length - 1][0]; if (vets) this.hudTips.push({ x: x0 + 6, y: cy, w: SB - 34, h: 14, title: `${vets} VETERAN${vets > 1 ? 'S' : ''}`, body: 'UNITS THAT HAVE SEEN REAL FIGHTING EARN RANKS (THE GOLD CHEVRONS): EACH RANK HITS 10% HARDER AND TAKES HITS 10% BETTER, AND PATCHES ITSELF UP. GET THEM OUT ALIVE WITH RETREAT.' }); }
    }
    for (const b of this.buttons) { const hot = M.x > b.x && M.x < b.x + b.w && M.y > b.y && M.y < b.y + b.h; button(ctx, b, hot, hot && M.down); }
    for (const [y, hp, k] of bars) {
      ctx.fillStyle = C.ink; ctx.fillRect(x0 + 8, y + 12, SB - 38, 1); ctx.fillStyle = hp > 0.6 ? C.ok : hp > 0.3 ? C.warn : C.bad; ctx.fillRect(x0 + 8, y + 12, Math.round((SB - 38) * hp), 1); // strength
      { const d = this.divisions[k]!, on = d.units.every((u) => u.selected); text(ctx, `${this.divName(k)} ${d.units.length}`, x0 + 10, y + 3, on ? C.gold : C.cream); } // name and size, left
      { const vets = this.divisions[k]!.units.filter((u) => u.rank).length; if (vets) { const s = String(vets), tx = x0 + SB - 32 - textWidth(s); text(ctx, s, tx, y + 3, C.gold, 1, C.ink); for (const [dx, dy] of [[-2, 0], [-1, -1], [0, -2], [1, -1], [2, 0]]) { ctx.fillStyle = C.gold; ctx.fillRect(tx - 5 + dx, y + 6 + dy, 1, 1); } } } // its veterans, by its count, right
    }
    if (this.hoverSlot) this.drawTooltip(this.hoverSlot.d, x0 - 4, this.hoverSlot.y);
    else { const tip = this.hudTips.find((t) => M.x > t.x && M.x < t.x + t.w && M.y > t.y && M.y < t.y + t.h); if (tip) this.drawNote(tip.title, tip.body, x0 - 4, tip.y); } // what this part of the panel means
  }
  // the radar at (mx, my), mm across: the ground, what's on it, your view, and what your land earns
  drawRadar(mx: number, my: number, mm: number, low: boolean) {
    const ctx = this.ctx;
    const radar = this.hubs(0) > 0; // (WILD WEST: a camp on the move keeps its signal)
    if (!radar) { // no Field Command, no radar: just static
      for (let i = 0; i < 500; i++) { ctx.fillStyle = fx() < 0.5 ? '#141614' : '#2a2e2a'; ctx.fillRect(mx + 1 + ((fx() * mm) | 0), my + 1 + ((fx() * mm) | 0), 1, 1); }
      for (const [i, l] of ['NO RADAR', 'BUILD A', 'FIELD COMMAND'].entries()) text(ctx, l, mx + 1 + Math.round((mm - textWidth(l)) / 2), my + Math.round(mm / 2) - 14 + i * 11, i ? C.goldD : C.muted, 1, C.ink);
      glass(ctx, mx, my, mm + 2, mm + 2);
    }
    if (radar) {
    ctx.drawImage(this.terrain.minimap, mx + 1, my + 1);
    ctx.drawImage(this.landMini, mx + 1, my + 1);
    ctx.drawImage(this.fogMini, mx + 1, my + 1);
    // ground -> the minimap: flat gives ground pixels across the playable rectangle (unsquashed), sc turns them into minimap pixels
    const sc = mm / VIEW.w, flat = (x: number, y: number): [number, number] => { const [sx, sy] = toScreen(x, y); return [sx - VIEW.x0, (sy - VIEW.y0) / SQ]; }, dot = (gx: number, gy: number, c: string, s: number, off = 0) => { const [a, b] = flat(gx, gy); ctx.fillStyle = c; ctx.fillRect(mx + 1 + Math.floor(a * sc) + off, my + 1 + Math.floor(b * sc) + off, s, s); };
    for (const o of this.terrain.oil) if (o.found && !o.tapped) dot((o.cx + 0.5) * CELL, (o.cy + 0.5) * CELL, C.gold, 2);
    for (const c of this.crates) if (this.sees(c.x, c.y)) dot(c.x, c.y, '#ffe080', 2);
    for (const b of this.blds) if (b.team !== 2 && (this.friendly(b.team) || b.seen)) dot((b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL, DOT[b.team], 3);
    { // the units: thousands of dots, so written into one picture's pixels and laid down once (as squares one by one they were a fifth of a big war's frame)
      const P = 4, w = mm + P * 2, L = this.dotLayer, px = L.px(w);
      const dot2 = (gx: number, gy: number, c: number, s: number, off = 0) => {
        const [a, b] = flat(gx, gy), x0 = Math.floor(a * sc) + off + P, y0 = Math.floor(b * sc) + off + P;
        for (let y = Math.max(0, y0); y < Math.min(w, y0 + s); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + s); x++) px[y * w + x] = c;
      };
      const ink = rgba32(C.ink), mine = rgba32('#9ad0ff'), cols = DOT.map(rgba32), white = rgba32('#ffffff');
      for (const u of this.units) if (this.spot(u) && !u.selected) { dot2(u.x, u.y, ink, 4, -1); dot2(u.x, u.y, u.team === 0 ? mine : cols[u.team], 2); } // each on a dark backing, so it reads on any ground
      for (const u of this.units) if (u.selected) { dot2(u.x, u.y, ink, 5, -1); dot2(u.x, u.y, white, 3); } // what you've selected, bright and on top: always findable
      ctx.drawImage(L.done(), mx + 1 - P, my + 1 - P);
    }
    ctx.save(); ctx.beginPath(); ctx.rect(mx + 1, my + 1, mm, mm); ctx.clip();
    for (const [ox, oy] of this.oilSpots()) { const [a, b] = flat(ox, oy), px = mx + 1 + Math.floor(a * sc), py = my + 1 + Math.floor(b * sc); ctx.fillStyle = C.gold; ctx.fillRect(px - 2, py - 2, 5, 5); ctx.fillStyle = '#111012'; ctx.fillRect(px - 1, py - 1, 3, 3); } // oil not yet built on
    if (this.goalAt && this.hints) { const [a, b] = flat(this.goalAt[0], this.goalAt[1]), px = mx + 1 + Math.floor(a * sc), py = my + 1 + Math.floor(b * sc), r = 2 + ((this.time * 5) % 4); ctx.fillStyle = C.gold; for (let k = 0; k < 12; k++) ctx.fillRect(Math.round(px + dm.cos(k / 12 * 6.283) * r), Math.round(py + dm.sin(k / 12 * 6.283) * r), 1, 1); ctx.fillRect(px - 1, py - 1, 2, 2); } // the checklist's next place, pulsing gold
    if (this.prize) { const [a, b] = flat(this.prize.x, this.prize.y), px = mx + 1 + Math.floor(a * sc), py = my + 1 + Math.floor(b * sc), r = 3 + ((this.time * 6) % 5); ctx.fillStyle = '#ffe080'; for (let k = 0; k < 14; k++) ctx.fillRect(Math.round(px + dm.cos(k / 14 * 6.283) * r), Math.round(py + dm.sin(k / 14 * 6.283) * r), 1, 1); ctx.fillRect(px - 1, py - 1, 3, 3); } // a supply drop coming: a gold ring on the radar
    for (const c of this.claims) { const [a, b] = flat(c.x, c.y), px = mx + 1 + Math.floor(a * sc), py = my + 1 + Math.floor(b * sc); ctx.fillStyle = C.ink; ctx.fillRect(px - 2, py - 2, 5, 5); ctx.fillStyle = this.phone || Math.floor(this.time * 2) % 2 ? C.gold : '#d0a030'; ctx.fillRect(px - 1, py - 1, 3, 3); } // WILD WEST: gold claims still worth working, on the radar
    for (const p of this.pings) if (p.dmg >= 120) { // attack markers: pulsing red rings
      const [a, b] = flat(p.x, p.y), px = mx + 1 + Math.floor(a * sc), py = my + 1 + Math.floor(b * sc), r = 3 + ((this.time * 8) % 6);
      ctx.fillStyle = Math.floor(this.time * 4) % 2 ? '#ff3020' : '#ffd040';
      for (let k = 0; k < 16; k++) ctx.fillRect(Math.round(px + dm.cos(k / 16 * 6.283) * r), Math.round(py + dm.sin(k / 16 * 6.283) * r), 1, 1);
      ctx.fillRect(px - 1, py - 1, 2, 2);
    }
    { // your view: the screen's corners on the ground, so a slightly turned box on the squared-up map (the battlefield's size, not the panel's: zoomed out, the panel's size drew the box a quarter of the size, stopping halfway down the map)
      const [W, Hh] = this.view, cs = [[0, 0], [W, 0], [W, Hh], [0, Hh]].map(([a, b]) => { return [mx + 1 + (this.vx + a - VIEW.x0) * sc, my + 1 + ((this.vy + b - VIEW.y0) / SQ) * sc]; });
      ctx.fillStyle = C.cream;
      for (let k = 0; k < 4; k++) { const [ax, ay] = cs[k], [bx, by] = cs[(k + 1) % 4], n = Math.max(1, Math.ceil(dm.hypot(bx - ax, by - ay))); for (let j = 0; j <= n; j++) ctx.fillRect(Math.round(ax + ((bx - ax) * j) / n), Math.round(ay + ((by - ay) * j) / n), 1, 1); }
    }
    for (const r of this.radars) if (this.friendly(r.team)) { // each radar tower's sweep and reach
      const [a, b] = flat((r.cx + r.w / 2) * CELL, (r.cy + r.h / 2) * CELL), px = mx + 1 + a * sc, py = my + 1 + b * sc, R = RADAR_R * CELL * sc;
      ctx.fillStyle = 'rgba(126,224,138,0.12)'; ctx.beginPath(); ctx.arc(px, py, R, 0, TAU); ctx.fill(); // what it covers
      ctx.fillStyle = 'rgba(126,224,138,0.6)';
      for (let k = 0; k < 64; k++) if (k % 2) ctx.fillRect(Math.round(px + dm.cos((k / 64) * TAU) * R), Math.round(py + dm.sin((k / 64) * TAU) * R), 1, 1);
      for (let k = 0; k < 8; k++) { // the beam, with a fading trail behind it
        const an = this.time * SWEEP - k * 0.08;
        ctx.fillStyle = `rgba(150,255,160,${1 - k * 0.12})`;
        for (let d = 1; d < R; d += 1) ctx.fillRect(Math.round(px + dm.cos(an) * d), Math.round(py + dm.sin(an) * d), 1, 1);
      }
    }
    for (const [u, b] of this.blips) if (!this.spot(u)) { const f = Math.max(0, 1 - (this.time - b.t) / (TAU / SWEEP)); dot(b.x, b.y, `rgba(8,20,10,${f})`, 4, -1); dot(b.x, b.y, `rgba(126,224,138,${f})`, 2); } // radar contacts
    if (low) {
      for (let i = 0; i < 700; i++) { ctx.fillStyle = fx() < 0.5 ? '#1a1c1a' : '#6a706a'; ctx.fillRect(mx + 1 + ((fx() * mm) | 0), my + 1 + ((fx() * mm) | 0), 1, 1); }
      if (this.phone || Math.floor(this.time * 2) % 2) text(ctx, 'LOW POWER', mx + 1 + Math.round((mm - textWidth('LOW POWER')) / 2), my + Math.round(mm / 2) - 4, C.bad, 1, C.ink);
    }
    ctx.restore();
    glass(ctx, mx, my, mm + 2, mm + 2);
    }
  }
  // AUTOPILOT's commander panel, in place of the build grid: the general's plan and stance, your call-ins and strikes
  drawGeneral(L: number, ty: number, W: number, bottom: number) {
    const ctx = this.ctx, gen = this.general!, bw = Math.floor((W - 4) / 3);
    const head = (label: string, y: number, right = '') => { // a section: its name, a rule, and anything worth knowing on the right
      text(ctx, label, L + 1, y, C.goldD); if (right) text(ctx, right, L + W - 1 - textWidth(right), y, C.gold);
      ctx.fillStyle = C.metalD; ctx.fillRect(L, y + 8, W, 1);
    };
    let y = ty;
    head('YOUR GENERAL', y); y += 13;
    const plan = `PLAN: ${gen.planName.toUpperCase()}`;
    this.buttons.push({ id: 'genPlan', x: L, y, w: W, h: 16, label: textWidth(plan) <= W - 6 ? plan : plan.replace('PLAN: ', '') });
    this.hudTips.push({ x: L, y, w: W, h: 16, title: 'YOUR GENERAL\'S PLAN', body: 'WHAT YOUR GENERAL BUILDS ITS ARMY AROUND: ARMOUR, AIR POWER, FIELD GUNS OR A SUPER-UNIT. CLICK FOR THE NEXT ONE.' });
    y += 18;
    (['hold', 'own', 'attack'] as const).forEach((st, i) => {
      const x = L + i * (bw + 2);
      this.buttons.push({ id: 'stance:' + st, x, y, w: bw, h: 16, label: STANCE[st].label, on: gen.stance === st });
      this.hudTips.push({ x, y, w: bw, h: 16, title: STANCE[st].label, body: STANCE[st].tip });
    });
    y += 26;
    // the commander's own powers: the general never touches these (nor the uplink or the EMP)
    const pts = Math.floor(this.points[0]);
    head('YOUR CALL-INS', y, `${pts.toLocaleString('en-US')} PTS`);
    this.hudTips.push({ x: L, y: y - 1, w: W, h: 10, title: 'YOUR CALL-INS', body: 'POWERS ONLY YOU CAN USE: YOUR GENERAL NEVER CALLS THEM IN, AND NEVER FIRES THE UPLINK OR THE EMP. POINTS COME FROM THE FIGHTING: A SIXTEENTH OF THE PRICE OF EVERY ENEMY YOUR TROOPS DESTROY, AND OF EVERY UNIT YOU LOSE, SO THE WORSE IT GOES THE MORE YOU CAN CALL IN.' });
    y += 13;
    (['reinforce', 'barrage', 'orbital'] as const).forEach((id, i) => {
      const c = CALLS[id], x = L + i * (bw + 2), ready = pts >= c.cost, short = ({ reinforce: 'TROOPS', barrage: 'BARRAGE', orbital: 'ORBITAL' })[id];
      this.buttons.push({ id, x, y, w: bw, h: 16, label: this.aiming === id ? 'AIM' : short, on: ready });
      this.hudTips.push({ x, y, w: bw, h: 22, title: `${c.name}: ${c.cost.toLocaleString('en-US')} POINTS`, body: c.note });
      inset(ctx, x, y + 18, bw, 3, C.ink); ctx.fillStyle = ready ? C.ok : C.goldD; ctx.fillRect(x + 1, y + 19, Math.round((bw - 2) * Math.min(1, pts / c.cost)), 1); // how close it is
      const cost = ready ? 'READY' : c.cost.toLocaleString('en-US'); text(ctx, cost, x + Math.round((bw - textWidth(cost)) / 2), y + 23, ready ? C.ok : C.muted);
    });
    y += 38;
    // the big guns you hold: each one's charge, and a click picks it, ready to aim with a right-click
    const guns = this.blds.filter((b) => b.team === 0 && CHARGE[b.type] && b.rise >= 1 && b.dying < 0);
    if (guns.length) {
      head('YOUR STRIKES', y); y += 13;
      for (const b of guns.slice(0, 2)) {
        const f = Math.min(1, (b.timer ?? 0) / CHARGE[b.type]), name = b.type === 'empCannon' ? 'EMP' : 'ORBITAL', label = f >= 1 ? `${name}: READY, CLICK` : `${name}: ${Math.floor(f * 100)}%`;
        this.buttons.push({ id: 'pick:' + this.blds.indexOf(b), x: L, y, w: W, h: 15, label, on: f >= 1 });
        this.hudTips.push({ x: L, y, w: W, h: 13, title: b.name.toUpperCase(), body: f >= 1 ? 'CHARGED. CLICK HERE TO PICK IT, THEN RIGHT-CLICK THE MAP WHERE IT SHOULD LAND.' : 'CHARGING. YOUR GENERAL NEVER FIRES IT: WHEN IT\'S READY, CLICK HERE, THEN RIGHT-CLICK A TARGET.' });
        y += 18;
      }
    }
    y += 6;
    for (const l of ['YOUR GENERAL BUILDS AND TRAINS.', 'YOU MAKE THE BIG CALLS.']) { if (y + 8 < bottom) text(ctx, l, L + Math.round((W - textWidth(l)) / 2), y, C.muted); y += 10; }
      }
  // what the build grid offers now: a selected factory's own units, else the open tab's (something newly unlocked glows a while)
  buildMenu() {
    const factory = this.selBld && !this.selBld.camp && this.prod.queues[this.selBld.type] ? this.selBld.type : null, tab = factory ? 'unit' : this.buildTab, all = this.builds(0);
    const nowOk = new Set(all.filter((d) => this.available(d)).map((d) => d.key));
    if (this.okBefore) for (const k of nowOk) if (!this.okBefore.has(k)) this.unlockT[k] = this.time;
    this.okBefore = nowOk;
    const defs = this.general ? [] : all.filter((d) => (factory ? d.from === factory : d.kind === tab) && !this.barred(d.key, 0)); // (WILD WEST: what your side never builds isn't on the panel)
    return { factory, tab, defs, all };
  }
  // ------------------------------------------------------------------ the phone's layout
  // No side panel: the battlefield fills the screen and the panel's pieces float over it, each within a thumb's reach. Top
  // left: pause, money with the power bar under it, the clock, SMART spending; down the left edge, the army buttons and the
  // divisions. Top right, the radar, and under it the BASE and ARMY tabs, which slide out the build tray (a selected factory
  // opens it on its own units, and picking a building tucks it away to place it). Along the bottom: what's picked, and what
  // you can do now. Every piece's box goes in hudRects, so a tap on one never reaches the battlefield.
  hudRects: { x: number; y: number; w: number; h: number }[] = [];
  tray: null | 'structure' | 'unit' | 'factory' | 'general' = null; // the open build tray, if any ('factory': a selected factory's own units)
  trayMore = false; trayMoreFor: string | null = null; infoH = 41; trayFor: Bld | null = null; trayNote: BuildDef | null = null; hudFloor = 0; // trayMore: the sheet's locked cards shown (folded again when the sheet changes); infoH: how tall the picked building's card came out last frame; trayFor: the factory that opened it; trayNote: the card last touched, named under the tray; hudFloor: the top of the bottom row
  drawPhone() {
    const ctx = this.ctx, W = this.FW, H = this.FH, M = this.mouse, R = this.hudRects;
    this.buttons = []; this.hudTips = []; this.arrows = []; this.slots = []; this.tabs = []; this.chips = []; this.hoverSlot = null; R.length = 0;
    const btn = (b: { id: string; x: number; y: number; w: number; h: number; label: string; on?: boolean }) => { this.buttons.push(b); R.push(b); return b; };
    const fit = (s: string, w: number) => { if (textWidth(s) <= w) return s; while (s && textWidth(s + '..') > w) s = s.slice(0, -1); return s + '..'; };
    const press = (b: { x: number; y: number; w: number; h: number }) => M.in && M.down && M.x > b.x && M.x < b.x + b.w && M.y > b.y && M.y < b.y + b.h;
    const chip = (b: { id: string; x: number; y: number; w: number; h: number; on?: boolean }, draw: () => void) => { btn({ ...b, label: '' }); button(ctx, { ...b, label: '' }, false, press(b)); draw(); };

    // Top left: one small chip, the money with what the land pays and the power to spare as a line under it (and a clock where
    // it counts: BLITZ, NIGHTMARE). A tap pauses.
    const raid = this.raided.get(0) ?? 0, land = Math.round(Math.max(0, (this.territory.area.get(0) ?? 0) - raid) * this.landRate()), low = this.power.used > this.power.made;
    const left = this.clockLeft(), clk = left !== null || this.R.survive ? (() => { const sec = Math.floor(left !== null ? Math.max(0, left) : this.stats.time); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; })() : '';
    const cr = this.R.endless ? '$ ENDLESS' : '$' + Math.floor(this.prod.credits).toLocaleString('en-US'), inc = land ? `+${land}` : '';
    const pw = 15 + textWidth(cr) + (inc ? textWidth(inc) + 5 : 0) + (clk ? textWidth(clk) + 6 : 0) + 4;
    chip({ id: 'pause', x: 3, y: 3, w: pw, h: 18 }, () => {
      ctx.fillStyle = C.ink; ctx.fillRect(6, 7, 6, 8); ctx.fillStyle = C.muted; ctx.fillRect(6, 7, 2, 7); ctx.fillRect(9, 7, 2, 7); // (II: a tap pauses)
      let x = 16; text(ctx, cr, x, 8, C.gold, 1, C.ink); x += textWidth(cr) + 5;
      if (inc) { text(ctx, inc, x, 8, raid > 20 ? C.bad : C.ok, 1, C.ink); x += textWidth(inc) + 6; }
      if (clk) text(ctx, clk, x, 8, C.bad, 1, C.ink);
      const spare = this.nations(0) || low ? 1 : this.power.made > 0 ? Math.max(0, this.power.made - this.power.used) / this.power.made : 0; // (WILD WEST: the Nations need no power: always full)
      ctx.fillStyle = C.ink; ctx.fillRect(5, 17, pw - 4, 2); ctx.fillStyle = low ? C.bad : C.ok; ctx.fillRect(5, 17, Math.round((pw - 4) * spare), 1);
    });

    // Top right: the radar, in a thin frame (a tap or drag looks there)
    const mm = MINI.s, mx = W - mm - 4, my = 3;
    R.push({ x: mx - 1, y: my - 1, w: mm + 4, h: mm + 4 }); this.mm = { x: mx + 1, y: my + 1, s: mm };
    inset(ctx, mx, my, mm + 2, mm + 2, C.ink); this.drawRadar(mx, my, mm, low);

    // Down the left, under the money: one slim chip per group (ALL with more than one division; idle builders as a
    // builder's picture, a z: it has nothing to do). Each division: a picture of what most of it is, how many, how healthy. Gold:
    // picked. Green: attacking on its own. Its name is on the card once it's picked.
    const sel = this.selected(), mine = this.selBld && this.selBld.team === 0 ? this.selBld : null, live = this.divisions.map((d, k) => (d && d.units.length ? k : -1)).filter((k) => k >= 0);
    const idleB = this.builders(0).filter((u) => !u.buildSite && !u.goal && !u.path.length).length;
    let gy = 24; const floorL = H - 28;
    if (live.length > 1) { chip({ id: 'army', x: 3, y: gy, w: 46, h: 20 }, () => text(ctx, 'ALL', 26 - Math.round(textWidth('ALL') / 2), gy + 7, C.cream, 1, C.ink)); gy += 22; }
    for (const k of live) {
      if (gy + 20 > floorL) break;
      const d = this.divisions[k]!, on = d.units.every((u) => u.selected), n = String(d.units.length), hp = d.units.reduce((a, u) => a + u.hp, 0) / d.units.reduce((a, u) => a + u.def.hp, 0), y = gy;
      const kinds = new Map<string, number>(); for (const u of d.units) kinds.set(u.type, (kinds.get(u.type) ?? 0) + 1);
      const lead = [...kinds].sort((a, b) => b[1] - a[1])[0][0], cw = 46; // (its picture: what most of it is)
      chip({ id: 'div' + k, x: 3, y, w: cw, h: 20, on }, () => {
        if (on) { ctx.fillStyle = C.gold; ctx.fillRect(4, y + 1, cw - 2, 1); ctx.fillRect(4, y + 18, cw - 2, 1); ctx.fillRect(4, y + 1, 1, 18); ctx.fillRect(cw + 1, y + 1, 1, 18); }
        ctx.save(); ctx.beginPath(); ctx.rect(5, y + 2, 24, 13); ctx.clip(); this.drawIcon({ key: lead, kind: 'unit' } as BuildDef, 4, y + 1, 26, 15); ctx.restore();
        text(ctx, n, cw - textWidth(n), y + 4, d.attack ? C.ok : on ? C.gold : C.cream, 1, C.ink);
        ctx.fillStyle = C.ink; ctx.fillRect(6, y + 16, cw - 6, 2); ctx.fillStyle = hp > 0.6 ? C.ok : hp > 0.3 ? C.warn : C.bad; ctx.fillRect(6, y + 16, Math.round((cw - 6) * hp), 1);
        if (d.attack) glyph(ctx, 'push', cw - textWidth(n) - 6, y + 7, C.ok, 1); // (attacking on its own: green, with a small >>)
      });
      gy += 22;
    }
    if (idleB && gy + 20 <= floorL) { const y = gy, n = String(idleB); chip({ id: 'idleBuilder', x: 3, y, w: 46, h: 20 }, () => { ctx.save(); ctx.beginPath(); ctx.rect(5, y + 2, 24, 16); ctx.clip(); this.drawIcon({ key: 'builder', kind: 'unit' } as BuildDef, 4, y + 1, 26, 18); ctx.restore(); text(ctx, n, 46 - textWidth(n), y + 7, C.gold, 1, C.ink); glyph(ctx, 'sleep', 30, y + 6, C.cream, 1); /* (asleep: nothing to do) */ }); gy += 22; }

    // Bottom left, only once something is picked: its card. A tap on the card lets go.
    let floor = H;
    if (sel.length) {
      const cw = 110, types = [...new Set(sel.map((u) => u.type))], n = String(sel.length), hp = sel.reduce((a, u) => a + u.hp / u.def.hp, 0) / sel.length;
      const whole = live.find((k) => this.divisions[k]!.units.length === sel.length && sel.every((u) => this.divisions[k]!.units.includes(u)));
      const name = whole !== undefined ? this.divName(whole) : types.length === 1 ? sel[0].def.name.toUpperCase() : 'UNITS', y = H - 23;
      chip({ id: 'deselect', x: 3, y, w: cw, h: 20 }, () => { text(ctx, fit(name, cw - 22 - textWidth(n)), 8, y + 4, C.cream, 1, C.ink); text(ctx, n, cw - 10 - textWidth(n), y + 4, C.gold, 1, C.ink); bar(ctx, 8, y + 14, cw - 18, hp); glyph(ctx, 'x', cw - 3, y + 6, C.muted, 1); });
      floor = y;
    } else if (mine) {
      const iw = 184, ih = Math.max(25, this.infoH + 9), iy = H - ih - 3;
      chip({ id: 'deselect', x: 3, y: iy, w: iw, h: ih }, () => { inset(ctx, 6, iy + 2, iw - 6, ih - 4, C.screen); ctx.save(); ctx.beginPath(); ctx.rect(7, iy + 3, iw - 8, ih - 6); ctx.clip(); this.infoH = (this.drawInfo(10, iy + 5, iw - 26) as number | undefined) ?? 41; ctx.restore(); glyph(ctx, 'x', iw - 3, iy + 6, C.muted, 1); });
      floor = iy;
    }
    this.hudFloor = floor;

    // Bottom right, under the thumb: one big round button, always the next thing you'd most likely do with what's in hand, and
    // round it in an arc the rest. Nothing picked (or builders): BUILD, which opens the tray (AUTOPILOT: GENERAL). Troops: ATTACK
    // (scouts: SCOUT; a camp on the move: SET UP). A factory: TRAIN, its own units. Placing: the tick that lays it, green where
    // it fits. Whenever the big button is busy with something else, a small BUILD waits in the arc, so making things is never
    // more than a tap away. A picture and its name both say what a tap does; green: going on now (a division attacking on its
    // own shows the way back, named HALT); red: a tap that needs a second to be sure.
    const { factory, all } = this.buildMenu(); // (a factory picked opens the tray on its own units: once; closed, it stays closed)
    if (factory && this.trayFor !== this.selBld) { this.tray = 'factory'; this.trayFor = this.selBld; }
    if (!factory) { this.trayFor = null; if (this.tray === 'factory') this.tray = null; }
    if (this.general ? this.tray !== 'general' && this.tray !== null : this.tray === 'general') this.tray = null;
    if (!this.placing) this.aimAt = null;
    type Act = { id: string; label: string; on?: boolean; pic: string };
    const cx = W - 24, cy = H - 24, big = 19, placing = !!(this.placing && this.aimAt), main = { x: cx - big, y: cy - big, w: big * 2, h: big * 2 };
    const make: Act = this.general ? { id: 'build', label: 'GENERAL', pic: 'star' } : { id: 'build', label: 'BUILD', pic: 'hammer' };
    let acts: Act[] = placing ? [{ id: 'placeNo', label: 'CANCEL', pic: 'cancel' }] : (sel.length || mine ? this.actions().filter((a) => a.id !== 'alert' && a.id !== 'home') : []).map((a) => ({ ...a, pic: a.label === 'SURE?' ? 'ask' : a.id }));
    if (!placing && sel.length) { const k = live.find((k) => this.divisions[k]!.units.length === sel.length && sel.every((u) => this.divisions[k]!.units.includes(u))); if (k !== undefined) { const on = !!this.divisions[k]!.attack; acts.push({ id: 'atk' + k, label: on ? 'HALT' : 'PUSH', on, pic: on ? 'halt' : 'push' }); } } // (exactly a division: it can push on its own)
    let hub: Act = make;
    if (placing) hub = { id: 'placeOk', label: 'BUILD HERE', pic: 'tick', on: this.placeAt(this.placing!)[2] };
    else if (sel.length && !sel.every((u) => u.type === 'builder')) { const p = acts.find((a) => a.id === 'amove' || a.id === 'scout' || a.id === 'pitch'); if (p) { hub = p; acts = [...acts.filter((a) => a !== p), make]; } }
    else if (factory && mine) { hub = { id: 'train', label: 'TRAIN', pic: 'train' }; acts = [...acts, make]; }
    const taken: { x: number; y: number; w: number; h: number }[] = [main]; // what labels mustn't cover: the buttons, and each other
    const n = acts.length, rad = n <= 2 ? 50 : n === 3 ? 52 : n === 4 ? 56 : 64, r = 13, arc = !this.tray || this.tray === 'factory'; // (a building's own short tray leaves room for its orders; the tall ones cover them)
    const spots = acts.map((_, i) => { const ang = n === 1 ? Math.PI : Math.PI + (i / (n - 1)) * (Math.PI / 2); return { ang, x: Math.round(cx + dm.cos(ang) * rad), y: Math.round(cy + dm.sin(ang) * rad) }; });
    if (arc) for (const p of spots) taken.push({ x: p.x - r - 1, y: p.y - r - 1, w: r * 2 + 3, h: r * 2 + 3 });
    const tag = (l: string, ang: number, ox: number, oy: number, dist: number, must: boolean, col: string = C.cream) => { // a name on a dark tag, out from its button the way the arc faces, a step further out if that's taken
      const w = textWidth(l) + 4, h = 10;
      const fits = (x: number, y: number) => x >= 2 && y >= 2 && x + w <= W - 2 && y + h <= H - 2 && !taken.some((t) => x < t.x + t.w && x + w > t.x && y < t.y + t.h && y + h > t.y);
      const at = (d: number): [number, number] => [Math.min(W - 2 - w, Math.round(ox + dm.cos(ang) * d - w / 2)), Math.round(oy + dm.sin(ang) * d - h / 2)];
      let pick: [number, number] | null = null; for (const d of [dist, dist + 7, dist + 14]) { const [x, y] = at(d); if (fits(x, y)) { pick = [x, y]; break; } }
      if (!pick) { if (!must) return false; pick = at(dist); }
      const [x, y] = pick; taken.push({ x, y, w, h }); ctx.fillStyle = 'rgba(8,9,10,0.62)'; ctx.fillRect(x, y, w, h); text(ctx, l, x + 2, y + 2, col, 1, C.ink); return true;
    };
    const open = (id: string) => id === 'train' ? this.tray === 'factory' : id === 'build' && !!this.tray && this.tray !== 'factory'; // (its tray is out: the button sits pressed in, its picture dimmed)
    const face = (a: Act, x: number, y: number, rr: number, down: boolean) => { // a button's picture: the hammer and star are their own; the rest from the set, bigger on the big button
      const armed = a.pic === 'ask', dim = open(a.id);
      if (a.pic === 'hammer') hammer(ctx, x, y + (down ? 1 : 0), dim, rr > 15 ? 1.18 : 0.8);
      else pic(ctx, a.pic, x, y + (down ? 1 : 0), dim || (a.id === 'placeOk' && !a.on) ? C.muted : a.id === 'build' ? C.gold : '#f4f0e0', a.id === 'build' ? C.goldD : armed ? '#e8c0b0' : a.on ? '#b8d8b0' : '#b8b4a6', rr > 15 ? 1.45 : 1);
    };
    { // the big one
      const tab = hub.id === 'build' || hub.id === 'train', down = press(main);
      if (tab) { this.tabs.push({ id: hub.id as 'build' | 'train', ...main }); R.push(main); } else btn({ id: hub.id, ...main, label: hub.label, on: hub.on }); // (BUILD and TRAIN are tabs, so the lesson's glow finds them)
      orb(ctx, cx, cy, big, hub.on ? '#2f7a3a' : hub.id === 'placeOk' ? C.metal : open(hub.id) ? C.metalD : '#3a3e48', down);
      ctx.fillStyle = hub.on ? '#9ad89a' : C.goldD; for (let k = 0; k < 48; k++) ctx.fillRect(Math.round(cx + dm.cos(k / 48 * TAU) * (big - 1)), Math.round(cy + dm.sin(k / 48 * TAU) * (big - 1)) + (down ? 1 : 0), 1, 1); // (a gold ring: the main button)
      face(hub, cx, cy, big, down);
      if (hub.id === 'build' && !this.tray && !this.general && all.some((d) => this.fresh(d))) { ctx.fillStyle = C.ink; ctx.fillRect(cx + 10, cy - 18, 7, 7); ctx.fillStyle = C.gold; ctx.fillRect(cx + 11, cy - 17, 5, 5); } // (a gold dot: something new to build)
    }
    if (arc) acts.forEach((a, i) => {
      const { x: ox, y: oy } = spots[i], rect = { x: ox - r - 2, y: oy - r - 2, w: r * 2 + 4, h: r * 2 + 4 }, down = press(rect);
      if (a.id === 'build') { this.tabs.push({ id: 'build', ...rect }); R.push(rect); } else btn({ id: a.id, ...rect, label: a.label, on: a.on });
      orb(ctx, ox, oy, r, a.pic === 'ask' ? C.red : a.on ? '#2f7a3a' : open(a.id) ? C.metalD : a.id === 'build' ? '#3a3e48' : C.metal, down);
      face(a, ox, oy, r, down);
      if (a.id === 'build' && !this.tray && !this.general && all.some((d) => this.fresh(d))) { ctx.fillStyle = C.ink; ctx.fillRect(ox + 7, oy - 12, 6, 6); ctx.fillStyle = C.gold; ctx.fillRect(ox + 8, oy - 11, 4, 4); }
    });
    if (this.hints && arc) { // with hints on, every button says its name (the arc's first, then the big one's, if there's room)
      acts.forEach((a, i) => { const ang = spots[i].ang, w = textWidth(a.label) + 4; tag(a.label, ang, spots[i].x, spots[i].y, r + 6 + Math.abs(dm.cos(ang)) * w / 2 + Math.abs(dm.sin(ang)) * 5, true); }); // (far enough out that a wide name clears its button)
      const w = textWidth(hub.label) + 4; if (!tag(hub.label, Math.PI, cx, cy, big + 5 + w / 2, false, C.gold)) tag(hub.label, -Math.PI / 2, cx, cy, big + 9, false, C.gold); // (beside it, else above it, else the arc's names say enough; gold, as its ring is)
    }
  }
  // the phone's build tray, drawn last of all so nothing covers it: left of the radar, big cards, the one last touched named underneath
  drawTray() {
    if (!this.tray) return;
    const ctx = this.ctx, W = this.FW, H = this.FH, R = this.hudRects, { factory, defs, all } = this.buildMenu(), trayR = W - MINI.s - 11;
    const box = (x: number, y: number, w: number, h: number) => { panel(ctx, x, y, w, h); R.push({ x, y, w, h }); };
    const fit = (s: string, w: number) => { if (textWidth(s) <= w) return s; while (s && textWidth(s + '..') > w) s = s.slice(0, -1); return s + '..'; };
    const nb = this.buttons.length; // (the tray's own buttons are drawn here, over it)
    if (this.tray === 'general') {
      const w = 186, x = trayR - w, h = Math.min(H - 6, 176);
      box(x, 3, w, h); this.drawGeneral(x + 4, 7, w - 8, 3 + h - 4);
    } else if (this.tray) {
      // A short sheet rising from the bottom beside the big button, with only what you can make now: whatever's locked folds
      // into one tile at the end (a tap opens it, dimmed, each saying why when touched). The lesson's next card always shows.
      if (this.trayMoreFor !== this.tray) { this.trayMore = false; this.trayMoreFor = this.tray; }
      const every = this.tray === 'factory' ? defs : all.filter((d) => d.kind === this.tray && !this.barred(d.key, 0));
      const want = this.lesson ? this.lessonSteps[this.lesson.step].show?.()?.slot : undefined;
      const open = every.filter((d) => this.available(d) || d.key === want || this.placing === d), shut = every.filter((d) => !open.includes(d));
      const list: (BuildDef | 'more')[] = [...open, ...(this.trayMore ? shut : []), ...(shut.length ? ['more' as const] : [])];
      const rep = this.tray === 'factory' && factory !== 'fieldCommand' && factory !== 'scrapyard' && !this.R.auto && this.spend === 'hand';
      const note = this.trayNote && every.includes(this.trayNote) ? this.trayNote : null, right = W - 50, bottom = (this.hudFloor < H ? this.hudFloor : H) - 3, hh = 25, nh = note || this.hints ? 13 : 0; // (the line under the cards: what the one touched is, or with hints on, how) // (right: clear of the big button; bottom: on the picked card, else the screen's edge)
      const room = right - 3 - 8, most = Math.floor((room + 2) / 46); let rows = Math.ceil(list.length / most); const cols = Math.max(3, Math.ceil(list.length / rows)), tw = Math.min(64, Math.floor((room + 2) / cols) - 2); let th = 36; // (as few rows as fit, the cards as wide as that leaves, so their full names show) while (hh + rows * (th + 2) + nh + 6 > bottom - 3 && th > 28) th -= 2; // (a long list: cards a little shorter rather than off the top)
      rows = Math.ceil(list.length / cols);
      const head = 84 + (this.R.auto ? 0 : 50) + (rep ? 66 : 0), w = Math.max(head, Math.min(list.length, cols) * (tw + 2) + 8), h = hh + rows * (th + 2) + nh + 4, x = right - w, y = Math.max(3, bottom - h);
      box(x, y, w, h);
      if (this.tray !== 'factory') for (const [id, label, i] of [['structure', 'BASE', 0], ['unit', 'ARMY', 1]] as const) { // the sheet's two pages
        const tx = x + 4 + i * 40, on = this.tray === id, fresh = !on && all.some((d) => d.kind === id && this.fresh(d));
        this.tabs.push({ id, x: tx, y: y + 2, w: 38, h: 22 }); R.push({ x: tx, y: y + 2, w: 38, h: 22 });
        button(ctx, { id, x: tx, y: y + 2, w: 38, h: 22, label, on } as never, false, false); // (lit: the page on show)
        if (fresh) { ctx.fillStyle = C.ink; ctx.fillRect(tx + 30, y + 4, 6, 6); ctx.fillStyle = C.gold; ctx.fillRect(tx + 31, y + 5, 4, 4); } // (a gold dot: something new on that page)
      } // (a factory's own sheet has no pages: its name is on its card, just below)
      if (!this.R.auto) this.buttons.push({ id: this.spend === 'smart' ? 'spend:hand' : 'spend:smart', x: x + w - 48, y: y + 2, w: 44, h: 22, label: 'SMART', on: this.spend === 'smart' }); // (how money is spent: here, beside what it buys)
      if (rep && factory) { const on = !!this.prod.repeat[factory]; this.buttons.push({ id: 'repeat', x: x + w - 112, y: y + 2, w: 62, h: 22, label: on ? 'REPEAT ON' : 'REPEAT OFF', on }); }
      list.forEach((d, i) => {
        const sx = x + 4 + (i % cols) * (tw + 2), sy = y + hh + Math.floor(i / cols) * (th + 2);
        if (d === 'more') { // the locked tile: a padlock and how many; a tap opens or folds them
          this.buttons.push({ id: 'trayMore', x: sx, y: sy, w: tw, h: th, label: '' });
          inset(ctx, sx, sy, tw, th, '#18201a'); const lx = sx + Math.round(tw / 2) - 5, ly = sy + Math.round(th / 2) - 10;
          ctx.fillStyle = C.ink; ctx.fillRect(lx - 1, ly - 1, 12, 14); ctx.fillStyle = C.muted; ctx.fillRect(lx + 2, ly, 6, 2); ctx.fillRect(lx, ly + 2, 2, 4); ctx.fillRect(lx + 8, ly + 2, 2, 4); ctx.fillRect(lx, ly + 6, 10, 6); ctx.fillStyle = C.ink; ctx.fillRect(lx + 4, ly + 8, 2, 3);
          const say = this.trayMore ? 'HIDE' : `+${shut.length}`; text(ctx, say, sx + Math.round((tw - textWidth(say)) / 2), sy + th - 10, C.muted, 1, C.ink);
          return;
        }
        this.slots.push({ def: d, x: sx, y: sy, w: tw, h: th });
        this.drawSlot(d, sx, sy, tw, th, this.trayNote === d);
        if (this.trayNote === d) { ctx.fillStyle = C.gold; ctx.fillRect(sx, sy, tw, 1); ctx.fillRect(sx, sy + th - 1, tw, 1); ctx.fillRect(sx, sy, 1, th); ctx.fillRect(sx + tw - 1, sy, 1, th); }
      });
      const say = note ? `${note.name.toUpperCase()}: ${this.available(note) ? this.ownName(this.role(note.key, 0), 0).split('. ')[0] : this.tipFor(note)}` : this.tray === 'structure' ? 'PICK ONE, SLIDE IT, TAP THE TICK' : 'TAP TO TRAIN, HOLD TO UNDO';
      if (nh) { inset(ctx, x + 4, y + h - nh - 2, w - 8, nh - 2, C.screen); text(ctx, fit(say.toUpperCase(), w - 14), x + 7, y + h - nh, note ? C.cream : C.muted); }
    }

    for (const b of this.buttons.slice(nb)) { if (b.id !== 'trayMore') button(ctx, b, false, false); R.push(b); } // (the locked tile draws itself)
  }
  hudTips: { x: number; y: number; w: number; h: number; title: string; body: string }[] = [];
  hoverOn: object | null = null; hoverT = 0; // what the mouse is over on the map, and since when (a moment's hold brings up its card)
  // A plain card beside the panel: a heading and a few words
  drawNote(title: string, body: string, right: number, y: number) {
    const ctx = this.ctx, w = 170, lines: string[] = []; let line = '';
    for (const word of body.split(' ')) { const t = line ? line + ' ' + word : word; if (textWidth(t) > w - 14) { lines.push(line); line = word; } else line = t; }
    if (line) lines.push(line);
    const h = 18 + lines.length * 9, x = right - w, top = Math.max(2, Math.min(this.FH - h - 2, y));
    panel(ctx, x, top, w, h);
    text(ctx, title, x + 7, top + 5, C.gold, 1, C.ink);
    lines.forEach((l, i) => text(ctx, l, x + 7, top + 16 + i * 9, C.cream)); // (bright: grey on the dark panel was hard to read)
  }

  // The bottom row of orders follows what's selected, so only orders that apply are on show. Each
  // has a key too, but you never need it.
  actions(): { id: string; label: string; key?: string; on?: boolean }[] {
    const b = this.selBld;
    if (this.selected().length && this.selected().every((u) => u.type === 'camp')) return [{ id: 'stop', label: 'STOP', key: 'S' }, { id: 'pitch', label: 'SET UP', key: 'P' }]; // (WILD WEST: a camp on the move)
    if (this.selected().length) return [{ id: 'stop', label: 'STOP', key: 'S' }, this.selected().every((u) => u.type === 'scout') ? { id: 'scout', label: 'SCOUT', key: 'C', on: this.selected().every((u) => u.scouting) } : { id: 'amove', label: 'ATTACK', key: 'A' }, ...(SB >= 180 || this.phone ? [{ id: 'guard', label: 'GUARD', key: 'G', on: this.selected().every((u) => this.patrols.some((p) => p.units.includes(u))) }] : []), { id: 'fallBack', label: 'RETREAT', key: 'R' }]; // (SPLIT stays on X; a scout's ATTACK stays on A)
    if (b && b.team === 0) {
      if (b.camp) return [];
      if (b.rise < 1) return [{ id: 'cancel', label: 'CANCEL' }];
      const out: { id: string; label: string; key?: string; on?: boolean }[] = [];
      if (CAPTURE[b.type]?.garrison && b.garrison > 0) out.push({ id: 'empty', label: 'EMPTY', key: 'E' });
      if (this.canPack(b)) out.push({ id: 'pack', label: 'PACK UP', key: 'P' });
      if (DEF[b.type]) out.push({ id: 'sell', label: this.sellArm === b && this.time - this.sellT < 2.5 ? 'SURE?' : 'SELL' });
      return out;
    }
    return [{ id: 'home', label: 'BASE', key: 'H' }, ...(this.alertAt ? [{ id: 'alert', label: 'ALERT' }] : [])];
  }

  // Zoomed all the way out, units become crisp symbols drawn at interface size (as in big strategy
  // games): dots for infantry, diamonds for vehicles, triangles for guns, arrows for aircraft,
  // squares for workers; buildings get an outline in their side's colour.
  drawIcons(vx: number, vy: number, ctx: Paint) {
    const f = this.k / this.kH, cols = DOT;
    const at = (wx: number, wy: number): [number, number] => [Math.round((wx - vx) * f), Math.round((wy - vy) * f)];
    for (const b of this.blds) {
      if (b.team === 2 || b.max <= 0 || (!this.friendly(b.team) && !b.seen)) continue;
      const [sx, sy] = at(...this.scr({ x: (b.cx + b.w / 2) * CELL, y: (b.cy + b.h / 2) * CELL }));
      const r = Math.max(2, Math.round(Math.max(b.w, b.h) * CELL * f * 0.42));
      if (sx < -r || sy < -r || sx > this.FW + r || sy > this.FH + r) continue;
      ctx.fillStyle = cols[b.team]; ctx.fillRect(sx - r, sy - r, r * 2, 1); ctx.fillRect(sx - r, sy + r, r * 2 + 1, 1); ctx.fillRect(sx - r, sy - r, 1, r * 2); ctx.fillRect(sx + r, sy - r, 1, r * 2);
      if (DEFENCE[b.type]) ctx.fillRect(sx - 1, sy - 1, 3, 3);
    }
    for (const [u, ux, uy] of this.frame?.shown ?? []) { // (the units the battlefield drew this frame, where it drew them: every unit with a symbol on screen is among them)
      if (u.team === 2) continue;
      const [sx, sy] = at(ux, uy);
      if (sx < -6 || sy < -6 || sx > this.FW + 6 || sy > this.FH + 6) continue;
      ctx.drawImage(iconOf(u.type, u.selected ? '#ffffff' : cols[u.team]), sx - ICON_O, sy - ICON_O);
    }
  }

  // Red arrows at the screen edge pointing at attacks out of view; a red ring round the ones in view.
  drawPings(vx: number, vy: number) {
    if (this.state !== 'play') return;
    const ctx = this.ctx, f = this.k / this.kH, W = this.FW - SB, H = this.FH, cx = W / 2, cy = H / 2, on = Math.floor(this.time * 4) % 2;
    for (const p of this.pings) {
      if (p.dmg < 120) continue;
      const [sx, sy] = this.scr(p), x = (sx - vx) * f, y = (sy - vy) * f;
      ctx.fillStyle = on ? '#ff3020' : '#ffd040';
      if (x > 8 && x < W - 8 && y > 8 && y < H - 8) { // in view: a shrinking ring
        const r = 14 - ((this.time * 10) % 8);
        for (let k = 0; k < 24; k++) ctx.fillRect(Math.round(x + dm.cos(k / 24 * 6.283) * r), Math.round(y + dm.sin(k / 24 * 6.283) * r * 0.75), 1, 1);
        continue;
      }
      const a = dm.atan2(y - cy, x - cx), t = Math.min((W / 2 - 14) / Math.abs(dm.cos(a) || 1e-6), (H / 2 - 14) / Math.abs(dm.sin(a) || 1e-6));
      const ax = cx + dm.cos(a) * t, ay = cy + dm.sin(a) * t;
      for (let i = 0; i < 13; i++) for (let j = -i; j <= i; j++) { // a chunky arrowhead pointing outward
        const bx = ax + dm.cos(a) * (13 - i) * 1.1 - dm.sin(a) * j * 0.75, by = ay + dm.sin(a) * (13 - i) * 1.1 + dm.cos(a) * j * 0.75;
        ctx.fillStyle = Math.abs(j) === i ? C.ink : on ? '#ff3020' : '#ffd040'; ctx.fillRect(Math.round(bx), Math.round(by), 1, 1);
      }
    }
  }

  // A word of explanation the first time something new matters (once a game each, and only with hints on).
  told = new Set<string>();
  justInTime() {
    if (!this.hints) return;
    this.idleCash = this.prod.credits >= 2500 && !this.R.endless && !this.R.auto && this.spend === 'hand' && this.owns('barracks') ? this.idleCash + 1 : 0; // seconds money has sat piling up while you spend by hand (once there's somewhere to spend it: before that, the steps say what to build). Queuing a rifleman used to hush it while $16,000 sat there
    const tell = (k: string, line: string) => { if (this.told.has(k)) return false; this.told.add(k); this.bark = { who: 'Tip', line, t: 6 }; return true; };
    if ((this.territory.area.get(0) ?? 0) > 0 && this.owns('fieldCommand') && tell('border', 'The blue line is your border. Land inside it earns money. Build outward and it follows: buildings link to any of yours a few squares away.')) return;
    if (this.power.made > 0 && this.power.used >= this.power.made * 0.8 && tell('power', 'Power is getting tight. Build another generator before everything slows.')) return;
    if (this.idleCash > 15 && tell('cash', 'Money is piling up faster than you can click. Click SMART at the top right and a general spends it for you; the army stays yours.')) return;
  }

  // The starter checklist: the next few things to do, ticked off as you go.
  goals: [string, () => boolean, (() => [number, number] | null)?][] = [ // (with where it is, for the ones that are somewhere: the list points the way)
    ['BUILD A FIELD COMMAND (YOUR HEART)', () => this.owns('fieldCommand')],
    ['BUILD A GENERATOR', () => this.barred('generator', 0) || this.owns('generator')], // (WILD WEST: the Nations need neither)
    ['BUILD A SCRAPYARD (MONEY)', () => this.barred('scrapyard', 0) || this.owns('scrapyard')],
    ['CAPTURE A SITE WITH YOUR SOLDIERS', () => this.blds.some((b) => b.team === 0 && !!CAPTURE[b.type]), () => { // the nearest one still free
      const [hx, hy] = this.terrain.bases[0]; let best: Bld | null = null, bd = 1e9;
      for (const b of this.blds) if (b.team === 2 && CAPTURE[b.type] && b.dying < 0 && b.type !== 'uplink') { const d = dm.hypot(b.cx - hx, b.cy - hy); if (d < bd) { bd = d; best = b; } }
      return best ? [(best.cx + best.w / 2) * CELL, (best.cy + best.h / 2) * CELL] : null;
    }], // (first: the squad at the door can do it in the first minute, while the Barracks waits on money)
    ['BUILD A BARRACKS, TRAIN SOLDIERS', () => this.barred('barracks', 0) || this.owns('barracks') && this.units.some((u) => u.team === 0 && !u.def.vehicle)],
    ['BUILD A VEHICLE DEPOT', () => this.barred('depot', 0) || this.owns('depot')], // (a challenge may bar it)
    ['TAKE THE ORBITAL UPLINK', () => this.blds.some((b) => b.team === 0 && b.type === 'uplink' && Math.abs(b.cx - N / 2) < 3 && Math.abs(b.cy - N / 2) < 3), () => [(N / 2) * CELL, (N / 2) * CELL]],
  ];
  goalDone: boolean[] = [];
  drawGoals() {
    if (this.lesson) return; // the lesson does the guiding
    this.goals.forEach(([, check], i) => { if (!this.goalDone[i] && check()) { this.goalDone[i] = true; audio.click(); } });
    const open = this.goals.map((g, i) => [g[0], i] as [string, number]).filter(([, i]) => !this.goalDone[i]).slice(0, 3);
    // money piling up with nothing being made: say so, first
    if (this.idleCash > 15) { open.unshift(['MONEY PILING UP: CLICK SMART (TOP RIGHT)', -1]); this.glowAt(this.buttons.find((b) => b.id === 'spend:smart')); }
    if (!open.length) return;
    const ctx = this.ctx;
    if (this.phone) { // a phone: just the next step, one line, for 8 seconds when it's new; then only the radar's gold ring keeps it
      if (this.goalSeen !== open[0][0]) { this.goalSeen = open[0][0]; this.goalAt0 = performance.now(); }
      this.goalNote = '';
      if (this.banner) { this.goalAt0 = performance.now(); return; } // (one voice at a time: the battle's goal first, then the next step its full 8 seconds)
      if (performance.now() - this.goalAt0 > 8000) { const f = open.find(([, i]) => i >= 0 && this.goals[i][2]?.()); this.goalAt = f ? this.goals[f[1]][2]!() : null; return; }
      this.goalNote = open[0][0].replace('CLICK SMART (TOP RIGHT)', 'SMART, IN BUILD'); // (said in the news line, see drawNews)
    } else {
    const w = Math.max(...open.map(([l]) => textWidth(l))) + 26, h = 14 + open.length * 10;
    panel(ctx, 6, 6, w, h);
    text(ctx, 'NEXT STEPS', 12, 10, C.gold, 1, C.ink);
    open.forEach(([label], k) => { ctx.fillStyle = C.goldD; ctx.fillRect(12, 22 + k * 10, 3, 3); text(ctx, label, 19, 20 + k * 10, C.cream); });
    }
    // the first step that's somewhere gets pointed at: a gold arrow at the edge of the view, or a bouncing chevron over it
    const first = open.find(([, i]) => i >= 0 && this.goals[i][2]?.()), at = first ? this.goals[first[1]][2]!() : null;
    this.goalAt = at;
    if (!at || !first) return;
    this.pointAt(at, first[0].includes('UPLINK') ? 'UPLINK' : 'SITE');
  }
  // Point the way to a place: a chevron bobbing over it when it's in view, else a gold arrow at the edge of the view.
  arrows: { x: number; y: number; wx: number; wy: number; ww: number; at: [number, number] }[] = []; // the edge arrows drawn this frame: a click looks there, a right-click sends what's selected
  arrowHit() { const M = this.mouse; return this.arrows.find((r) => dm.hypot(M.hx - r.x, M.hy - r.y) < 14 || (M.hx > r.wx - 3 && M.hx < r.wx + r.ww + 3 && M.hy > r.wy - 3 && M.hy < r.wy + 10)) ?? null; }
  pointAt(at: [number, number], word: string) {
    const ctx = this.ctx, f = this.k / this.kH, W = this.FW - (this.phone ? MINI.s + 14 : SB), H = this.phone ? this.hudFloor : this.FH, [sx, sy] = toScreen(at[0], at[1]), x = (sx - Math.round(this.vx)) * f, y = (sy - Math.round(this.vy)) * f, glow = Math.floor(this.time * 3) % 2 ? C.gold : C.goldD;
    if (x > 20 && x < W - 20 && y > 30 && y < H - 20) { // in view: a chevron bobbing over it
      const by = Math.round(y - 26 - Math.abs(dm.sin(this.time * 4)) * 5);
      for (let i = 0; i < 6; i++) { ctx.fillStyle = C.ink; ctx.fillRect(Math.round(x) - 6 + i - 1, by + i - 1, 13 - i * 2 + 2, 3); }
      for (let i = 0; i < 6; i++) { ctx.fillStyle = glow; ctx.fillRect(Math.round(x) - 6 + i, by + i, 13 - i * 2, 1); }
      text(ctx, word, Math.round(x - textWidth(word) / 2), by - 9, C.gold, 1, C.ink);
      return;
    }
    const top = this.phone ? 26 : 0, cx = W / 2, cy = (top + H) / 2, a = dm.atan2(y - cy, x - cx), t = Math.min((W / 2 - 18) / Math.abs(dm.cos(a) || 1e-6), ((H - top) / 2 - 18) / Math.abs(dm.sin(a) || 1e-6)), ax = cx + dm.cos(a) * t, ay = cy + dm.sin(a) * t; // (a phone: below its top row, the news line's)
    for (let i = 0; i < 11; i++) for (let j = -i; j <= i; j++) { // a gold arrowhead at the edge, pointing the way
      const bx = ax + dm.cos(a) * (11 - i) * 1.1 - dm.sin(a) * j * 0.75, by2 = ay + dm.sin(a) * (11 - i) * 1.1 + dm.cos(a) * j * 0.75;
      ctx.fillStyle = Math.abs(j) === i ? C.ink : glow; ctx.fillRect(Math.round(bx), Math.round(by2), 1, 1);
    }
    const lx = Math.round(Math.max(4, Math.min(W - textWidth(word) - 4, ax - dm.cos(a) * 14 - textWidth(word) / 2))), ly = Math.round(Math.max(top + 4, Math.min(H - 10, ay - dm.sin(a) * 14 - 3)));
    text(ctx, word, lx, ly, C.gold, 1, C.ink);
    this.arrows.push({ x: ax, y: ay, wx: lx, wy: ly, ww: textWidth(word), at });
  }
  // oil you can build on: while a Derrick is being placed, every strike is pointed out (struck oil is easy to lose track of)
  oilSpots() { return this.terrain.oil.filter((o) => o.found && !o.tapped).map((o) => [(o.cx + 0.5) * CELL, (o.cy + 0.5) * CELL] as [number, number]); }
  drawOilPointers() { if (this.placing?.key === 'derrick') for (const at of this.oilSpots()) this.pointAt(at, 'OIL'); }
  // ---- learn to play ----
  // A guided first game: one thing to do at a time, said plainly, with what to click glowing gold (a card or button on
  // the panel, or a place on the map), moving on once it's done. The enemy waits until the end, then it's a normal game.
  lesson: { step: number; t: number; site?: Bld; foes?: Unit[] } | null = null;
  lessonSteps: { say: string; done: () => boolean; show?: () => { slot?: string; button?: string; tab?: string; at?: [number, number] } | null; start?: () => void }[] = [
    { say: 'WELCOME, COMMANDER. THIS TRUCK IS YOUR BUILDER: IT PUTS UP YOUR BUILDINGS. CLICK IT TO SELECT IT.', done: () => this.selected().some((u) => u.type === 'builder'), show: () => { const b = this.builders(0)[0]; return b ? { at: [b.x, b.y] } : null; } },
    { say: 'FIRST, YOUR HEADQUARTERS. CLICK COMMAND IN THE PANEL ON THE RIGHT.', done: () => this.placing?.key === 'fieldCommand' || this.mine('fieldCommand'), show: () => ({ slot: 'fieldCommand', tab: 'structure' }) },
    { say: 'NOW CLICK ON OPEN GROUND NEAR YOUR BUILDER TO PUT IT THERE. GREEN MEANS IT FITS; RED SAYS WHY NOT.', done: () => this.mine('fieldCommand') },
    { say: 'YOUR BUILDER IS PUTTING IT UP. BUILDINGS ARE PAID FOR AS THEY GO UP: YOUR MONEY IS AT THE TOP RIGHT.', done: () => this.owns('fieldCommand') },
    { say: 'BUILDINGS NEED POWER TO WORK. CLICK GENERATOR, THEN CLICK THE GROUND TO PLACE IT.', done: () => this.mine('generator'), show: () => ({ slot: 'generator', tab: 'structure' }) },
    { say: 'NOW MONEY. A SCRAPYARD COMES WITH A SALVAGER TRUCK THAT GATHERS SCRAP FROM THE GROUND AND SELLS IT. PLACE A SCRAPYARD.', done: () => this.mine('scrapyard'), show: () => ({ slot: 'scrapyard', tab: 'structure' }) },
    { say: 'A BARRACKS TRAINS SOLDIERS. PLACE ONE. (IT UNLOCKS ONCE THE GENERATOR IS FINISHED.)', done: () => this.mine('barracks'), show: () => ({ slot: 'barracks', tab: 'structure' }) },
    { say: 'WHEN THE BARRACKS IS UP, OPEN THE ARMY TAB AND CLICK RIFLEMAN THREE TIMES.', done: () => this.units.filter((u) => u.team === 0 && u.type === 'rifle').length + this.prod.queues.barracks.filter((j) => j.def.key === 'rifle').length >= 3, show: () => (this.buildTab === 'unit' || (this.selBld && this.prod.queues[this.selBld.type]) ? { slot: 'rifle' } : { tab: 'unit' }) },
    { say: 'YOUR SOLDIERS ARE ON THE WAY. NEW TROOPS GATHER INTO DIVISIONS ON THEIR OWN: SEE THE CARD ON THE RIGHT.', done: () => this.units.filter((u) => u.team === 0 && u.type === 'rifle').length >= 3 },
    { say: 'SELECT YOUR SOLDIERS: CLICK THEIR DIVISION CARD ON THE RIGHT, OR DRAG A BOX AROUND THEM.', done: () => this.selected().filter((u) => u.type === 'rifle').length >= 2, show: () => ({ button: 'div' + Math.max(0, this.divisions.findIndex((d) => d?.units.some((u) => u.type === 'rifle'))) }) },
    { say: 'SEE THE GOLD ARROW? THAT BUILDING CAN BE TAKEN. WITH YOUR SOLDIERS SELECTED, RIGHT-CLICK IT. (HOLD THE MOUSE OVER ANYTHING TO SEE WHAT IT DOES.)', done: () => this.lesson?.site?.team === 0,
      start: () => { const [hx, hy] = this.terrain.bases[0]; this.lesson!.site = this.blds.filter((b) => b.team === 2 && CAPTURE[b.type] && !CAPTURE[b.type].garrison && b.type !== 'uplink' && b.dying < 0).sort((a, b) => dm.hypot(a.cx - hx, a.cy - hy) - dm.hypot(b.cx - hx, b.cy - hy))[0]; },
      show: () => { const b = this.lesson?.site; return b ? { at: [(b.cx + b.w / 2) * CELL, (b.cy + b.h / 2) * CELL] } : null; } },
    { say: 'ENEMY SOLDIERS! THE BARRACKS IS SENDING 3 MORE RIFLEMEN. SELECT YOUR TROOPS AND RIGHT-CLICK AN ENEMY TO ATTACK IT.', done: () => !!this.lesson?.foes && this.lesson.foes.every((u) => !this.alive(u)),
      start: () => { const b = this.lesson!.site, [hx, hy] = this.terrain.bases[0], t = this.terrain; if (!b) { this.lesson!.foes = []; return; } for (let k = 0; k < 3; k++) this.prod.queues.barracks.push({ def: DEF.rifle, spent: 0 }); // (taking the building used up the soldiers who went in)
        const a = dm.atan2(b.cy - hy, b.cx - hx), foes: Unit[] = []; for (let k = 0; k < 2; k++) { let x = Math.round(b.cx + dm.cos(a) * 8 + k), y = Math.round(b.cy + dm.sin(a) * 8); for (let r = 0; r < 6 && !t.open(x, y, false); r++) x++; const f = this.addUnit('rifle', 1, (x + 0.5) * CELL, (y + 0.5) * CELL); f.hp = f.def.hp * 0.5; foes.push(f); } this.lesson!.foes = foes; }, // two, wounded: a first fight you win
      show: () => { const f = this.lesson?.foes?.filter((u) => this.alive(u)) ?? []; return f.length ? { at: [f[0].x, f[0].y] } : null; } },
    { say: 'WELL DONE: THAT IS THE GAME. BUILD, TRAIN, TAKE GROUND, FIGHT. THE ENEMY ON THE FAR SIDE OF THE MAP IS WAKING UP NOW. GOOD LUCK!', done: () => this.time - (this.lesson?.t ?? 0) > 12 },
  ];
  mine(k: string) { return this.blds.some((b) => b.team === 0 && b.type === k && b.dying < 0); } // placed (built or not)
  updateLesson() {
    const l = this.lesson!, step = this.lessonSteps[l.step];
    if (!step.done()) return;
    audio.click();
    if (l.step + 1 >= this.lessonSteps.length) { this.lesson = null; this.store('learned', '1'); return; } // (the front door stops suggesting it)
    l.step++; l.t = this.time;
    this.lessonSteps[l.step].start?.();
  }
  // the coach's card over the battlefield, and a gold glow on what to click
  drawLesson() {
    const l = this.lesson; if (!l) return;
    const ctx = this.ctx, step = this.lessonSteps[l.step], count = `${l.step + 1} OF ${this.lessonSteps.length}`;
    if (this.phone) { // a phone: a slim strip along the bottom, under the BUILD button, its words a phone's; none while the tray is open (its gold frame does the showing)
      if (!this.tray) {
        const say = `${l.step + 1}/${this.lessonSteps.length}  ` + PHONE_SAY.reduce((t, [a, b]) => t.replace(a, b), step.say), x = 3, full = this.FW - 52; // (which step, in gold, leading the words) (clear of the big button, bottom right)
        let w = full, lines = wrapTo(say, w - 16 - 44); if (this.hudFloor - (8 + lines.length * 10) - 2 < MINI.s + 8) { w = full - MINI.s; lines = wrapTo(say, w - 16 - 44); } // (too tall to pass under BUILD: beside it)
        const h = 8 + Math.max(2, lines.length) * 10, y = this.hudFloor - h - 2, skip = { id: 'skipLesson', x: x + w - 42, y: y + 2, w: 40, h: h - 4 > 22 ? 22 : h - 4, label: 'SKIP' };
        panel(ctx, x, y, w, h); ctx.fillStyle = C.gold; ctx.fillRect(x + 1, y + 1, 2, h - 2);
        lines.forEach((s, i) => text(ctx, s, x + 8, y + 5 + i * 10, C.cream)); text(ctx, say.slice(0, say.indexOf('  ')), x + 8, y + 5, C.gold);
        this.hudRects.push({ x, y, w, h }); // (a tap on the strip, SKIP included, is the strip's, not the battlefield's)
        this.buttons.push(skip); button(ctx, skip, false, false);
      }
    } else {
    const W = this.FW - SB, w = Math.min(300, W - 24), lines: string[] = []; let line = '';
    for (const word of step.say.split(' ')) { const t = line ? line + ' ' + word : word; if (textWidth(t) > w - 16) { lines.push(line); line = word; } else line = t; }
    if (line) lines.push(line);
    const h = 30 + lines.length * 10, x = Math.round((W - w) / 2), y = 8;
    panel(ctx, x, y, w, h); rivets(ctx, x, y, w, h);
    text(ctx, `LEARN TO PLAY  ${count}`, x + 8, y + 6, C.gold, 1, C.ink);
    lines.forEach((s, i) => text(ctx, s, x + 8, y + 19 + i * 10, C.cream));
    const skip = { id: 'skipLesson', x: x + w - 42, y: y + 4, w: 36, h: 11, label: 'SKIP' };
    this.buttons.push(skip); button(ctx, skip, this.mouse.x > skip.x && this.mouse.x < skip.x + skip.w && this.mouse.y > skip.y && this.mouse.y < skip.y + skip.h, false);
    }
    const show = step.show?.(); if (!show) return;
    const glow = (r?: { x: number; y: number; w: number; h: number }) => this.glowAt(r);
    const tabOpen = !show.tab || (this.phone ? this.tray === show.tab || (show.tab === 'unit' && this.tray === 'factory') : this.buildTab === show.tab || (show.tab === 'unit' && this.selBld && this.prod.queues[this.selBld.type]));
    if (show.tab && !tabOpen) glow(this.tabs.find((t) => t.id === show.tab) ?? this.tabs.find((t) => t.id === 'build')); // open the right tab first (a phone: BUILD, then its page)
    else if (show.slot) glow(this.slots.find((sl) => sl.def.key === show.slot));
    if (show.button) glow(this.buttons.find((b) => b.id === show.button));
    if (show.at) this.pointAt(show.at, 'HERE');
  }
  // a gold frame blinking round something on the panel: what to click (the lesson's steps, and SMART when money piles up)
  glowAt(r?: { x: number; y: number; w: number; h: number }) {
    if (!r) return; const ctx = this.ctx; ctx.fillStyle = Math.floor(this.time * 3) % 2 ? C.gold : C.goldD;
    for (const k of [-2, -1]) { ctx.fillRect(r.x + k, r.y + k, r.w - 2 * k, 1); ctx.fillRect(r.x + k, r.y + r.h - 1 - k, r.w - 2 * k, 1); ctx.fillRect(r.x + k, r.y + k, 1, r.h - 2 * k); ctx.fillRect(r.x + r.w - 1 - k, r.y + k, 1, r.h - 2 * k); }
  }
  idleCash = 0; // how long money has piled up while you spend by hand
  goalAt: [number, number] | null = null; // where the first step of the checklist is (marked on the radar too)

  // A card beside the build panel: what the item is called, what it costs, what it's for.
  hoverSlot: { d: BuildDef; y: number } | null = null;
  drawTooltip(d: BuildDef, right: number, y: number) {
    const ctx = this.ctx, w = 170, ok = this.available(d);
    const stats = d.key === 'line' ? 'PRICED BY LENGTH' : [`$${this.priceOf(d)}`, d.power && !this.nations(0) ? `POWER ${d.power > 0 ? '+' : ''}${d.power}` : '', d.time ? `${d.time}S` : 'INSTANT'].filter(Boolean).join('   ');
    const wrap = (str: string) => { const out: string[] = []; let line = ''; for (const word of str.split(' ')) { const t = line ? line + ' ' + word : word; if (textWidth(t) > w - 14) { out.push(line); line = word; } else line = t; } if (line) out.push(line); return out; };
    const role = wrap(this.role(d.key, 0)), need = ok ? [] : wrap(this.tipFor(d));
    const vs = this.vs(d.key, 0), strong = vs?.[0] ? wrap('STRONG VS: ' + vs[0]) : [], weak = vs?.[1] ? wrap('WEAK VS: ' + vs[1]) : [];
    const h = 26 + role.length * 9 + (strong.length + weak.length ? (strong.length + weak.length) * 9 + 4 : 0) + (need.length ? need.length * 9 + 4 : 0);
    const x = right - w, top = Math.max(2, Math.min(this.FH - h - 2, y));
    panel(ctx, x, top, w, h);
    text(ctx, d.name.toUpperCase(), x + 7, top + 5, C.gold, 1, C.ink);
    text(ctx, stats, x + 7, top + 15, C.cream);
    role.forEach((l, i) => text(ctx, l, x + 7, top + 26 + i * 9, C.muted));
    let ly = top + 30 + role.length * 9;
    strong.forEach((l) => { text(ctx, l, x + 7, ly, C.ok); ly += 9; });
    weak.forEach((l) => { text(ctx, l, x + 7, ly, '#e8826a'); ly += 9; });
    if (strong.length + weak.length) ly += 4;
    need.forEach((l) => { text(ctx, l, x + 7, ly, C.bad); ly += 9; });
  }

  // The middle screen: unit types in the selection (click one to keep only that type), or the
  // selected building's details, or a hint.
  chips: { type: string; x: number; y: number; w: number; h: number; all: boolean }[] = []; // all: a kind in your whole army (nothing selected), not in the selection
  drawInfo(x: number, y: number, w: number): number | void {
    const ctx = this.ctx, sel = this.selected();
    this.chips = [];
    const chipRow = (us: Unit[], cy: number, all: boolean) => { // the units by kind, biggest first, as many chips as fit (the last says how many more)
      const kinds = [...new Set(us.map((u) => u.type))].map((ty) => [ty, us.filter((u) => u.type === ty)] as [string, Unit[]]).sort((a, b) => b[1].length - a[1].length);
      const fit = Math.max(1, Math.floor((w + 2) / 32)), shown = kinds.length > fit ? kinds.slice(0, fit - 1) : kinds;
      shown.forEach(([ty, of], i) => {
        const cx = x + i * 32, n = of.length;
        this.chips.push({ type: ty, x: cx, y: cy, w: 30, h: 26, all });
        ctx.fillStyle = C.screenL; ctx.fillRect(cx, cy, 30, 26);
        this.drawIcon({ key: ty, kind: 'unit' } as BuildDef, cx, cy, 30, 22);
        bar(ctx, cx + 1, cy + 23, 28, of.reduce((s, u) => s + u.hp / u.def.hp, 0) / n);
        if (n > 1) text(ctx, String(n), cx + 30 - textWidth(String(n)) - 1, cy + 1, C.gold, 1, C.ink);
        const vets = of.filter((u) => u.rank).length; if (vets) { ctx.fillStyle = C.gold; ctx.fillRect(cx + 2, cy + 2, 3, 1); ctx.fillRect(cx + 3, cy + 3, 1, 1); } // a gold chevron: veterans among them
      });
      if (kinds.length > shown.length) { const more = `+${kinds.length - shown.length}`, cx = x + shown.length * 32; ctx.fillStyle = C.screenL; ctx.fillRect(cx, cy, 30, 26); text(ctx, more, cx + Math.round((30 - textWidth(more)) / 2), cy + 9, C.muted); }
    };
    if (sel.length === 1 && sel[0].team === 0 && (this.vs(sel[0].type, 0)?.[0] || this.vs(sel[0].type, 0)?.[1])) { // one unit: what it is, how it is, and what it's for
      const u = sel[0], [good, bad] = this.vs(u.type, 0)!;
      text(ctx, u.def.name.toUpperCase(), x, y, C.gold);
      for (let r = 0; r < u.rank; r++) { const cx = x + w - 5 - r * 7; ctx.fillStyle = C.gold; for (let k = 0; k < 3; k++) { ctx.fillRect(cx + k, y + 4 - k, 1, 1); ctx.fillRect(cx + 4 - k, y + 4 - k, 1, 1); } } // its rank: gold chevrons
      bar(ctx, x, y + 10, w, u.hp / u.def.hp);
      const fit = (s: string, room: number) => { let t = s; while (t && textWidth(t) > room) { const c = t.lastIndexOf(','); t = c > 0 ? t.slice(0, c) : t.slice(0, -1); } return t; };
      [['BEATS', good, C.ok], ['WEAK TO', bad, C.bad]].filter(([, s]) => s).forEach(([label, s, col], i) => { // (the hover card on the map has it all; this is the gist)
        const ly = y + 17 + i * 10, lw = textWidth(label) + 4;
        text(ctx, label, x, ly, col); text(ctx, fit(s, w - lw), x + lw, ly, C.cream);
      });
      return;
    }
    if (sel.length) {
      const vets = sel.filter((u) => u.rank).length;
      text(ctx, sel.length === 1 ? sel[0].def.name.toUpperCase() : `${sel.length} UNITS`, x, y, C.gold);
      if (vets) { const v = `${vets} VETERAN${vets > 1 ? 'S' : ''}`; text(ctx, v, x + w - textWidth(v), y, C.goldD); }
      chipRow(sel, y + 11, false);
      return;
    }
    const b = this.selBld;
    if (b) {
      const pw = this.nations(b.team) ? 0 : b.pw ?? POWER[b.type] ?? 0, q = b.camp ? undefined : this.prod.queues[b.type]; // (WILD WEST: the Nations use no power: no power line)
      text(ctx, b.name.toUpperCase(), x, y, C.gold);
      if (b.max > 0) bar(ctx, x, y + 10, w, b.hp / b.max);
      text(ctx, b.camp ? (b.camp === 'packing' ? 'PACKING UP ' : 'SETTING UP ') + Math.round((b.camp === 'packing' ? 1 - b.rise : b.rise) * 100) + '%' : b.rise < 1 ? 'UNDER CONSTRUCTION' : pw ? `POWER ${pw > 0 ? '+' : ''}${pw}` : CAPTURE[b.type]?.garrison ? `${b.garrison} INSIDE` : '', x, y + 15, pw > 0 ? C.ok : C.cream);
      const ready = CHARGE[b.type] && (b.timer ?? 0) >= CHARGE[b.type], herd = b.type === 'empCannon' && this.nations(0), special = CHARGE[b.type] && b.team === 0 ? (ready ? (herd ? 'READY: RIGHT-CLICK A SPOT' : 'READY: RIGHT-CLICK A TARGET') : herd ? `HERD GATHERING ${Math.floor(((b.timer ?? 0) / CHARGE[b.type]) * 100)}%` : `${b.type === 'empCannon' ? 'PULSE' : 'STRIKE'} ${Math.floor(((b.timer ?? 0) / CHARGE[b.type]) * 100)}% CHARGED`)
        : b.type === 'flakTower' && this.onRadar(b.team, ...this.posOf(b)) ? (b.ammo ? 'INTERCEPTOR READY' : 'INTERCEPTOR RELOADING') : '';
      if (special && b.rise >= 1) { text(ctx, special, x, y + 25, ready ? C.bad : C.ok); return 32; }
      const mine = q && this.lineQueue(b.type), head = mine?.[0], info = mine ? (head ? `${head.def.name.toUpperCase()} ${head === q[0] ? Math.floor(this.prod.progress(head) * 100) + '%' : 'WAITING'}  +${mine.length - 1}` : this.phone ? (this.tray === 'factory' ? '' : 'BUILD: CHOOSE UNITS') : 'CHOOSE UNITS BELOW') : b.type === 'scrapyard' ? 'SALVAGERS UNLOAD HERE' : '';
      text(ctx, info, x, y + 25, C.cream);
      if (q) text(ctx, 'RIGHT-CLICK MAP: RALLY POINT', x, info ? y + 34 : y + 25, C.muted); // (moving up into an empty line)
      return q && info ? 41 : q || info ? 32 : 22; // (how tall it came out: a phone's card fits it)
    }
    if (this.hoverBld && CAPTURE[this.hoverBld.type]) {
      const hb = this.hoverBld, c = CAPTURE[hb.type];
      text(ctx, c.name.toUpperCase(), x, y, C.gold);
      text(ctx, hb.team === 0 ? 'YOURS' : hb.team === 2 ? 'NEUTRAL' : this.hostile(0, hb.team) ? 'ENEMY' : 'ALLY', x, y + 10, C.cream);
      text(ctx, 'SEND INFANTRY IN', x, y + 22, C.muted);
      if (!c.garrison) text(ctx, 'HELD, IT CLAIMS LAND', x, y + 32, C.muted);
      return;
    }
    const army = this.army();
    if (army.length) {
      text(ctx, `YOUR ARMY ${army.length}`, x, y, C.cream);
      const say = 'CLICK A KIND TO PICK'; if (textWidth(`YOUR ARMY ${army.length}`) + 8 + textWidth(say) <= w) text(ctx, say, x + w - textWidth(say), y, C.muted);
      chipRow(army, y + 11, true);
      return;
    }
    text(ctx, 'NOTHING SELECTED', x, y, C.muted);
    text(ctx, 'DRAG OVER UNITS, OR', x, y + 14, C.muted);
    text(ctx, 'CLICK A BUILDING.', x, y + 24, C.muted);
  }

  okBefore: Set<string> | null = null; unlockT: Record<string, number> = {};
  fresh(d: BuildDef) { return this.time - (this.unlockT[d.key] ?? -99) < 8; } // unlocked in the last few seconds
  // One build button: the item's picture, price, progress, and lock if it isn't available yet.
  drawSlot(d: BuildDef, sx: number, sy: number, w: number, h: number, hot: boolean) {
    const ctx = this.ctx, p = this.prod, ok = this.available(d);
    inset(ctx, sx, sy, w, h, hot && ok ? '#2a3824' : '#18201a');
    ctx.save(); ctx.beginPath(); ctx.rect(sx + 1, sy + 1, w - 2, h - 2); ctx.clip();
    this.drawIcon(d, sx + 1, sy + 4, w - 2, h - 12);
    const line = d.kind === 'structure' ? [] : this.lineQueue(d.from!), job = line.find((j) => j.def === d);
    const f = job && job === p.queues[d.from!][0] ? p.progress(job) : 0; // (only the head of the line is being worked on)
    if (job) { ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(sx + 1, sy + 1, w - 2, Math.round((h - 2) * (1 - f))); }
    if (!ok) { ctx.fillStyle = 'rgba(10,10,12,0.6)'; ctx.fillRect(sx + 1, sy + 1, w - 2, h - 2); }
    ctx.restore();
    ctx.fillStyle = 'rgba(8,8,10,0.75)'; ctx.fillRect(sx + 1, sy + h - 9, w - 2, 8);
    if (this.placing === d) { if (Math.floor(this.time * 3) % 2) text(ctx, 'PLACE', sx + Math.round((w - textWidth('PLACE')) / 2), sy + h - 8, C.gold); }
    else { const [long, short] = this.short(d.key) ?? [d.name.toUpperCase(), d.name.toUpperCase().split(' ')[0].slice(0, 6)], name = textWidth(long) <= w - 2 ? long : short; text(ctx, name, sx + Math.round((w - textWidth(name)) / 2), sy + h - 8, ok ? C.cream : C.muted); }
    const price = d.key === 'line' ? 'DRAG' : d.cost >= 10000 ? `$${Math.round(this.priceOf(d) / 1000)}K` : '$' + this.priceOf(d); // the price up top, on a dark tab so it reads over any picture
    ctx.fillStyle = 'rgba(8,8,10,0.75)'; ctx.fillRect(sx + 1, sy + 1, textWidth(price) + 3, 9);
    text(ctx, price, sx + 2, sy + 2, ok ? C.gold : C.muted);
    const count = line.filter((j) => j.def === d).length;
    if (count) text(ctx, String(count), sx + w - 7, sy + 2, C.gold, 1, C.ink);
    if (!ok && textWidth(price) + 14 <= w) { // a little padlock (where it clears the price: the dimmed card says it anyway)
      const lx = sx + w - 8, ly = sy + 3;
      ctx.fillStyle = C.ink; ctx.fillRect(lx - 1, ly - 1, 7, 9);
      ctx.fillStyle = C.muted; ctx.fillRect(lx + 1, ly, 3, 1); ctx.fillRect(lx, ly + 1, 1, 2); ctx.fillRect(lx + 4, ly + 1, 1, 2); ctx.fillRect(lx, ly + 3, 5, 4);
      ctx.fillStyle = C.ink; ctx.fillRect(lx + 2, ly + 4, 1, 2);
    }
    if (ok && this.fresh(d) && Math.floor(this.time * 3) % 2) { // just unlocked: a blinking gold frame
      ctx.fillStyle = C.gold; ctx.fillRect(sx, sy, w, 1); ctx.fillRect(sx, sy + h - 1, w, 1); ctx.fillRect(sx, sy, 1, h); ctx.fillRect(sx + w - 1, sy, 1, h);
    }
    if (hot) this.hoverSlot = { d, y: sy };
  }

  // Draw an item's picture centred in a box, using the visible part of its sprite.
  iconParts(d: BuildDef): Sprite[] { return d.kind === 'structure' ? [this.icons[d.key === 'line' ? 'guardTower' : d.key]] : (() => { const look = this.looks[d.key + '0']; return look ? [facing(look.body, Math.PI * 0.25), ...(look.turret ? [facing(look.turret, Math.PI * 0.25)] : [])] : []; })(); }
  drawIcon(d: BuildDef, x: number, y: number, w: number, h: number) {
    const ctx = this.ctx, parts = this.iconParts(d);
    if (!parts.length || !parts[0]) return;
    const bx = trimBox(parts[0]);
    const ox = Math.round(x + w / 2 - (bx.x + bx.w / 2)), oy = Math.round(y + h / 2 - (bx.y + bx.h / 2));
    ctx.drawImage(parts[0].img, ox, oy);
    if (parts[1]) { // a turret sits on its body at the same anchor offset the game uses
      const look = this.looks[d.key + '0'], df = look.def, at = df.turretAt!, ax = at[0] - df.bodyPivot[0], az = at[2] - df.bodyPivot[2], a = Math.PI * 0.25;
      const tx = ox + parts[0].ax + ax * dm.cos(a) - az * dm.sin(a), tyy = oy + parts[0].ay + ax * dm.sin(a) + az * dm.cos(a) - (at[1] - df.bodyPivot[1]);
      ctx.drawImage(parts[1].img, Math.round(tx - parts[1].ax), Math.round(tyy - parts[1].ay));
    }
  }

  // Unit chatter and tooltips: a caption at the bottom left of the battlefield.
  drawCaption() {
    if (this.bark.t <= 0) return;
    const ctx = this.ctx, who = this.bark.who.toUpperCase() + ': ', line = this.bark.line.toUpperCase();
    if (this.phone) return; // (a phone says it in its one news line: see drawNews)
    const w = Math.min(this.FW - SB - 12, textWidth(who + line) + 12), y = this.FH - 18;
    panel(ctx, 6, y, w, 13);
    ctx.save(); ctx.beginPath(); ctx.rect(7, y, w - 2, 13); ctx.clip();
    text(ctx, who, 12, y + 3, C.gold); text(ctx, line, 12 + textWidth(who), y + 3, C.cream);
    ctx.restore();
  }

  owns(key: string, team = 0) { return this.blds.some((b) => b.team === team && b.type === key && b.rise >= 1 && b.dying < 0); }
  costOf(type: string, team = 0) { return this.catalog(team)[type]?.cost ?? 0; }
  priceOf(d: BuildDef, team = 0) { return Math.round(d.cost * (d.kind === 'structure' && this.nations(team) ? LODGE_COST : 1)); } // what it costs this side (WILD WEST: lodges are cheaper)
  builders(team: number) { return this.units.filter((u) => u.team === team && u.type === 'builder'); }
  available(d: BuildDef) {
    if (this.barred(d.key, 0)) return false;
    if (d.kind === 'structure' && !(this.frame ? this.frame.builder : this.builders(0).length)) return false;
    if (d.key === 'derrick') return this.terrain.oil.some((o) => o.found && !o.tapped);
    return (!!this.R.unlock || this.needsOf(d.key, 0).every((n) => this.owns(n))) && (d.kind === 'structure' || this.owns(d.from!)); // (SANDBOX: no unlocking)
  }
  tipFor(d: BuildDef) {
    if (d.kind === 'structure' && !this.builders(0).length) return 'NEEDS A BUILDER: TRAIN ONE AT THE FIELD COMMAND';
    if (d.key === 'derrick' && !this.available(d)) return 'STRIKE OIL FIRST: ROAM THE MAP WITH VEHICLES';
    if (d.key === 'derrick' && this.available(d)) return '$1200  SMALL SEEP: +100 POWER, $5/S.  BIG STRIKE: +200, $10/S';
    const extra: Record<string, string> = {
      line: 'DRAG ALONG YOUR BORDER: JUST ENOUGH TOWERS TO COVER IT, SANDBAGS BETWEEN, GAPS AT ROADS. LET GO AND YOUR BUILDERS PUT IT UP',
      wall: '$30 A BLOCK. DRAG TO PLAN A LINE, LET GO AND YOUR BUILDERS LAY IT. RIGHT-CLICK TO STOP',
      reactor: '$2400  POWER +400. DEVASTATING BLAST IF DESTROYED',
      workshop: '$1000  POWER -20  UNLOCKS HEAVY WEAPONS',
    };
    if (extra[d.key] && this.available(d)) return extra[d.key];
    if (!this.available(d)) return 'NEEDS ' + [...(d.kind === 'unit' ? [d.from!] : []), ...this.needsOf(d.key, 0)].filter((n) => !this.owns(n)).map((n) => DEF[n].name.toUpperCase()).join(', ');
    const pw = d.power && !this.nations(0) ? `  POWER ${d.power > 0 ? '+' : ''}${d.power}` : '';
    return `$${this.priceOf(d)}${pw}  ${d.kind === 'structure' ? 'CLICK, THEN PLACE: A BUILDER PUTS IT UP' : 'CLICK TO TRAIN, RIGHT-CLICK REMOVES'}`;
  }

  buildClick(d: BuildDef, btn: number) {
    const p = this.prod;
    audio.click(); this.trayNote = d;
    if (d.kind === 'structure') {
      this.planFrom = null; // a fresh pick starts a fresh drag (a drag begun before Escape or a right-click laid sites from that old press to the panel)
      if (btn === 2 || this.placing === d) { this.placing = null; return; } // (picking it again puts it away: a finger has no right button)
      if (this.available(d)) { this.placing = d; if (this.phone) { this.tray = null; this.aimAt = d.key === 'wall' || d.key === 'line' ? null : this.groundAt(this.vx + this.worldW() / 2, this.vy + this.FH / 2); } } // (a phone's ghost starts mid-screen, BUILD and CANCEL under it) // put the foundation down; a builder does the rest (a phone's tray tucks away to show the ground)
      else this.bark = { who: d.name, line: this.tipFor(d), t: 3 };
      return;
    }
    const at = this.ownLine(d.from!) ? this.selBld! : undefined;
    if (btn === 2) { p.dequeue(d.from!, d, at); return; }
    if (this.available(d) && this.lineQueue(d.from!).length < 6) p.queues[d.from!].push({ def: d, spent: 0, at: this.selBld?.team === 0 && this.selBld.type === d.from ? this.selBld : undefined }); // ordered from a selected factory: it comes out of that one
  }
  // A selected factory with others of its kind shows (and adds to, and takes from) only what was ordered from it. Each kind
  // is still one line that all its factories work on together, head of the queue first; this is only what each one shows.
  ownLine(from: string) { const b = this.selBld; return !!b && b.team === 0 && b.type === from && this.blds.some((o) => o !== b && o.team === 0 && o.type === from && o.dying < 0); }
  lineQueue(from: string): Job[] { const q = this.prod.queues[from] ?? []; return this.ownLine(from) ? q.filter((j) => j.at === this.selBld) : q; }

  // ---- economy: production, power, placing structures, salvaging ----
  updateEconomy(dt: number) {
    for (const team of this.sides) {
      const was = this.powers[team], pw = (this.powers[team] = { made: 0, used: 0 });
      for (const b of this.blds) {
        if (b.team !== team || b.rise < 1 || b.dying >= 0 || this.nations(team)) continue; // (WILD WEST: the Nations make and use none)
        const v = b.pw ?? POWER[b.type] ?? 0;
        if (v > 0) pw.made += v * (this.territory.linked.has(b) ? 1 : 0.5); // a plant cut off from the network makes half
        else pw.used -= v;
      }
      if (team === 0 && pw.used > pw.made && was.used <= was.made) audio.fx('powerdown');
      const speed = this.powerEff(team) * (team === 0 ? this.R.build ?? 1 : 1);
      for (const job of this.out.has(team) ? [] : this.prods[team].tick(dt, speed, (k) => this.blds.reduce((n, b) => n + (b.team === team && b.type === k && b.rise >= 1 && b.dying < 0 ? this.link(b) : 0), 0))) { // a cut-off factory works at half speed
        const d = job.def, at = job.at as Bld | undefined, fs = this.blds.filter((b) => b.team === team && b.type === d.from && b.rise >= 1 && b.dying < 0);
        const f = at && fs.includes(at) ? at : (d.key === 'builder' && this.neediest(team, fs)) || fs[(Math.random() * fs.length) | 0]; // out of the factory it was ordered from (a selected one), else any of yours (a builder: where work waits for one)
        if (!f) continue;
        this.turnOut(d, team, f);
      }
    }
    this.prospect(dt);
    const was = this.prods.map((p) => p.credits); // (what the enemy earns below is multiplied in a hard mode)
    for (const team of this.sides) if (this.owns('fieldCommand', team)) this.prods[team].credits += dt * 4; // a small allowance from HQ, so nobody stalls for good
    for (const [team, sq] of this.territory.area) this.prods[team].credits += dt * Math.max(0, sq - (this.raided.get(team) ?? 0)) * this.landRate(team); // the land pays, except where enemy soldiers stand
    if ((this.dangerT -= dt) <= 0) { this.dangerT = 5; this.markDanger(); }
    for (const b of this.blds) if (b.type === 'townHall' && b.team !== 2 && this.blds.some((o) => o.team === b.team && o.max > 0 && o.dying < 0 && o.type !== 'wall')) this.prods[b.team].credits += dt * 5 * (this.territory.linked.has(b) ? 2 : 1); // town trade: double once linked
    for (const b of this.blds) if (b.type === 'fuelDepot' && b.team !== 2 && this.blds.some((o) => o.team === b.team && o.max > 0 && o.dying < 0 && o.type !== 'wall')) this.prods[b.team].credits += dt * 8 * (this.territory.linked.has(b) ? 2 : 1); // captured fuel sells: double once linked
    for (const b of this.blds) if (b.type === 'derrick' && b.rise >= 1 && b.dying < 0 && b.team !== 2) this.prods[b.team].credits += dt * (b.pw === 200 ? 10 : 5) * this.link(b); // oil sells: $5 a second, $10 on a big strike (half if cut off)
    if (this.R.earn) for (const team of this.sides) if (this.hostile(0, team)) this.prods[team].credits += (this.prods[team].credits - was[team]) * (this.R.earn - 1);
    if (!this.R.endless) this.stats.earned += this.prods[0].credits - was[0]; // (what your land, towns and oil paid)
    if (this.R.endless) this.prods[0].credits = Math.max(this.prods[0].credits, 1e6);
    this.updateConstruction(dt);
    if ((this.helpT -= dt) <= 0) { this.helpT = 0.5; this.builderHelp(); }
  }

  // Where a side's reinforcements arrive (AUTOPILOT's call-in): its captured site closest to the enemy, else its Field Command
  isPost(b: Bld) { return !!CAPTURE[b.type] && b.type !== 'bunker' && b.dying < 0; }
  hq(team: number) { return this.blds.find((b) => b.team === team && b.type === 'fieldCommand' && b.dying < 0); }
  forwardSite(team: number) {
    const foe = this.hq(team === 0 ? 1 : 0), home = this.hq(team); if (!foe || !home) return home;
    const far = (b: Bld) => this.reach(...this.posOf(foe), b);
    return this.blds.filter((b) => b.team === team && this.isPost(b)).reduce((best, b) => (far(b) < far(best) ? b : best), home);
  }
  points = [0, 0, 0, 0, 0, 0]; // each side's points from kills, for call-ins

  // ---- turning points: a prize drop every four minutes ----
  // Announced 45 seconds ahead to everyone, at a spot about as far from every base as any (not the citadel, which has its own
  // prize): crates and abandoned war machines (two tanks, then four tanks, then a Colossus, round again), first come
  // first served. A fight nobody can ignore, every few minutes, wherever it lands.
  prize: { x: number; y: number; at: number } | null = null; prizeT = 240; prizeN = 0;
  prizeTick() {
    const now = this.stats.time;
    if (this.claims.length && Math.floor(now) % 5 === 0) this.claims = this.claims.filter((c) => this.claimLeft(c) > 0); // (a claim worked out loses its stakes)
    if (!this.prize && now >= this.prizeT) {
      const t = this.terrain, bases = this.sides.map((s) => t.bases[this.baseOf(s)]), apart = Math.max(...bases.flatMap(([ax, ay]) => bases.map(([bx, by]) => dm.hypot(ax - bx, ay - by))));
      let best: [number, number] | null = null, bs = 1e9;
      for (let k = 0; k < 500; k++) {
        const x = 8 + Math.floor(Math.random() * (N - 16)), y = 8 + Math.floor(Math.random() * (N - 16));
        if (dm.hypot(x - N / 2, y - N / 2) < 22 || !t.open(x, y, false) || t.type[t.idx(x, y)] > T.DIRT) continue;
        const ds = bases.map(([bx, by]) => dm.hypot(bx - x, by - y)), near = Math.min(...ds);
        if (near < 30 || Math.max(...ds) > apart * 0.62) continue; // (fair, and somewhere the armies go: the far corners are fair too, but nobody drives out there)
        const score = Math.max(...ds) - near + Math.random() * 4; // as fair as it gets, give or take
        if (score < bs) { bs = score; best = [x, y]; }
      }
      this.prizeT = now + 240;
      if (!best) return;
      this.prize = { x: (best[0] + 0.5) * CELL, y: (best[1] + 0.5) * CELL, at: now + 45 };
      if (WEST) { // WILD WEST: a gold rush instead
        this.warn('Gold struck! A rush is on: strongboxes for whoever gets there first, and a claim worth holding.', [this.prize.x, this.prize.y]);
        this.banner = { title: 'GOLD RUSH!', sub: 'STRONGBOXES AND A RICH CLAIM FOR WHOEVER GETS THERE  (CLICK ALERT TO VIEW)', t: 4, c: C.gold };
      } else {
        this.warn('A supply drop lands in 45 seconds: crates and war machines, first come first served!', [this.prize.x, this.prize.y]);
        this.banner = { title: 'SUPPLY DROP INCOMING', sub: 'MACHINES AND CRATES FOR WHOEVER GETS THERE FIRST  (CLICK ALERT TO VIEW)', t: 4, c: C.gold };
      }
    }
    const p = this.prize; if (!p || now < p.at) return;
    if (WEST) { this.strikeGold(p.x, p.y, GOLD_STRIKE[this.prizeN++ % GOLD_STRIKE.length]); this.prize = null; return; }
    const kinds = [['tank', 'tank'], ['tank', 'tank', 'tank', 'tank'], ['colossus']][this.prizeN++ % 3];
    kinds.forEach((k, i) => { const u = this.addUnit(k, 2, p.x + (i - (kinds.length - 1) / 2) * 1.6 * CELL, p.y); u.hp = u.def.hp * 0.4; u.heading = u.tHead = Math.random() * TAU; });
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; this.crates.push({ x: p.x + dm.cos(a) * 3 * CELL, y: p.y + dm.sin(a) * 3 * CELL }); }
    const [sx, sy] = this.scr(p); this.quake(0.5, sx, sy); audio.explosion(p.x, p.y, 1);
    this.prize = null;
  }

  // WILD WEST: the gold rush lands. Four strongboxes for the first to reach them, and a fresh claim: gold in the ground round
  // the spot (worth more each rush) for any side's prospectors to dig out, staked and glittering until it's worked out.
  claims: { x: number; y: number }[] = [];
  strikeGold(x: number, y: number, worth: number) {
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; this.crates.push({ x: x + dm.cos(a) * 3 * CELL, y: y + dm.sin(a) * 3 * CELL }); }
    this.leaveScrap(x, y, worth, CLAIM_R);
    this.claims.push({ x, y });
    audio.fx('crate', x, y);
    const [sx, sy] = this.scr({ x, y }); for (let i = 0; i < 30; i++) this.puffs.push({ x: sx + (fx() - 0.5) * 30, y: sy - 4, vx: (fx() - 0.5) * 30, vy: -10 - fx() * 20, t: 0, life: 1.2, c: fx() < 0.5 ? '#ffd040' : '#fff0a0', s: 1, g: 30 });
  }
  claimLeft(c: { x: number; y: number }) { const t = this.terrain, cx = t.cellOf(c.x), cy = t.cellOf(c.y); let n = 0; for (let y = cy - CLAIM_R; y <= cy + CLAIM_R; y++) for (let x = cx - CLAIM_R; x <= cx + CLAIM_R; x++) if (t.inside(x, y) && t.scrap[t.idx(x, y)] > 0) n++; return n; }

  // ---- WILD WEST: the railroad ----
  // One straight line of track across the map from edge to edge, laid where it crosses the least water and rough
  // ground and keeps clear of the towns, sites, bases and the citadel (worked out from the map alone, so every game on
  // a map lays it the same). Nobody may build on it. Now and then a train steams across (looks only: it passes through
  // whatever's on the line, like a ghost, rather than decide anything).
  rail: { x0: number; y0: number; dx: number; dy: number; len: number; cells: Set<number> } | null = null;
  railroad() {
    if (this.rail) return this.rail;
    const t = this.terrain, C0 = N / 2, TOWN = 9, BY = 15, keep: [number, number, number][] = [...t.villages.map(([x, y]) => [x, y, TOWN] as [number, number, number]), ...t.sites.map((st) => [st.cx + st.w / 2, st.cy + st.h / 2, 4] as [number, number, number]), ...t.bases.map(([x, y]) => [x, y, 14] as [number, number, number]), [C0, C0, t.island + 6]];
    let best: { x0: number; y0: number; dx: number; dy: number; len: number; score: number } | null = null;
    // the lines tried: straight across at random, and past each pair of towns, just to one side of their houses
    const tries: [number, number, number, number][] = Array.from({ length: 160 }, (_, k) => { const a = hash3(k, 71, N) * Math.PI, off = (hash3(k, 72, N) - 0.5) * N * 0.6; return [dm.cos(a), dm.sin(a), C0 - dm.sin(a) * off, C0 + dm.cos(a) * off]; });
    t.villages.forEach(([ax, ay], i) => t.villages.slice(i + 1).forEach(([bx, by]) => { const d = dm.hypot(bx - ax, by - ay) || 1, dx = (bx - ax) / d, dy = (by - ay) / d; for (const side of [-1, 1]) tries.push([dx, dy, ax - dy * side * (TOWN + 2), ay + dx * side * (TOWN + 2)]); }));
    for (const [dx, dy, cx, cy] of tries) {
      if (!t.inside(Math.floor(cx), Math.floor(cy))) continue;
      let back = 0, fwd = 0; while (t.inside(Math.floor(cx - dx * (back + 1)), Math.floor(cy - dy * (back + 1)))) back++; while (t.inside(Math.floor(cx + dx * (fwd + 1)), Math.floor(cy + dy * (fwd + 1)))) fwd++;
      const len = back + fwd; if (len < N * 0.45) continue;
      const near = keep.filter(([kx, ky, kr]) => Math.abs((kx - cx) * dy - (ky - cy) * dx) < kr + 1); // (only what's near the line can be near a point on it: a square to spare for rounding)
      let score = 0, lastE = -1;
      for (let s2 = 0; s2 <= len; s2 += 0.5) {
        const x = cx + dx * (s2 - back), y = cy + dy * (s2 - back), i = t.idx(Math.floor(x), Math.floor(y)), ty = t.type[i];
        if (ty === T.WATER) score += 3; else if (ty === T.ROCK) score += 40; if (t.elev[i] !== lastE && lastE >= 0) score += 8; lastE = t.elev[i];
        for (const [kx, ky, kr] of near) if (dm.hypot(x - kx, y - ky) < kr) score += 25;
      }
      const townD = t.villages.map(([vx, vy]) => { const s2 = Math.max(-back, Math.min(fwd, (vx - cx) * dx + (vy - cy) * dy)); return dm.hypot(vx - cx - dx * s2, vy - cy - dy * s2); }); // (how close it comes to each town)
      score -= townD.filter((d) => d >= TOWN && d < BY).length * 400; // a frontier railroad runs by the towns (they grew up round its stations), just clear of their houses
      score /= len;
      if (!best || score < best.score) best = { x0: (cx - dx * back) * CELL, y0: (cy - dy * back) * CELL, dx, dy, len: len * CELL, score };
    }
    const cells = new Set<number>();
    if (best) for (let s2 = 0; s2 <= best.len; s2 += CELL / 3) { const x = best.x0 + best.dx * s2, y = best.y0 + best.dy * s2; cells.add(t.idx(t.cellOf(x), t.cellOf(y))); }
    this.rail = best ? { ...best, cells } : { x0: 0, y0: 0, dx: 1, dy: 0, len: 0, cells };
    return this.rail;
  }
  trainAt = 40; // when the next train sets off (in the view's own time: it's looks only)

  // Harm with no side behind it (fire, a stampede): nobody earns for it and nobody bears a grudge
  storm(t: Unit | Bld, amt: number, by: string) { // by: what did it (fire, a stampede), for the news
    if (!this.alive(t) || amt <= 0) return;
    t.hp -= amt;
    if (this.isUnit(t)) { t.flashAt = this.time; if (t.riders.length) for (const r of [...t.riders]) this.dismount(r); if (t.hp <= 0) this.killUnit(t); }
    else if (t.hp <= 0 && t.dying < 0) { t.dying = 0; t.hp = 0; if (t === this.selBld) this.selBld = null; this.bark = { who: t.team === 0 ? 'Base' : 'Field report', line: t.team === 0 ? `The ${by} took our ${t.name}!` : `The ${by} took a ${t.name}.`, t: 3 }; }
  }

  // WILD WEST: a stampede: the Nations' great strike. The herd thunders from their Stampede Grounds down to the mark and on
  // past it, trampling everyone in its path, friend or foe (as a strike from the sky would), and battering buildings; a wall,
  // a tower, a redoubt or a Field Command in its way breaks it there (that's the answer to it). Nobody earns for it.
  stampedes: { team: number; x0: number; y0: number; dx: number; dy: number; len: number; s: number; kills?: number; hit?: number; broke?: string }[] = []; // (kills, hit, broke: what it did, told when it's over)
  stampedeTick(dt: number) {
    for (const m of this.stampedes) {
      m.s += STAMPEDE_SPEED * dt;
      const x = m.x0 + m.dx * m.s, y = m.y0 + m.dy * m.s;
      if (m.s < 2 * CELL) continue; // (still leaving its own grounds)
      this.near(x, y, STAMPEDE_R + 30, (u) => { if (!u.def.air && dm.hypot(u.x - x, u.y - y) - u.def.radius < STAMPEDE_R) { const was = u.hp > 0; this.storm(u, dt * (u.type === 'colossus' ? 400 : u.def.vehicle ? 700 : 500), 'stampede'); if (was && u.hp <= 0 && this.hostile(m.team, u.team)) m.kills = (m.kills ?? 0) + 1; } });
      const wall = this.blds.find((b) => b.max > 0 && b.dying < 0 && b.rise >= 1 && b.team !== m.team && this.reach(x, y, b) < STAMPEDE_R * 0.6 && BREAKS_STAMPEDE.has(b.type));
      for (const b of this.blds) if (b.max > 0 && b.dying < 0 && b.rise >= 1 && b.team !== m.team && this.reach(x, y, b) < STAMPEDE_R * 0.7) { if (b.hp >= b.max && this.hostile(m.team, b.team)) m.hit = (m.hit ?? 0) + 1; this.storm(b, dt * b.max * 0.5, 'stampede'); }
      if (wall) { m.broke = wall.name; m.s = m.len + 1; const [sx, sy] = this.scr({ x, y }); this.quake(0.4, sx, sy); } // broken against it
      if ((this.stampedeFx -= dt) <= 0) { this.stampedeFx = 0.25; this.knockTrees(x, y, STAMPEDE_R); const [sx, sy] = this.scr({ x, y }); this.quake(0.25, sx, sy); }
    }
    for (const m of this.stampedes) if (m.s > m.len && m.team === 0) { // over: what it did, so it never seems to have done nothing
      const n = m.kills ?? 0, did = `${n ? n + ' trampled' : 'Nobody trampled'}${m.hit ? `, ${m.hit} building${m.hit > 1 ? 's' : ''} battered` : ''}.`;
      this.bark = { who: 'Field report', line: m.broke ? `The herd broke on their ${m.broke}. ${did}` : `The herd ran its course. ${did}`, t: 5 };
    }
    this.stampedes = this.stampedes.filter((m) => m.s <= m.len);
  }
  // Where a stampede from these grounds toward this spot would run, and where it would break (on a barricade, tower, redoubt
  // or Field Command of theirs that you know of): shown while you aim it.
  stampedeTrack(b: Bld, tx: number, ty: number) {
    const sx = (b.cx + 1) * CELL, sy = (b.cy + 1) * CELL, d = dm.hypot(tx - sx, ty - sy) || 1, dx = (tx - sx) / d, dy = (ty - sy) / d, len = d + STAMPEDE_RUN * CELL;
    const lo = (v: number, w: number) => Math.min(v, v + w * len) - 3 * CELL, hi = (v: number, w: number) => Math.max(v, v + w * len) + 3 * CELL;
    const walls = this.blds.filter((o) => BREAKS_STAMPEDE.has(o.type) && o.team !== b.team && o.max > 0 && o.dying < 0 && o.rise >= 1 && (this.friendly(o.team) || o.seen) && (o.cx + o.w) * CELL > lo(sx, dx) && o.cx * CELL < hi(sx, dx) && (o.cy + o.h) * CELL > lo(sy, dy) && o.cy * CELL < hi(sy, dy));
    let end = len, broke: Bld | null = null;
    for (let s2 = 2 * CELL; s2 <= len && !broke; s2 += CELL / 2) { const x = sx + dx * s2, y = sy + dy * s2; broke = walls.find((o) => this.reach(x, y, o) < STAMPEDE_R * 0.6) ?? null; if (broke) end = s2; }
    return { sx, sy, dx, dy, end, broke };
  }
  stampedeFx = 0;
  // The ground a stampede from these grounds toward (tx, ty) would cover, a point a square, as stampedeTick runs it: from two
  // squares out to its full run, or to the first building in the way that breaks it (stops(b): what the caller counts as in
  // the way; the computer only counts what it has seen). R: the half-width it tramples.
  stampedeLine(grounds: Bld, tx: number, ty: number, stops: (b: Bld) => boolean) {
    const sx = (grounds.cx + 1) * CELL, sy = (grounds.cy + 1) * CELL, d = dm.hypot(tx - sx, ty - sy) || 1, dx = (tx - sx) / d, dy = (ty - sy) / d, pts: [number, number][] = [];
    for (let s = 2 * CELL; s <= d + STAMPEDE_RUN * CELL; s += CELL) {
      const x = sx + dx * s, y = sy + dy * s; pts.push([x, y]);
      let hit = false; this.bldsNear(x, y, 4 * CELL, (b) => { if (!hit && b.max > 0 && b.dying < 0 && b.rise >= 1 && b.team !== grounds.team && BREAKS_STAMPEDE.has(b.type) && this.reach(x, y, b) < STAMPEDE_R * 0.6 && stops(b)) hit = true; });
      if (hit || !this.terrain.inside(Math.floor(x / CELL), Math.floor(y / CELL))) break;
    }
    return { pts, R: STAMPEDE_R };
  }

  // ---- AUTOPILOT's radio: the general asks the commander at the big moments ----
  // One question at a time, two answers, 20 seconds to choose; no answer and the general does the safe thing. These are
  // the commander's calls, the rest is the general's. At most one every 100 seconds (a supply drop may ask sooner).
  radio: { line: string; picks: { label: string; act: () => string }[]; safe: number; t: number } | null = null;
  radioNext = 150; radioCheck = 0; asked = new WeakSet<object>(); askedPrize = -1;
  ask(line: string, picks: { label: string; act: () => string }[], safe: number, gap = 100) {
    this.radio = { line, picks, safe, t: RADIO_T }; this.radioNext = Math.max(this.radioNext, this.stats.time + gap); // (a supply drop's question, asked sooner, mustn't bring the next one forward)
    this.bark = { who: 'General', line, t: 5, pri: 1 }; // (a question waiting on you is never held back as routine news)
  }
  answer(k: number) {
    const r = this.radio; if (!r) return;
    this.radio = null;
    const said = k >= 0 ? r.picks[k].act() : r.safe >= 0 ? r.picks[r.safe].act() : '';
    if (said) this.bark = { who: 'General', line: k < 0 ? `No word from you. ${said}` : said, t: 3.5, pri: 1 };
  }
  radioTick(dt: number) {
    if (this.radio && (this.radio.t -= dt) <= 0) this.answer(-1);
    const gen = this.general; if (!gen || this.radio || (this.radioCheck -= dt) > 0) return;
    this.radioCheck = 2;
    const now = this.stats.time, away = (n: number) => `${n} unit${n === 1 ? '' : 's'}`;
    // a supply drop coming: send the army for it, or keep it where it is
    const p = this.prize;
    if (p && this.askedPrize !== p.at) { // (straight away, whatever the gap: it lands in 45 seconds)
      this.askedPrize = p.at;
      const n = this.prizeN % 3 === 2 ? 'a Colossus' : this.prizeN % 3 === 1 ? 'four tanks' : 'two tanks';
      this.ask(WEST ? 'Gold struck out there, and a rush is on. Strongboxes and a rich claim for whoever holds it. Send a posse?' : `A supply drop is coming down, with ${n} for whoever gets there first. Send a force for it?`, [
        { label: 'SEND THEM', act: () => { const k = gen.sendTo(p.x, p.y); return k ? `${away(k)} on their way to the drop.` : 'Nobody free to send.'; } },
        { label: 'STAY PUT', act: () => 'Holding our ground. Let them have it.' }], 0, 60); // (no answer: it goes, as the enemy's general always does; staying put handed them every drop)
      return;
    }
    if (now < this.radioNext) return;
    const foeWave = this.ais.find((a) => a.me !== 0 && a.foe === 0 && a.wave?.state === 'attack' && a.wave.units.length >= 8 && !this.asked.has(a.wave));
    if (foeWave?.wave) { // their army is coming: dig in, or hit their home while it's out
      const w = foeWave.wave; this.asked.add(w);
      const [ex, ey] = this.terrain.bases[this.baseOf(foeWave.me)];
      this.ask(`Their army is moving on us, about ${away(w.units.length)}. Dig in at home, or hit their base while it's away?`, [
        { label: 'DIG IN', act: () => { gen.defendHome(); return 'Everyone home. We meet them at the walls.'; } },
        { label: 'HIT THEIR BASE', act: () => { gen.strikeAt = [ex * CELL, ey * CELL]; return 'Going for their base. Hope the walls hold.'; } }], -1); // (no answer: its own judgement, as the enemy's has; digging in called off its own attack every time theirs moved)
      return;
    }
    const mine = gen.wave;
    if (mine && mine.state === 'attack' && !this.asked.has(mine) && mine.units.length >= 6) {
      const hp = mine.units.reduce((a, u) => a + Math.max(0, u.hp), 0);
      if (hp < mine.hp0 * 0.7) { // our attack is bleeding: pull out the veterans, or throw everything in
        this.asked.add(mine);
        this.ask(`Our attack is bleeding: ${away(mine.units.length)} left in it. Pull back to save them, or throw in everything we have?`, [
          { label: 'PULL BACK', act: () => { gen.pullBack(); return 'Falling back. We live to fight again.'; } },
          { label: 'ALL IN', act: () => { const k = gen.allIn(); return k ? `All in: ${away(k)} more going in.` : 'Nothing left to send. They fight on.'; } }], -1); // (no answer: its own judgement on when to pull back)
        return;
      }
    }
    const emp = gen.chargedEmp();
    if (emp) { // the EMP is charged: their defences before we go in, or their armour
      const base = gen.bestStrike('base'), army = gen.bestStrike('army');
      if (base || army) {
        this.ask('The EMP Cannon is charged. Black out their defences and send the army in, or freeze their armour?', [
          { label: base ? 'DEFENCES, GO IN' : 'NO BASE IN SIGHT', act: () => { const s = gen.chargedEmp() && gen.bestStrike('base'); if (!s) return 'No target there. Holding the pulse.'; this.launch(emp, s[0], s[1]); gen.strikeAt = s; return 'Pulse away. Everyone in while their guns are dark!'; } },
          { label: army ? 'THEIR ARMOUR' : 'NO ARMY IN SIGHT', act: () => { const s = gen.chargedEmp() && gen.bestStrike('army'); if (!s) return 'No target there. Holding the pulse.'; this.launch(emp, s[0], s[1]); return 'Pulse away on their armour.'; } }], -1);
        return;
      }
    }
    if (gen.chargedUplink()) { // the uplink is charged: their base, or their army
      const base = gen.bestStrike('base'), army = gen.bestStrike('army'), up = gen.chargedUplink()!;
      if (base || army) {
        this.ask('The uplink is charged. Where do we drop it?', [
          { label: base ? 'THEIR BASE' : 'NO BASE IN SIGHT', act: () => { const s = gen.chargedUplink() && gen.bestStrike('base'); if (!s) return 'No target there. Holding the strike.'; this.launch(up, s[0], s[1]); return 'Strike away on their base.'; } },
          { label: army ? 'THEIR ARMY' : 'NO ARMY IN SIGHT', act: () => { const s = gen.chargedUplink() && gen.bestStrike('army'); if (!s) return 'No target there. Holding the strike.'; this.launch(up, s[0], s[1]); return 'Strike away on their army.'; } }], -1);
        return;
      }
    }
  }
  drawRadio() {
    const r = this.radio; if (!r) return;
    const ctx = this.ctx, M = this.mouse, W = this.FW - SB, w = Math.min(300, W - 24), clearX = this.hints && this.goals.some((_, i) => !this.goalDone[i]) ? 240 : 6, x = Math.min(W - w - 6, Math.max(clearX, Math.round((W - w) / 2))), lines = wrapTo(r.line.toUpperCase(), w - 16), bh = this.phone ? 22 : 16, h = 34 + lines.length * 10 + 4 + bh, y = 30; // (a phone: answers a thumb tall)
    panel(ctx, x, y, w, h); if (this.phone) this.hudRects.push({ x, y, w, h }); // (a tap on it is its own)
    text(ctx, 'GENERAL ON THE RADIO', x + 8, y + 7, C.gold, 1, C.ink);
    const left = Math.max(0, Math.min(1, r.t / RADIO_T)), bw = 60; // the time left to answer, as a draining bar
    inset(ctx, x + w - 8 - bw, y + 7, bw, 6, C.ink); ctx.fillStyle = left < 0.3 && Math.floor(this.time * 4) % 2 ? C.bad : C.gold; ctx.fillRect(x + w - 7 - bw, y + 8, Math.round((bw - 2) * left), 4);
    lines.forEach((l, i) => text(ctx, l, x + 8, y + 20 + i * 10, C.cream, 1, C.ink));
    const by = y + 24 + lines.length * 10, pw = Math.floor((w - 20) / 2);
    r.picks.forEach((pk, i) => {
      const b = { id: 'radio:' + i, x: x + 8 + i * (pw + 4), y: by, w: pw, h: bh, label: pk.label };
      this.buttons.push(b); const hot = M.x > b.x && M.x < b.x + b.w && M.y > b.y && M.y < b.y + b.h; button(ctx, b, hot, hot && M.down);
    });
    if (r.safe >= 0) { const s = `NO ANSWER: ${r.picks[r.safe].label}`; text(ctx, s, x + w - 8 - textWidth(s), y + h - 9, C.muted, 1, C.ink); }
  }
  callIn(team: number, kind: string, x = 0, y = 0) {
    const c = CALLS[kind], home = this.hq(team); if (!c || !home || this.points[team] < c.cost) return false;
    this.points[team] -= c.cost;
    if (kind === 'reinforce') { const f = this.forwardSite(team); if (f) ['tank', 'tank', 'rifle', 'rifle', 'rocket', 'rocket'].forEach((k, i) => { this.turnOut(DEF[k], team, f, i - 2.5); }); }
    if (kind === 'barrage') { // shells fall over the spot for a few seconds
      const w: Weapon = { ...WEAPONS.howitzer, dmg: { inf: 80, veh: 90, bld: 30 }, splash: 30 };
      for (let k = 0; k < 18; k++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 3.5 * CELL, gx = x + dm.cos(a) * r, gy = y + dm.sin(a) * r, [es, esy] = this.scr({ x: gx, y: gy }); this.shells.push({ x: 0, y: 0, sx: es + 60, sy: esy - 420, tx: es, ty: esy - 2, t: -k * 0.18, life: 0.9, w, team, arc: 0, gx, gy, src: home }); }
    }
    if (kind === 'orbital' && team === 0) this.stats.strikes++;
    if (kind === 'orbital') { const sx = (home.cx + 1) * CELL, sy = (home.cy + 1) * CELL; this.strikes.push({ team, sx, sy, tx: x, ty: y, t: 0, dur: Math.max(6, dm.hypot(x - sx, y - sy) / 320) }); audio.explosion(sx, sy, 1.6); }
    if (team === 0 && kind === 'reinforce') audio.fx('reinforce');
    if (team === 0) this.bark = { who: 'Command', line: kind === 'reinforce' ? 'Reinforcements on the way.' : kind === 'barrage' ? 'Barrage incoming.' : 'Strike called down from orbit.', t: 3 };
    else this.warn(`ENEMY ${c.name}!`, kind === 'reinforce' ? this.posOf(this.forwardSite(team) ?? home) : [x, y]);
    return true;
  }
  // A new unit comes out of a building (its factory, or a call-in's forward site): to the rally point, into a division.
  turnOut(d: BuildDef, team: number, f: Bld, twin = 0) {
    const [ex, ey, ox, oy] = this.door(f, DEFS[d.key].crush), u = this.addUnit(d.key, team, ex + twin * 0.8 * CELL, ey);
    u.heading = u.tHead = dm.atan2(oy, ox);
    if (d.key === 'builder') u.base = f; // it works for the Field Command that trained it
    this.stats.built[team]++; if (team === 0) this.stats.made[d.key] = (this.stats.made[d.key] ?? 0) + 1;
    const r = f.rally ?? [ex + ox * 2 * CELL + (Math.random() - 0.5) * 30, ey + oy * 2 * CELL]; // a couple of squares out from the door
    u.goal = [r[0], r[1]]; u.path = this.route(u, r[0], r[1]);
    if (team === 0 && u.type === 'scout' && !this.computerLeads) u.scouting = true; // a new scout goes exploring on its own, outside any division (a computer playing your side runs its own)
    let fed = team === 0 && u.def.weapon && u.type !== 'builder' && u.type !== 'scout' ? this.divisions.find((v) => v?.feed) : null;
    if (fed && fed.units.length >= DIV_SIZE) { // full: the next division starts and takes the new troops; with all five in use, the smallest does (they grow evenly)
      const k = this.divisions.findIndex((v) => !v || !v.units.length), small = this.divisions.reduce<Division | null>((m, v) => (v && v.units.length && (!m || v.units.length < m.units.length) ? v : m), null);
      const next = k >= 0 ? (this.divisions[k] = { units: [], fresh: [], since: 0, feed: true, companies: [] }) : small;
      if (next && next !== fed) { fed.feed = false; next.feed = true; fed = next; }
    }
    if (fed) { if (!fed.fresh.length) fed.since = this.time; fed.units.push(u); fed.fresh.push(u); this.joinCompany(fed, u); } // it joins the division once enough have gathered
    if (team === 0) { audio.fx(audio.own('trained', this.nations(0)), u.x, u.y); this.bark = { who: d.name, line: d.key === 'harvester' ? 'Salvager reporting. Show me the scrap.' : 'Reporting for duty.', t: 2.5, pri: 0 }; } // (chatter: a busy factory turns these out by the dozen)
    return u;
  }

  // Where each side's salvagers shouldn't go: within 10 cells of the other side's buildings.
  danger: Uint8Array[] = [0, 1, 2, 3, 4].map(() => new Uint8Array(N * N)); dangerT = 0;
  markDanger() {
    const t = this.terrain;
    for (const team of this.sides) {
      const m = this.danger[team]; m.fill(0);
      for (const b of this.blds) if (this.hostile(team, b.team) && b.max > 0 && b.dying < 0)
        for (let y = b.cy - 10; y <= b.cy + b.h + 10; y++) for (let x = b.cx - 10; x <= b.cx + b.w + 10; x++) if (t.inside(x, y)) m[t.idx(x, y)] = 1;
    }
  }
  seepNear(gx: number, gy: number) {
    return this.terrain.oil.find((o) => o.found && !o.tapped && dm.hypot((o.cx + 0.5) * CELL - gx, (o.cy + 0.5) * CELL - gy) < CELL * 2.5) ?? null;
  }

  // The wildcard: vehicles rolling near hidden oil set off a gusher.
  wellsOf: object | null = null; wellNear: Uint8Array | null = null;
  prospect(dt: number) {
    const t = this.terrain;
    // each hidden well's finder: the first vehicle (in order) within 34 pixels. One pass over the vehicles, each glancing at a
    // table of the squares round a hidden well (not every vehicle for every well); the table is made again once one's found
    if (this.wellsOf !== t.oil) { this.wellsOf = t.oil; this.wellNear = null; }
    if (!this.wellNear) { const m = (this.wellNear = new Uint8Array(N * N)); for (const o of t.oil) if (!o.found) for (let y = o.cy - 2; y <= o.cy + 2; y++) for (let x = o.cx - 2; x <= o.cx + 2; x++) if (x >= 0 && y >= 0 && x < N && y < N) m[y * N + x] = 1; }
    const finders = new Map<object, Unit>();
    for (const u of this.units) {
      if (u.team === 2 || !u.def.vehicle) continue;
      const cx = t.cellOf(u.x), cy = t.cellOf(u.y); if (cx >= 0 && cy >= 0 && cx < N && cy < N && !this.wellNear[cy * N + cx]) continue; // (an aircraft off the edge of the grid is simply checked)
      for (const o of t.oil) if (!o.found && !finders.has(o) && dm.hypot(u.x - (o.cx + 0.5) * CELL, u.y - (o.cy + 0.5) * CELL) < 34) finders.set(o, u);
    }
    for (const o of t.oil) {
      if (o.found) continue;
      const ox = (o.cx + 0.5) * CELL, oy = (o.cy + 0.5) * CELL;
      const finder = finders.get(o);
      if (!finder) continue;
      this.wellNear = null;
      o.found = true;
      t.occupied[t.idx(o.cx, o.cy)] = 1; t.changedAt(t.idx(o.cx, o.cy)); // nothing else may be built on a well
      t.oilPool(o.cx, o.cy, o.big);
      this.gushers.push({ x: ox, y: oy, t: o.big ? 5 : 3, big: o.big });
      if (finder.team !== 0) continue; // the enemy found it: only you see your own strikes
      this.bark = o.big ? { who: 'Field report', line: 'BIG STRIKE! Build a Derrick on it. (Click ALERT to go there)', t: 5 } : { who: 'Field report', line: 'Struck oil: a small seep, but it\'ll pump. (Click ALERT to go there)', t: 5 };
      this.alertAt = [ox, oy]; // Space goes to the latest alert; the radar marks it, and placing a Derrick points to it
      audio.explosion(ox, oy, o.big ? 2 : 1.2);
      this.quake(0.5, ...this.scr({ x: ox, y: oy }));
    }
    for (const g of this.gushers) {
      g.t -= dt;
      const [sx, sy] = this.scr(g);
      for (let i = 0; i < (g.big ? 6 : 3); i++) // a black column spraying up and pattering down
        this.puffs.push({ x: sx + (fx() - 0.5) * 3, y: sy - 2, vx: (fx() - 0.5) * 14, vy: -30 - fx() * (g.big ? 40 : 22), t: 0, life: 1.2 + fx() * 0.6, c: fx() < 0.15 ? '#3a3a40' : '#111012', s: 1 + (fx() < 0.3 ? 1 : 0), g: 46 });
    }
    this.gushers = this.gushers.filter((g) => g.t > 0);
  }

  // Top-left cell for a structure centred under the mouse, and whether it may go there.
  placeAt(d: BuildDef, at?: [number, number], team = 0): [number, number, boolean] { // (team: a computer side plans lines with it too; the fog check is yours alone)
    const M = this.mouse, [gx, gy] = at ?? (this.placing && this.aimAt) ?? this.groundAt(M.x + this.vx, M.y + this.vy), t = this.terrain; // (a phone places where its ghost was left, not under the last touch)
    let cx = Math.floor(gx / CELL - d.w! / 2 + 0.5), cy = Math.floor(gy / CELL - d.h! / 2 + 0.5), well = -1;
    if (d.key === 'derrick') { // snaps onto struck oil under the cursor; anywhere on the map
      const o = this.seepNear(gx, gy);
      if (!o) return [cx, cy, false];
      cx = o.cx - 1; cy = o.cy - 1; well = t.idx(o.cx, o.cy);
    }
    let ok = true, e = -1;
    const no = (why: string) => { if (ok) this.placeWhy = why; ok = false; }; // the first reason it can't go here, said to the player
    this.placeWhy = '';
    for (let y = cy; y < cy + d.h!; y++) for (let x = cx; x < cx + d.w!; x++) {
      if (!t.inside(x, y)) { no('OFF THE MAP'); continue; }
      const i = t.idx(x, y), ty = t.type[i];
      const roadOk = d.key === 'wall'; // nothing else may sit on a road: a wall across one is a roadblock
      if (ty === T.ROAD && !roadOk) no('NOT ON A ROAD');
      else if (WEST && this.railroad().cells.has(i)) no('NOT ON THE RAILROAD'); // (as the computer's placing: the tracks stay clear)
      else if (ty === T.WATER || ty === T.FORD || ty === T.BRIDGE) no('NOT ON WATER');
      else if (ty === T.ROCK) no('NOT ON ROCK');
      else if (ty !== 0 && ty !== 1 && ty !== 2 && ty !== 8 && !(ty === T.ROAD && roadOk)) no('CAN\'T BUILD HERE');
      else if (t.occupied[i] && i !== well) no('SOMETHING IS IN THE WAY');
      else if (t.forest[i] && d.key === 'wall') no('NOT IN THE WOODS');
      else if (t.elev[i] === 1 && well < 0) no('NOT ON A SLOPE');
      if (e < 0) e = t.elev[i]; else if (t.elev[i] !== e && well < 0) no('THE GROUND MUST BE LEVEL'); // (a Derrick stands on its well wherever the oil came up)
    }
    if (this.units.some((u) => u.x > cx * CELL - 4 && u.x < (cx + d.w!) * CELL + 4 && u.y > cy * CELL - 4 && u.y < (cy + d.h!) * CELL + 4)) no('UNITS ARE IN THE WAY');
    // anything may go anywhere you've explored (a builder has to get there, and may not)
    let explored = true;
    for (let y = cy; y < cy + d.h!; y++) for (let x = cx; x < cx + d.w!; x++) if (!t.inside(x, y) || !this.vis[t.idx(x, y)]) explored = false;
    if (!explored && team === 0 && !this.computerLeads) no('YOU HAVEN\'T EXPLORED THERE'); // (a computer playing your side places as the enemy's does)
    return [cx, cy, ok];
  }

  // The building planner: rows and columns on the ground's grid, a square apart (room for a road between), from where
  // the drag began to the cursor. Along one edge it's a single row; pull out sideways for more rows. Twenty at most.
  blockAt(d: BuildDef, from: [number, number]): [number, number, boolean][] {
    const M = this.mouse, [ox, oy] = this.placeAt(d, from), [tx, ty] = this.placeAt(d, this.groundAt(M.x + this.vx, M.y + this.vy)), sx = d.w! + 1, sy = d.h! + 1;
    const nx = Math.round(Math.abs(tx - ox) / sx) + 1, ny = Math.min(Math.round(Math.abs(ty - oy) / sy) + 1, Math.max(1, Math.floor(20 / nx)));
    const out: [number, number, boolean][] = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < Math.min(nx, 20); i++) {
      const cx = ox + Math.sign(tx - ox) * i * sx, cy = oy + Math.sign(ty - oy) * j * sy;
      out.push([cx, cy, this.placeAt(d, [(cx + d.w! / 2) * CELL, (cy + d.h! / 2) * CELL])[2]]);
    }
    return out;
  }
  // Let go: the sites that can go there are marked, and join the builders' queue in order (each paid for as it goes up).
  orderBlock(cells: [number, number, boolean][]) {
    const d = this.placing!, good = cells.filter((c) => c[2]);
    if (!good.length) { if (cells.length) this.placeAt(d, [(cells[0][0] + d.w! / 2) * CELL, (cells[0][1] + d.h! / 2) * CELL]); this.bark = { who: 'Builder', line: this.placeWhy ? this.placeWhy.charAt(0) + this.placeWhy.slice(1).toLowerCase() + '.' : 'It can\'t go there.', t: 2.5, pri: 1 }; audio.click(); return; }
    const sites = good.map(([cx, cy]) => {
      const seep = d.key === 'derrick' ? this.seepNear((cx + 1) * CELL, (cy + 1) * CELL) : null;
      if (seep) { seep.tapped = true; this.terrain.occupied[this.terrain.idx(seep.cx, seep.cy)] = 0; this.terrain.changedAt(this.terrain.idx(seep.cx, seep.cy)); }
      this.addBld(d.key, 0, cx, cy, d.w!, d.h!, d.name);
      const b = this.blds[this.blds.length - 1];
      this.startSite(b);
      if (seep) b.pw = seep.big ? 200 : 100;
      return b;
    });
    if (!this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) this.placing = null; // Shift keeps placing more
    // the selected builders take the first, unless they're already putting something up: that gets finished first and this
    // waits its turn (it's numbered in the queue). Otherwise the free builders best placed for them take them; the rest wait.
    const sel = this.selected().filter((u) => u.type === 'builder' && !(u.buildSite && u.buildSite.rise < 1 && !u.buildSite.gone));
    for (const u of sel) this.assignSite(u, sites[0]);
    if (!sel.length) this.builderHelp(); // the free builders best placed take them (see nextJob)
    const crew = sel.length || sites.filter((b) => this.units.some((u) => u.buildSite === b)).length;
    this.numberQueue();
    const what = sites.length > 1 ? `${sites.length} ${d.name}${d.name.endsWith('s') ? '' : 's'}` : 'Site';
    audio.fx('place');
    this.bark = { who: 'Builder', line: crew ? (sites.length > 1 ? `${what} marked. On it.` : 'Breaking ground.') : this.builders(0).length ? `${what} marked: ${this.ordinal(this.waitNo.get(sites[0]) ?? 1)} in line.` : `${what} marked. Train a builder at the Field Command.`, t: 2.5, pri: 1 };
  }

  // The wall planner: a straight line at any angle from where you pressed to the cursor.
  wallLine(a: [number, number], b: [number, number]) { // at any angle: the blocks a straight line from a to b crosses (sixty at most). Where they meet only at a corner, nothing gets through: routes never cut between two blocked corners
    const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.min(60, Math.max(Math.abs(dx), Math.abs(dy))), out: [number, number][] = [];
    for (let k = 0; k <= n; k++) out.push([Math.round(a[0] + (dx * k) / (n || 1)), Math.round(a[1] + (dy * k) / (n || 1))]);
    return out;
  }
  // Let go: the line becomes wall sites, and your builders lay them block by block (paying as they go).
  orderWall(a: [number, number], end: [number, number, boolean]) {
    const d = DEF.wall, sites: Bld[] = [];
    for (const [x, y] of this.wallLine(a, [end[0], end[1]])) {
      if (!this.placeAt(d, [(x + 0.5) * CELL, (y + 0.5) * CELL])[2]) continue;
      this.addBld('wall', 0, x, y, 1, 1, d.name); const b = this.blds[this.blds.length - 1]; this.startSite(b); sites.push(b);
    }
    if (!sites.length) { audio.click(); return; }
    for (const b of sites) b.job = sites[0].job; // the whole line is one job in the queue
    const queueing = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'), crew = this.selected().filter((u) => u.type === 'builder' && !(queueing && u.buildSite));
    for (const u of crew) this.assignSite(u, sites.reduce((p, q) => (this.reach(u.x, u.y, p) < this.reach(u.x, u.y, q) ? p : q)));
    if (!crew.length) this.builderHelp(); // the free builders best placed take it (see nextJob)
    const idle = crew.length ? crew : this.units.filter((u) => u.buildSite && sites.includes(u.buildSite));
    this.numberQueue();
    this.bark = { who: 'Builder', line: idle.length ? `${sites.length} blocks of sandbags. On it.` : this.builders(0).length ? `${sites.length} blocks planned: ${this.ordinal(this.waitNo.get(sites[0]) ?? 1)} in line.` : `${sites.length} blocks planned. Train a builder at the Field Command.`, t: 2.5, pri: 1 };
  }
  // The defence line planner: the cursor's trail while you drag, square by square
  traceLine() {
    if (this.placing?.key !== 'line' || !this.planFrom) { if (this.linePath.length) { this.linePath = []; this.lineCache = null; } return; }
    const M = this.mouse, cell = ([gx, gy]: [number, number]): [number, number] => [Math.floor(gx / CELL), Math.floor(gy / CELL)];
    if (!this.linePath.length) this.linePath.push(cell(this.planFrom));
    const c = cell(this.groundAt(M.x + this.vx, M.y + this.vy)), last = this.linePath[this.linePath.length - 1];
    if (last[0] !== c[0] || last[1] !== c[1]) { this.linePath.push(c); this.lineCache = null; } // (squares between two traced points are filled in by linePlan)
  }
  // What the line lays: along the trail, a defence every LINE_GAP squares (the mix by what you've seen of the enemy),
  // sandbags between, and gaps where a road crosses and after every LINE_GATE solid squares, so your own army gets out.
  linePlan(path = this.linePath, team = 0, seen = this.sighted) { // (the computer lays its lines with this too: its own path, side, and what it has seen)
    const t = this.terrain, cells: [number, number][] = [], had = new Set<number>();
    for (const p of path) {
      const last = cells[cells.length - 1];
      for (const c of last ? this.wallLine(last, p).slice(1) : [p]) { if (cells.length >= LINE_MAX || !t.inside(c[0], c[1]) || had.has(t.idx(c[0], c[1]))) continue; had.add(t.idx(c[0], c[1])); cells.push(c); }
    }
    // Towers by reach, fewest that do the job: for each kind of attacker, every square of the line sits inside the reach of
    // its counter (LINE_DEPTH squares deep, so attackers are under fire before they reach it), counting the defences you
    // already have and the longer reach your radar gives. Flak twice over once you've seen aircraft, cannons once you've seen armour.
    const cannon = this.owns('depot', team), taken = new Set<number>(), towers: { key: string; cx: number; cy: number; at: number }[] = [], walls: [number, number, boolean][] = [];
    const fits = (key: string, cx: number, cy: number) => { const d = DEF[key]; for (let y = cy; y < cy + d.h!; y++) for (let x = cx; x < cx + d.w!; x++) if (!t.inside(x, y) || taken.has(t.idx(x, y))) return false; return this.placeAt(d, [(cx + d.w! / 2) * CELL, (cy + d.h! / 2) * CELL], team)[2]; };
    const need: Record<string, number> = { emplacement: cannon ? (seen.armour >= 4 ? 2 : 1) : 0, flakTower: seen.air >= 2 ? 2 : 1, guardTower: 1 }; // (cannons need a Depot)
    for (const key of ['emplacement', 'flakTower', 'guardTower']) { // biggest first, so the 2x2 cannons get their spots
      if (!need[key]) continue;
      const d = DEF[key], guns: [number, number, number][] = []; // centre x, y and how far along the line it covers (squares)
      const add = (cx: number, cy: number, w: number, h: number) => { const x = cx + w / 2, y = cy + h / 2, r = this.reachOf(key, team, x * CELL, y * CELL) / CELL; guns.push([x, y, Math.sqrt(Math.max(1, r * r - LINE_DEPTH * LINE_DEPTH))]); };
      for (const b of this.blds) if (b.team === team && b.type === key && b.dying < 0) add(b.cx, b.cy, b.w, b.h);
      const count = (i: number) => guns.filter(([x, y, r]) => dm.hypot(x - cells[i][0] - 0.5, y - cells[i][1] - 0.5) <= r).length;
      for (let i = 0; i < cells.length; i++) {
        if (count(i) >= need[key]) continue;
        // the furthest spot along the line that still covers this square: each tower does as much of the line as it can
        const r = this.reachOf(key, team, (cells[i][0] + 0.5) * CELL, (cells[i][1] + 0.5) * CELL) / CELL, reach = Math.sqrt(Math.max(1, r * r - LINE_DEPTH * LINE_DEPTH));
        let put = false;
        for (let j = Math.min(cells.length - 1, i + Math.ceil(reach) + 1); j >= Math.max(0, i - 2) && !put; j--) {
          const c = cells[j];
          if (dm.hypot(c[0] + d.w! / 2 - cells[i][0] - 0.5, c[1] + d.h! / 2 - cells[i][1] - 0.5) > reach || !fits(key, c[0], c[1])) continue;
          for (let y = c[1]; y < c[1] + d.h!; y++) for (let x = c[0]; x < c[0] + d.w!; x++) taken.add(t.idx(x, y));
          towers.push({ key, cx: c[0], cy: c[1], at: j }); add(c[0], c[1], d.w!, d.h!); put = true;
        }
        if (put) i--; // look at this square again (to be covered twice over it may need another); if nothing fits near here, it's left

      }
    }
    towers.sort((a, b) => a.at - b.at); // built in order along the line
    for (let i = 0, run = 0, gate = 0; i < cells.length; i++) {
      const [x, y] = cells[i], at = t.idx(x, y);
      if (taken.has(at)) { run++; continue; }
      if (t.type[at] === T.ROAD || t.type[at] === T.BRIDGE || t.type[at] === T.FORD) { run = 0; continue; } // a road through: left open
      if (gate || run >= LINE_GATE) { gate = gate ? gate - 1 : 1; run = 0; continue; } // a gate, two squares wide
      walls.push([x, y, this.placeAt(DEF.wall, [(x + 0.5) * CELL, (y + 0.5) * CELL], team)[2]]); run++;
    }
    const cost = towers.reduce((n, w) => n + DEF[w.key].cost, 0) + walls.filter((w) => w[2]).length * DEF.wall.cost;
    return { towers, walls, cost };
  }
  plannedLine() { // (worked out again when the trail changes, or every half second as units move about)
    const c = this.lineCache;
    if (c && c.n === this.linePath.length && this.time - c.at < 0.5) return c.plan;
    const plan = this.linePlan(); this.lineCache = { at: this.time, n: this.linePath.length, plan }; return plan;
  }
  // Let go: the defences go in the queue in order along the line, then the sandbags as one job
  orderLine() {
    this.traceLine();
    const plan = this.linePlan(); this.linePath = []; this.lineCache = null;
    const { sites, bags } = this.layLine(plan, 0);
    if (!sites.length && !bags.length) { this.bark = { who: 'Builder', line: 'Nothing fits along there. Drag along open ground.', t: 2.5, pri: 1 }; audio.click(); return; }
    if (!this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) this.placing = null;
    this.builderHelp(); this.numberQueue();
    const what = `Defence line: ${sites.length} defence${sites.length === 1 ? '' : 's'}, ${bags.length} sandbags.`;
    this.bark = { who: 'Builder', line: this.builders(0).length ? `${what} On it.` : `${what} Train a builder at the Field Command.`, t: 3, pri: 1 };
  }
  // A planned line's sites, for any side: the defences in order along it, then the sandbags as one job
  layLine(plan: ReturnType<Game['linePlan']>, team: number) {
    const sites: Bld[] = [], bags: Bld[] = [];
    for (const w of plan.towers) { const d = DEF[w.key]; this.addBld(w.key, team, w.cx, w.cy, d.w!, d.h!, d.name); const b = this.blds[this.blds.length - 1]; this.startSite(b); sites.push(b); }
    for (const [x, y, ok] of plan.walls) if (ok) { this.addBld('wall', team, x, y, 1, 1, DEF.wall.name); const b = this.blds[this.blds.length - 1]; this.startSite(b); bags.push(b); }
    for (const b of bags) b.job = bags[0].job;
    return { sites, bags };
  }
  drawLinePlan(vx: number, vy: number) {
    const ctx = this.ctx, t = this.terrain, M = this.mouse;
    const tile = (x: number, y: number, fill: string, edge: string) => {
      const lift = t.lift((x + 0.5) * CELL, (y + 0.5) * CELL), pts = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b2]) => { const [sx, sy] = toScreen(a * CELL, b2 * CELL); return [Math.round(sx - vx), Math.round(sy - lift - vy)]; });
      ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
    };
    if (!this.planFrom) { // before the drag: where it starts, and what to do
      const [gx, gy] = this.groundAt(M.x + vx, M.y + vy); tile(Math.floor(gx / CELL), Math.floor(gy / CELL), 'rgba(126,224,138,0.22)', 'rgba(126,224,138,0.8)');
      text(ctx, 'DRAG ALONG YOUR BORDER', Math.round(M.x) + 12, Math.round(M.y) - 14, C.gold, 1, C.ink);
      return;
    }
    const plan = this.plannedLine();
    for (const w of plan.towers) { const d = DEF[w.key]; this.drawReach(vx, vy, w.key, w.cx, w.cy, d.w!, d.h!, true); }
    for (const [x, y, ok] of plan.walls) tile(x, y, ok ? 'rgba(126,224,138,0.3)' : 'rgba(232,80,58,0.25)', ok ? 'rgba(126,224,138,0.85)' : 'rgba(232,80,58,0.7)');
    for (const w of [...plan.towers].sort((a, b) => a.cx + a.cy - b.cx - b.cy)) {
      const d = DEF[w.key];
      for (let y = w.cy; y < w.cy + d.h!; y++) for (let x = w.cx; x < w.cx + d.w!; x++) tile(x, y, 'rgba(126,224,138,0.22)', 'rgba(126,224,138,0.8)');
      const s = this.looks[w.key + '0'].body[0], [bx, by] = this.scr({ x: (w.cx + d.w! / 2) * CELL, y: (w.cy + d.h! / 2) * CELL });
      ctx.globalAlpha = 0.6; ctx.drawImage(s.img, Math.round(bx - vx - s.ax), Math.round(by - vy - s.ay)); ctx.globalAlpha = 1;
    }
    const n = (k: string) => plan.towers.filter((w) => w.key === k).length, parts = [['guardTower', 'GUARD'], ['emplacement', 'CANNON'], ['flakTower', 'FLAK']].filter(([k]) => n(k)).map(([k, l]) => `${n(k)} ${l}`);
    const power = plan.towers.reduce((n, w) => n - (DEF[w.key].power ?? 0), 0), pw = this.powers[0], short = !!pw && pw.used + power > pw.made; // (towers use power: say so, red if it'd leave you short)
    const label = `${parts.join(' ') || 'NO TOWERS'}  ${plan.walls.filter((w) => w[2]).length} BAGS  $${plan.cost}${power ? `  POWER -${power}` : ''}`;
    text(ctx, label, Math.round(M.x) + 12, Math.round(M.y) - 14, this.prod.credits >= plan.cost && !short ? C.gold : C.bad, 1, C.ink);
  }
  // A defence's reach on the ground, as a faintly filled ring: where several overlap the fill deepens, so gaps and
  // doubled-up cover show at a glance while you place one.
  drawReach(vx: number, vy: number, key: string, cx: number, cy: number, w: number, h: number, planned: boolean) {
    const ctx = this.ctx, gx = (cx + w / 2) * CELL, gy = (cy + h / 2) * CELL, r = this.reachOf(key, 0, gx, gy), lift = this.terrain.lift(gx, gy);
    ctx.beginPath();
    for (let k = 0; k <= 64; k++) { const a = (k / 64) * Math.PI * 2, [sx, sy] = toScreen(gx + dm.cos(a) * r, gy + dm.sin(a) * r); k ? ctx.lineTo(sx - vx, sy - lift - vy) : ctx.moveTo(sx - vx, sy - lift - vy); }
    ctx.fillStyle = planned ? 'rgba(126,224,138,0.12)' : 'rgba(216,212,200,0.08)'; ctx.fill();
    ctx.strokeStyle = planned ? 'rgba(126,224,138,0.9)' : 'rgba(216,212,200,0.45)'; ctx.lineWidth = 1; ctx.stroke();
  }
  // your other defences near where one is being placed: their reach too, to see how the new one overlaps them
  drawNeighbourReach(vx: number, vy: number, key: string, cx: number, cy: number) {
    const far = (RADAR_CANNON * 3) / CELL;
    for (const o of this.blds) if (o.team === 0 && DEFENCE[o.type] && o.dying < 0 && dm.hypot(o.cx - cx, o.cy - cy) < far) this.drawReach(vx, vy, o.type, o.cx, o.cy, o.w, o.h, false);
  }
  drawPlacement(vx: number, vy: number) {
    if (!this.placing || !this.inView(this.mouse.y)) return;
    if (this.placing.key === 'line') { this.drawLinePlan(vx, vy); return; }
    const ctx = this.ctx, d = this.placing, [cx, cy, ok] = this.placeAt(d), t = this.terrain;
    if (d.key === 'wall' && this.planFrom) { // the planned line: each block green (or red where it can't go), and what it'll cost
      const [ax, ay] = this.placeAt(d, this.planFrom), line = this.wallLine([ax, ay], [cx, cy]); let good = 0;
      for (const [x, y] of line) {
        const fine = this.placeAt(d, [(x + 0.5) * CELL, (y + 0.5) * CELL])[2]; if (fine) good++;
        const lift = t.lift((x + 0.5) * CELL, (y + 0.5) * CELL), pts = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b2]) => { const [sx, sy] = toScreen(a * CELL, b2 * CELL); return [Math.round(sx - vx), Math.round(sy - lift - vy)]; });
        ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath();
        ctx.fillStyle = fine ? 'rgba(126,224,138,0.3)' : 'rgba(232,80,58,0.3)'; ctx.fill(); ctx.strokeStyle = fine ? 'rgba(126,224,138,0.85)' : 'rgba(232,80,58,0.85)'; ctx.lineWidth = 1; ctx.stroke();
      }
      const [lx, ly] = toScreen((cx + 0.5) * CELL, cy * CELL);
      text(ctx, `${good} BLOCKS  $${good * d.cost}`, Math.round(lx - vx) + 8, Math.round(ly - vy) - 22, this.prod.credits >= good * d.cost ? C.gold : C.bad, 1, C.ink);
      return;
    }
    const foot = (fx: number, fy: number, fine: boolean) => { for (let y = fy; y < fy + d.h!; y++) for (let x = fx; x < fx + d.w!; x++) {
      const lift = t.lift((x + 0.5) * CELL, (y + 0.5) * CELL);
      const pts = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b2]) => { const [sx, sy] = toScreen(a * CELL, b2 * CELL); return [Math.round(sx - vx), Math.round(sy - lift - vy)]; });
      ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath();
      ctx.fillStyle = fine ? 'rgba(126,224,138,0.22)' : 'rgba(232,80,58,0.28)'; ctx.fill();
      ctx.strokeStyle = fine ? 'rgba(126,224,138,0.8)' : 'rgba(232,80,58,0.85)'; ctx.lineWidth = 1; ctx.stroke();
    } };
    if (this.planFrom) { // a dragged block: every site, and how many and what they'll cost
      const cells = this.blockAt(d, this.planFrom), good = cells.filter((c) => c[2]).length;
      if (DEFENCE[d.key]) { this.drawNeighbourReach(vx, vy, d.key, cx, cy); for (const [x, y, fine] of cells) if (fine) this.drawReach(vx, vy, d.key, x, y, d.w!, d.h!, true); }
      for (const [x, y, fine] of cells) foot(x, y, fine);
      const [lx, ly] = toScreen((cx + d.w! / 2) * CELL, cy * CELL);
      const cols = new Set(cells.map((c) => c[0])).size, rows = new Set(cells.map((c) => c[1])).size;
      text(ctx, `${cols} X ${rows}  ${good} ${d.name.toUpperCase()}  $${good * d.cost}`, Math.round(lx - vx) + 10, Math.round(ly - vy) - 22, this.prod.credits >= good * d.cost ? C.gold : C.bad, 1, C.ink);
      return;
    }
    if (DEFENCE[d.key]) { this.drawNeighbourReach(vx, vy, d.key, cx, cy); this.drawReach(vx, vy, d.key, cx, cy, d.w!, d.h!, true); }
    foot(cx, cy, ok);
    // town centres: a dotted ring round each of your Field Commands, gold when this building would sit inside one
    const mx = cx + d.w! / 2, my = cy + d.h! / 2;
    if (d.key !== 'wall') for (const h of this.blds) {
      if (h.team !== 0 || h.type !== 'fieldCommand' || h.rise < 1 || h.dying >= 0) continue;
      const hx = h.cx + 1.5, hy = h.cy + 1.5; if (dm.hypot(hx - mx, hy - my) > TOWN + 14) continue;
      const inside = !DEFENCE[d.key] && dm.hypot(hx - mx, hy - my) <= TOWN;
      ctx.fillStyle = inside ? C.gold : 'rgba(216,212,200,0.55)';
      for (let k = 0; k < 240; k++) { if ((k >> 2) & 1) continue; const a = (k / 240) * Math.PI * 2, gx = (hx + dm.cos(a) * TOWN) * CELL, gy = (hy + dm.sin(a) * TOWN) * CELL, [sx, sy] = toScreen(gx, gy); ctx.fillRect(Math.round(sx - vx), Math.round(sy - t.lift(gx, gy) - vy), 2, 2); }
      if (inside) text(ctx, 'IN TOWN: WORKS 25% FASTER', Math.round(toScreen(mx * CELL, cy * CELL)[0] - vx) - 46, Math.round(toScreen(mx * CELL, cy * CELL)[1] - vy) - 34, C.gold, 1, C.ink);
    }
    if (DEFENCE[d.key]) { // the defences it would join in a fortified line
      const mates = this.blds.filter((o) => o.team === 0 && DEFENCE[o.type] && o.dying < 0 && dm.hypot(o.cx - cx, o.cy - cy) <= FORT);
      for (const o of mates) { const [sx, sy] = this.scr({ x: (o.cx + o.w / 2) * CELL, y: (o.cy + o.h / 2) * CELL }); ctx.fillStyle = mates.length >= 2 ? C.gold : C.cream; ctx.fillRect(Math.round(sx - vx) - 1, Math.round(sy - vy) - 1, 3, 3); }
      if (mates.length >= 2) text(ctx, 'FORTIFIED LINE', Math.round(toScreen(mx * CELL, cy * CELL)[0] - vx) - 26, Math.round(toScreen(mx * CELL, cy * CELL)[1] - vy) - 34, C.gold, 1, C.ink);
    }
    let cut = false;
    if (d.key !== 'wall') { // what it would link to: a thin gold line to each of your buildings in reach, or a warning that it'd be cut off
      const j = this.territory.joins(0, { type: d.key, team: 0, cx, cy, w: d.w!, h: d.h!, dying: -1 }), [px, py] = this.scr({ x: mx * CELL, y: my * CELL });
      ctx.strokeStyle = 'rgba(255,214,110,0.7)'; ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
      for (const o of j.mates.slice(0, 8)) { const [ox, oy] = this.scr({ x: (o.cx + o.w / 2) * CELL, y: (o.cy + o.h / 2) * CELL }); ctx.beginPath(); ctx.moveTo(Math.round(px - vx) + 0.5, Math.round(py - vy) + 0.5); ctx.lineTo(Math.round(ox - vx) + 0.5, Math.round(oy - vy) + 0.5); ctx.stroke(); }
      ctx.setLineDash([]);
      cut = !j.heart && !j.mates.length;
    }
    const s = this.looks[d.key + '0'].body[0], [bx, by] = this.scr({ x: (cx + d.w! / 2) * CELL, y: (cy + d.h! / 2) * CELL });
    ctx.globalAlpha = 0.55; ctx.drawImage(s.img, Math.round(bx - vx - s.ax), Math.round(by - vy - s.ay)); ctx.globalAlpha = 1;
    const tagAt = (tw: number) => this.phone ? [Math.round(Math.max(4, Math.min(this.worldW() - tw - 8, bx - vx - tw / 2))), Math.round(by - vy + 14)] : [Math.round(Math.min(this.worldW() - tw - 8, this.mouse.x + 12)), Math.round(this.mouse.y + 16)]; // (a phone: under the building, not under the finger, which covers it)
    if (ok && cut) { // allowed, but it would work at half rate: say so
      const why = 'TOO FAR TO LINK: HALF RATE', tw = textWidth(why), [tx, ty] = tagAt(tw);
      ctx.fillStyle = C.ink; ctx.fillRect(tx - 3, ty - 3, tw + 6, 11); ctx.fillStyle = '#3a2a10'; ctx.fillRect(tx - 2, ty - 2, tw + 4, 9);
      text(ctx, why, tx, ty, '#ffb040');
    }
    if (!ok && this.placeWhy) { // why not, on a tag just below the cursor (a phone: below the building)
      const tw = textWidth(this.placeWhy), [tx, ty] = tagAt(tw);
      ctx.fillStyle = C.ink; ctx.fillRect(tx - 3, ty - 3, tw + 6, 11); ctx.fillStyle = '#3a1410'; ctx.fillRect(tx - 2, ty - 2, tw + 4, 9);
      text(ctx, this.placeWhy, tx, ty, '#ff8a70');
    }
  }

  // Salvagers work on their own: find scrap, fill up, haul it to the nearest scrapyard, unload.
  claimed = new Uint32Array(N * N); claimMark = 0;
  salvage(u: Unit, dt: number) {
    const t = this.terrain;
    // close enough to the scrap it was heading for: start digging (two salvagers nudging each
    // other off one spot would otherwise never arrive)
    if (u.goal && !u.unloading && u.cargo < SCRAP_LOAD && !u.forced && t.scrap[t.idx(t.cellOf(u.x), t.cellOf(u.y))] > 0 && dm.hypot(u.goal[0] - u.x, u.goal[1] - u.y) < 16) { u.path = []; u.goal = null; }
    const yards0 = this.blds.filter((b) => b.team === u.team && b.type === 'scrapyard' && b.rise >= 1 && b.dying < 0);
    if (u.cargo >= SCRAP_LOAD && !u.unloading && yards0.some((b) => this.reach(u.x, u.y, b) < 42)) { u.path = []; u.goal = null; u.unloading = true; } // at the yard on any side, within a square and a half (its front could be up a cliff from where it parks: it used to sit there full for good)
    if (u.path.length || u.goal) return; // busy following an order or a route
    const yards = this.blds.filter((b) => b.team === u.team && b.type === 'scrapyard' && b.rise >= 1 && b.dying < 0);
    if (!yards.length) return;
    if (u.unloading) {
      const amt = Math.min(UNLOAD_RATE * dt, u.cargo);
      if (u.cargo >= SCRAP_LOAD && u.team === 0) audio.fx('scrap', u.x, u.y); // (as the load starts tipping out)
      u.cargo -= amt; this.prods[u.team].credits += amt; if (u.team === 0) this.stats.scrap += amt; // (what scrap paid: the panel's income)
      if (u.cargo <= 0) { u.cargo = 0; u.unloading = false; }
      return;
    }
    if (u.cargo >= SCRAP_LOAD) {
      if ((u.scan -= dt) > 0) return; // a yard it can't reach yet: try again in a second, not every frame
      u.scan = 1;
      const yard = yards.reduce((a, b) => (this.reach(u.x, u.y, a) < this.reach(u.x, u.y, b) ? a : b));
      if (this.pathBudget <= 0 || pathStats.work > PATH_WORK) { u.scan = 0.1; return; } // this frame's route planning is spent: next frame
      const ring: [number, number][] = []; for (let y = yard.cy - 1; y <= yard.cy + yard.h; y++) for (let x = yard.cx - 1; x <= yard.cx + yard.w; x++) if (x < yard.cx || y < yard.cy || x >= yard.cx + yard.w || y >= yard.cy + yard.h) ring.push([x, y]);
      ring.sort((p, q) => dm.hypot((p[0] + 0.5) * CELL - u.x, (p[1] + 0.5) * CELL - u.y) - dm.hypot((q[0] + 0.5) * CELL - u.x, (q[1] + 0.5) * CELL - u.y));
      const side = ring.find(([x, y]) => t.open(x, y, true) && this.room(x, y, true) >= ROOMY) ?? ring[0]; // the nearest side with open ground behind it (not a ledge cut off by a cliff)
      const bx = (side[0] + 0.5) * CELL, by = (side[1] + 0.5) * CELL; this.pathBudget--;
      u.goal = [bx, by]; u.path = findPath(t, u.x, u.y, bx, by, true);
      return;
    }
    const ci = t.idx(t.cellOf(u.x), t.cellOf(u.y));
    if (t.scrap[ci] > 0) {
      const take = Math.min(HARVEST_RATE * dt, t.scrap[ci], SCRAP_LOAD - u.cargo);
      u.cargo += take; t.scrap[ci] = Math.max(0, t.scrap[ci] - take);
      if (t.scrap[ci] <= 0) t.clearScrap(t.cellOf(u.x), t.cellOf(u.y));
      if (fx() < dt * 4) { const [px, py] = this.scr(u); this.puffs.push({ x: px + (fx() - 0.5) * 10, y: py - 6, vx: (fx() - 0.5) * 6, vy: -4, t: 0, life: 0.8, c: '#8a5a34', s: 1 }); }
      u.heading += dt * 0.6; // working the field
      return;
    }
    // nearest scrap no other salvager is heading for, searching outward ring by ring (once a second at most)
    if ((u.scan -= dt) > 0) return;
    u.scan = 1;
    const cx0 = t.cellOf(u.x), cy0 = t.cellOf(u.y), skip = Math.min(u.avoid, 6) * 3; // after giving up, look a little further afield
    if (u.avoid && Math.random() < 0.02) u.avoid--;
    const claimed = this.claimed, mark = ++this.claimMark; // (squares marked with this look's number: a table, not a set of thousands)
    for (const o of this.units) if (o !== u && !o.def.air && !o.ride) { claimed[t.idx(t.cellOf(o.x), t.cellOf(o.y))] = mark; if (o.type === 'harvester' && o.goal) claimed[t.idx(t.cellOf(o.goal[0]), t.cellOf(o.goal[1]))] = mark; } // scrap another salvager is heading for, or anyone is standing on (a soldier standing on the nearest patch used to stop a salvager beside it for good)
    for (let r = 1; r < N; r++) {
      let best = -1, bd = 1e9;
      for (let y = cy0 - r; y <= cy0 + r; y++) for (let x = cx0 - r; x <= cx0 + r; x += y === cy0 - r || y === cy0 + r ? 1 : 2 * r) { // just the ring's edge
        if (!t.inside(x, y)) continue;
        const i = t.idx(x, y);
        if (t.scrap[i] > 0 && !t.occupied[i] && claimed[i] !== mark && !(u.team !== 2 && this.danger[u.team]?.[i])) { const dd = dm.hypot(x - cx0, y - cy0); if (dd < bd) { bd = dd; best = i; } }
      }
      if (best >= 0 && r > skip) {
        if (this.pathBudget <= 0 || pathStats.work > PATH_WORK) { u.scan = 0.1; return; } // this frame's route planning is spent: next frame
        const gx = ((best % N) + 0.5) * CELL, gy = (Math.floor(best / N) + 0.5) * CELL;
        this.pathBudget--; u.goal = [gx, gy]; u.path = findPath(t, u.x, u.y, gx, gy, true);
        return;
      }
    }
  }

  // ---- side panel clicks (in panel pixels) ----
  mm = { x: 0, y: 0, s: 128 };
  minimapHit(x: number, y: number) { const m = this.mm; return x >= m.x && x < m.x + m.s && y >= m.y && y < m.y + m.s; }
  minimapPoint(): [number, number] { const m = this.mm; return toScreen(...fromMini(this.mouse.hx - m.x, this.mouse.hy - m.y, m.s)); } // a point on the minimap -> the screen
  minimapJump() { const [x, y] = this.minimapPoint(); this.centreScreen(x, y); this.vx = this.goalX; this.vy = this.goalY; }
  uiClick(btn: number) {
    const M = this.mouse, hx = M.hx, hy = M.hy;
    const radio = this.radio ? this.buttons.find((b) => b.id.startsWith('radio:') && hx > b.x && hx < b.x + b.w && hy > b.y && hy < b.y + b.h) : null;
    if (radio && btn === 0) { this.order(radio.id); audio.click(); return true; } // (the general's question floats over the battlefield)
    if (this.state === 'play' && !this.phone && this.hudx.click(hx, hy, btn)) { audio.click(); return true; } // a front's card or a badge (a phone has neither: see drawPhone)
    if (this.phone ? !this.hudRects.some((r) => hx >= r.x && hx < r.x + r.w && hy >= r.y && hy < r.y + r.h) : hx < this.HW - SB) return false; // on the battlefield
    if (btn === 0 && this.minimapHit(hx, hy) && this.aiming === 'attack') { const [x, y] = this.minimapPoint(); this.aiming = null; this.command(x, y, true); return true; } // an attack order aimed on the radar goes there
    if (btn === 0 && this.minimapHit(hx, hy) && this.aiming === 'guard') { const [x, y] = this.minimapPoint(); this.aiming = null; this.guardWith(this.groundAt(x, y), null, null); return true; } // or a guard post
    if (btn === 0 && this.minimapHit(hx, hy)) { this.minimapJump(); M.down = true; M.sx = M.x; M.sy = M.y; M.onMap = true; return true; }
    if (btn === 2 && this.minimapHit(hx, hy)) { const [x, y] = this.minimapPoint(); this.command(x, y); return true; }
    const hit = (r: { x: number; y: number; w: number; h: number }) => { const on = hx > r.x && hx < r.x + r.w && hy > r.y && hy < r.y + r.h; if (on && TOUCH) { this.flash = { x: r.x, y: r.y, w: r.w, h: r.h, t: performance.now() }; this.buzz(8); } return on; };
    for (const b of this.buttons) if (hit(b)) { if (b.id === 'pause') { this.state = 'paused'; this.menuHot = 0; } else if (b.id === 'trayMore') this.trayMore = !this.trayMore; else if (b.id === 'placeOk') { if (this.placing) this.orderBlock([this.placeAt(this.placing)]); } else this.order(b.id); audio.click(); return true; } // (the sheet's locked tile is the page's own; and a phone's BUILD HERE sends the spot its ghost was left, which only the page knows: the rules only see the finger, on the button)
    for (const c of this.chips) if (hit(c) && c.all) { this.select(this.army().filter((u) => u.type === c.type), false); return true; } // nothing selected: pick every one of this kind
    for (const c of this.chips) if (hit(c)) { const keep = this.selected().filter((u) => u.type === c.type); this.select(keep, false); if (keep.length) this.centre(keep.reduce((a, u) => a + u.x, 0) / keep.length, keep.reduce((a, u) => a + u.y, 0) / keep.length); return true; } // keep only this type, and go to them
    for (const tb of this.tabs) if (hit(tb) && this.phone) { // (a phone's BUILD opens and closes the tray; its pages switch inside it)
      if (tb.id === 'build') this.tray = this.tray && this.tray !== 'factory' ? null : this.general ? 'general' : this.buildTab; else if (tb.id === 'train') this.tray = this.tray === 'factory' ? null : 'factory'; else if (tb.id !== 'general') { this.tray = tb.id; this.buildTab = tb.id; } // (TRAIN: the picked factory's own units; BUILD over them: the build pages)
      audio.click(); return true;
    }
    for (const tb of this.tabs) if (hit(tb)) { this.buildTab = tb.id as 'structure' | 'unit'; if (this.selBld && this.prod.queues[this.selBld.type]) this.selBld = null; audio.click(); return true; }
    for (const sl of this.slots) if (hit(sl)) { this.buildClick(sl.def, btn); return true; }
    return true;
  }
}

// A tileable sheet of soft cloud shadow.
function makeClouds() {
  const S = 512, c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d')!, img = ctx.createImageData(S, S), d = img.data;
  const h = (x: number, y: number, s: number) => { x = ((x % s) + s) % s; y = ((y % s) + s) % s; const n = dm.sin(x * 127.1 + y * 311.7 + s) * 43758.5453; return n - Math.floor(n); };
  const vn = (x: number, y: number, cells: number) => {
    const f = S / cells, fx = x / f, fy = y / f, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
    return (h(ix, iy, cells) * (1 - u) + h(ix + 1, iy, cells) * u) * (1 - v) + (h(ix, iy + 1, cells) * (1 - u) + h(ix + 1, iy + 1, cells) * u) * v;
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const n = vn(x, y, 4) * 0.6 + vn(x, y, 9) * 0.3 + vn(x, y, 23) * 0.1;
    const k = (y * S + x) * 4;
    // smooth, soft-edged and see-through: no dither pattern to crawl over sprite shadows
    d[k] = 8; d[k + 1] = 14; d[k + 2] = 22; d[k + 3] = Math.max(0, Math.min(1, (n - 0.53) / 0.1)) * 54;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}


// A list's units filed by square of side L (by their places in the list), to find those within L of a point without checking every one:
// near gives the places that pass a test among the nine squares round it, in list order (as going down the whole list would)
class Filed {
  cells = new Map<number, number[]>();
  constructor(us: Unit[], private L: number) { us.forEach((u, i) => { const k = this.key(Math.floor(u.x / L), Math.floor(u.y / L)), l = this.cells.get(k); if (l) l.push(i); else this.cells.set(k, [i]); }); }
  key(cx: number, cy: number) { return (cx + 4096) * 8192 + cy + 4096; }
  near(x: number, y: number, ok: (i: number) => boolean) {
    const cx = Math.floor(x / this.L), cy = Math.floor(y / this.L), out: number[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of this.cells.get(this.key(cx + dx, cy + dy)) ?? []) if (ok(i)) out.push(i);
    return out.sort((a, b) => a - b);
  }
}
function angDiff(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
// Yield to the browser between loading steps without waiting for a screen refresh,
// so loading keeps going even if the tab is in the background.
const chan = new MessageChannel(), waiting: (() => void)[] = [];
chan.port1.onmessage = () => waiting.shift()?.();
// The visible part of a sprite (cached), so pictures can be centred in buttons.
const trimCache = new WeakMap<Sprite, { x: number; y: number; w: number; h: number }>();
function trimBox(s: Sprite) {
  let b = trimCache.get(s);
  if (b) return b;
  const c = s.img, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  b = x1 >= x0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : { x: 0, y: 0, w: c.width, h: c.height };
  trimCache.set(s, b);
  return b;
}

let genMs = 0; // how long making the map took (for the load report)
const nextFrame = () => new Promise<void>((r) => { waiting.push(r); chan.port2.postMessage(0); });

