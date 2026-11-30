import type { Surface } from './surface';
// The game's finish (the time of day's own grade is SKY in game.ts): a light colour grade, a soft bloom off bright things and a
// faint vignette, laid over the world after the time of day and before health bars, words and the fog.
// Each piece is one number here (0, or false, turns it off) so any of them can go without the others.
export const LOOK = {
  contrast: 1.06, saturate: 1.06, bright: 1.02, // the grade (1 = as painted), done by the browser as it shows the picture
  bloom: 0.2, // light spilling off fire, flashes and bright roofs
  vignette: 0.15, // the corners darken a touch
  glow: 0.5, // fire, blasts and muzzle flashes glow by day too (they always do at night)
  ring: true, // big blasts throw a pale shock ring
  edge: true, // things that turn (units, turrets, people, cars) have their outer pixels deepened (baked at load)
  smooth: true, // art shaded in smooth steps, not five hard ones with a checker where they meet (baked at load)
  night: 0.2, // how far the night's darkness is lifted toward daylight (lights still burn as at full night)
};

// The screen's filter, set only when it changes. (Read back, the browser's copy never matches what was set: it quotes the
// url() of a url() filter. Comparing with that set the filter afresh every frame, and the screen stuttered and
// flashed black while the browser rebuilt it.)
const filters = new WeakMap<HTMLCanvasElement, string>();
export function setFilter(c: HTMLCanvasElement, f: string) { if (filters.get(c) !== f) { filters.set(c, f); c.style.filter = f; } }

// VW: the width the battlefield shows in, left of the side panel (the vignette centres on it); dark: 0 by day, 1 at night;
// also: canvases laid over the battlefield, graded the same
export function grade(s: Surface, W: number, H: number, VW: number, dark: number, ...also: HTMLCanvasElement[]) {
  const L = LOOK;
  if (L.bloom > 0) s.bloom(L.bloom * (1 + dark)); // (twice as strong at night, when lights glow) bright parts only, shrunk to an eighth, then stretched back soft and added on
  // the grade itself is left to the browser as it puts the picture on screen: free there, where
  // redrawing the picture through a filter cost more than everything else here put together
  const f = `contrast(${L.contrast}) saturate(${L.saturate}) brightness(${L.bright})`;
  for (const c of [s.canvas, ...also]) setFilter(c, f);
  if (L.vignette > 0) s.vignette(VW / 2, H / 2, Math.min(VW, H) * 0.35, Math.hypot(VW, H) * 0.55, '#464050', L.vignette);
  void W;
}
