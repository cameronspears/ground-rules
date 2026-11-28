// Works out the land's shadows for a new sun off the page (see hills.ts): the heights once, then a sun at a time.
import { hillRows } from './hills';

let H: Float32Array = new Float32Array(0), M = 0, top = 0;
self.onmessage = (e: MessageEvent<{ H?: Float32Array; M?: number; top?: number; d?: [number, number]; step?: number }>) => {
  const m = e.data;
  if (m.H) { H = m.H; M = m.M!; top = m.top!; }
  if (!m.d) return;
  const px = new Uint8ClampedArray(M * M * 4);
  hillRows(H, M, top, m.d[0], m.d[1], 0, M, px);
  (self as unknown as Worker).postMessage({ step: m.step, px }, [px.buffer]);
};
