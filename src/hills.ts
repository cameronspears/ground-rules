// The land's own shadows (see Game.updateHillShade): for each texel of the raised-ground height map, whether higher
// ground between it and the sun hides it. Worked out in a worker of its own (hills.worker.ts) whenever the sun moves on a
// step, or, with no workers, a sliver a frame on the page: the same code either way, so the same shadows.
// H: heights (M by M texels), top: the highest, [dx, dy]: ground texels per pixel of height toward the sun; rows y0..y1-1
// written into d (RGBA: a cool blue, opaque where shaded).
export function hillRows(H: Float32Array, M: number, top: number, dx: number, dy: number, y0: number, y1: number, d: Uint8ClampedArray) {
  const dl = Math.hypot(dx, dy), dk = dl > 0 ? 0.8 / dl : 1e9; // a step of most of a texel along the ground
  for (let y = y0; y < y1; y++) for (let x = 0; x < M; x++) {
    const i = y * M + x, hp = H[i]; let dark = 0;
    for (let k = dk * 0.5; k <= top - hp; k += dk) {
      const qx = Math.round(x - dx * k), qy = Math.round(y - dy * k);
      if (qx < 0 || qy < 0 || qx >= M || qy >= M) break;
      if (H[qy * M + qx] >= hp + k) { dark = 255; break; }
    }
    d[i * 4] = 64; d[i * 4 + 1] = 78; d[i * 4 + 2] = 118; d[i * 4 + 3] = dark;
  }
}
