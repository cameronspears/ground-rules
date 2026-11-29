// Choosing a map (the map picker on the settings page, and the end screen): names, previews, recent maps, saved maps
// and the map types you've found. The page's own: the rules only ever see the seed a battle starts on.
//
// Names. A new map gets a name of three words, like AMBER FOX HOLLOW: easy to say, remember and share. The name IS the
// seed: seedFrom hashes the words to the map's 64-bit seed, as it does any words a player types, so a name always makes
// the same map, on any device, and these lists can change without moving a single map. (A typed number is its own seed,
// as before: every one of the 18 quintillion is still there.)
import { seedFrom, seedKey, kindOf, KINDS, PAINTER, WEST, N, type MapKind } from './terrain';

const A = ('AMBER ASHEN AUTUMN BITTER BLACK BLUE BOLD BRASS BRAVE BRIGHT BROKEN BRONZE BURNT CALM CEDAR CHALK CINDER CLEAR COLD COPPER CORAL CRIMSON CROOKED ' +
  'DARK DAWN DEEP DESERT DIRTY DRY DUSKY DUSTY EARLY EAST EMBER EMPTY FALLEN FAR FERAL FIERY FIRST FROSTY GENTLE GHOST GILDED GLASS GOLDEN GRAND GRASSY GREAT ' +
  'GREEN GREY HAZY HIDDEN HIGH HOLLOW HONEY HUSHED ICY IRON IVORY JADE LAST LATE LEAFY LITTLE LONELY LONG LOST LOUD LOW LUCKY MARBLE MIDDLE MISTY MOSSY ' +
  'MUDDY NARROW NORTH OAKEN OLD OPAL PALE PEARL PINE PROUD PURPLE QUIET RAGGED RAINY RED ROCKY ROSY ROUGH ROYAL RUSTY SALTY SANDY SCARLET SECRET SHADY ' +
  'SHARP SILENT SILVER SLATE SLEEPY SLOW SMOKY SNOWY SOUTH STEEP STILL STONE STORMY STRONG SUMMER SUNNY SWIFT TALL TAWNY TIN TWIN UPPER VELVET WANDER ' +
  'WARM WEST WHITE WIDE WILD WINDY WINTER WOODEN YELLOW').split(' ');
const B = ('ADDER BADGER BEAR BEE BISON BOAR CRANE CROW DEER DOVE DRAKE EAGLE ELK FALCON FERN FINCH FOX FROG GOAT GOOSE HARE HAWK HERON HORSE HOUND IBIS ' +
  'JAY KESTREL KITE LARK LION LYNX MAGPIE MARE MARTEN MOLE MOOSE MOTH NEWT OTTER OWL OX PIKE PONY QUAIL RAM RAVEN ROBIN ROOK SALMON SEAL SHREW SNAKE ' +
  'SPARROW STAG STOAT STORK SWAN TERN TOAD TROUT VIPER VOLE WASP WHALE WOLF WREN ACORN ANVIL ARROW ASPEN BANNER BARLEY BELL BIRCH BRIAR CANDLE CASTLE ' +
  'CEDAR CHAPEL CLOVER COMET CROWN DRUM ELM EMBER FEATHER FLINT FORGE GARNET HAMMER HARP HAZEL HEATHER HELM HOLLY IVY JEWEL KETTLE LANTERN LAUREL ' +
  'MAPLE MILL OAK ORCHARD PEPPER PINE POPPY QUILL REED SABRE SHIELD SPARK SPEAR SPIRE SPRUCE THISTLE THORN TOWER WAGON WILLOW YEW').split(' ');
const C = ('BAY BEND BLUFF BROOK BUTTE CAIRN CANYON CAPE COVE CRAG CREEK CREST CROSS DALE DELL DOWNS DUNES FALLS FELL FEN FIELDS FJORD FORD FORK GAP GATE ' +
  'GLADE GLEN GORGE GROVE HAVEN HEATH HEIGHTS HILL HOLLOW ISLE KEEP KNOLL LAKE LEDGE MARSH MEADOW MERE MESA MOOR NECK PASS PEAK PLAIN POINT POOL REACH ' +
  'RIDGE RISE SHORE SOUND SPRING STEPPE TARN TOR VALE VALLEY WASH WATCH WELLS WOLD WOOD').split(' ');
const any = <T,>(l: T[]) => l[crypto.getRandomValues(new Uint32Array(1))[0] % l.length]; // (dice of their own, never Math.random: a pinned match replaces that one, and picking names must not move its rolls)
export function randomName() { for (;;) { const w = [any(A), any(B), any(C)]; if (new Set(w).size === 3) return w.join(' '); } } // (no CEDAR CEDAR)

// A map as the picker knows it: its name (the words or number it came from) and its seed
export type Pick = { name: string; seed: string };
export const nameSeed = (name: string) => (/^-?\d+$/.test(name.trim()) ? seedKey(name.trim()) : seedFrom(name)); // (a number is its own seed; words are hashed)
export const pickOf = (name: string): Pick => ({ name: tidy(name), seed: nameSeed(name) });
export const tidy = (name: string) => name.trim().toUpperCase().replace(/\s+/g, ' ');
export const kindOfPick = (p: Pick): MapKind => (WEST ? KINDS[0] : kindOf(p.seed)); // (the Wild West's land is all one kind)
export const shines = (k: MapKind) => !WEST && (k.rare === 'RARE' || k.rare === 'LEGENDARY');
// A new map of a type (or any type): new names until one makes it. Which type a seed makes is only a few sums, so even a
// legendary (one map in fifty) turns up in well under a millisecond, without making a single map
export function rollMap(kind = ''): Pick { for (let i = 0; i < 100000; i++) { const p = pickOf(randomName()); if (!kind || kindOfPick(p).id === kind) return p; } return pickOf(randomName()); }
// a link that opens the game on this map (?seed= takes words or a number)
export const shareLink = (p: Pick) => `${location.origin}${location.pathname}?seed=${encodeURIComponent(p.name.toLowerCase()).replace(/%20/g, '+')}`;

// Featured maps: ten picked by hand from a hunt through a thousand seeds (each type's best, judged by eye). A name makes
// a different map for three or four players or at another size, so they're only offered for a duel at the normal size.
export const FEATURED: Pick[] = ['OLD SALMON CRAG', 'FIERY PEPPER SOUND', 'HOLLOW OTTER SOUND', 'SLOW MAGPIE WOLD', 'MARBLE SWAN SOUND',
  'MARBLE RAVEN CREST', 'GREAT EAGLE DUNES', 'FROSTY SPRUCE FORD', 'ROSY BEAR PLAIN', 'CHALK KESTREL KNOLL'].map(pickOf);
export const featuredFits = (players: number) => !WEST && players === 2 && N === 362;
// the fixed list a filter flicks through ('saved' or 'featured'), or null for a type (or any): those roll new maps
export const listOf = (filter: string, players: number): Pick[] | null => (filter === 'saved' ? savedMaps() : filter === 'featured' ? (featuredFits(players) ? FEATURED : []) : null);

// ---- what's kept between visits: recent maps, saved maps, the types you've found ----
const read = <T,>(key: string, none: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? '') ?? none; } catch { return none; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} };
export const RECENT = 30; // how many recent maps the picker remembers
export function recentMaps(): Pick[] { return read<string[]>('conquer-maps-recent', []).map(pickOf); }
export function noteRecent(p: Pick) { write('conquer-maps-recent', [...read<string[]>('conquer-maps-recent', []).filter((n) => n !== p.name), p.name].slice(-RECENT)); }
export function savedMaps(): Pick[] { return read<string[]>('conquer-maps-saved', []).map(pickOf); }
export function isSaved(p: Pick) { return read<string[]>('conquer-maps-saved', []).includes(p.name); }
export function toggleSaved(p: Pick) { const l = read<string[]>('conquer-maps-saved', []); write('conquer-maps-saved', l.includes(p.name) ? l.filter((n) => n !== p.name) : [...l, p.name]); return !l.includes(p.name); }
export function foundKinds(): Set<string> { return new Set(['classic', ...read<string[]>('conquer-maps-found', [])]); } // (CLASSIC: everyone has seen one)
export function noteFound(k: MapKind) { const f = foundKinds(); if (f.has(k.id)) return false; write('conquer-maps-found', [...f, k.id]); return true; } // true: the first of its type

// ---- previews: each map made off the page (preview.worker.ts) and shrunk to a shaded picture ----
export type Preview = { img: HTMLCanvasElement; bases: [number, number][]; mid: [number, number]; ms: number; at: number };
export class Previews {
  private worker: Worker | null = null;
  private cache = new Map<string, Preview>(); // by seed (the page's size, players and rules are fixed until it reloads)
  private queue: string[] = []; private busy = '';
  constructor(public players: number, public size: number) {}
  // the picture of this map if it's ready; otherwise it's asked for first. then: maps to make next, while you look
  get(seed: string, then: string[] = []): Preview | undefined {
    const p = this.cache.get(seed);
    this.queue = [seed, ...then].filter((s, i, l) => !this.cache.has(s) && s !== this.busy && l.indexOf(s) === i);
    this.next();
    return p;
  }
  private next() {
    if (this.busy || !this.queue.length) return;
    try { this.worker ??= new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module', name: PAINTER() }); } catch { return; }
    this.worker.onmessage = (e: MessageEvent<{ seed: string; s: number; d: Uint8ClampedArray; bases: [number, number][]; mid: [number, number]; ms: number }>) => {
      const { seed, s, d, bases, mid, ms } = e.data, img = document.createElement('canvas'); img.width = img.height = s;
      img.getContext('2d')!.putImageData(new ImageData(d as Uint8ClampedArray<ArrayBuffer>, s, s), 0, 0);
      this.cache.set(seed, { img, bases, mid, ms, at: performance.now() });
      if (this.cache.size > 80) this.cache.delete(this.cache.keys().next().value!); // (the oldest go: a picture is small, but not nothing)
      this.busy = ''; this.next();
    };
    this.busy = this.queue.shift()!;
    this.worker.postMessage({ seed: this.busy, players: this.players, s: this.size });
  }
  close() { this.worker?.terminate(); this.worker = null; this.busy = ''; }
}
