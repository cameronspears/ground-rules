// Makes a map from its seed off the page and sends back a small shaded picture of it, for the map picker (maps.ts).
// Making one takes a few tenths of a second: here the page never stutters while you flick through maps.
import { Terrain, N } from './terrain';

self.onmessage = (e: MessageEvent<{ seed: string; players: number; s: number }>) => {
  const { seed, players, s } = e.data, t0 = performance.now(), t = new Terrain(seed, players), d = t.miniPixels(s, true);
  const bases = t.bases.map(([x, y]) => t.toMini(x, y, s)), mid = t.toMini((N - 1) / 2, (N - 1) / 2, s);
  (self as unknown as Worker).postMessage({ seed, players, s, d, bases, mid, kind: t.kind.id, ms: Math.round(performance.now() - t0) }, [d.buffer]);
};
