// The battlefield's canvas: one WebGL surface that paints like the 2D canvas it replaces, so the drawing code stays as
// it was. A 2D canvas with WebGL canvases laid over it cost a whole-screen copy for each layer, and the browser's own
// work for every layer under it (at the furthest zoom, a dozen layers of six million pixels a frame); here the whole
// frame is one chain on the graphics card.
//
// What it does, of the 2D canvas: fillStyle, globalAlpha, fillRect, drawImage (any of its three forms, through
// setTransform, smoothed or not), the composite modes the battlefield uses ('source-over', 'lighter', 'multiply' and
// 'soft-light' for whole-screen washes), save and restore, paths (moveTo, lineTo, rect, closePath) filled, stroked or
// clipped to, and getImageData for the tools. And three things the canvas did with a picture of itself, done on the card
// instead: bloom, the vignette, and laying down the shadows as one layer (layShadows).
//
// Pictures: small ones go on the batch's sheets (see sprites.ts) and must not change after they're first drawn; big ones
// (the map's tiles, the borders, the fog) get a texture each, copied again whenever touch() says they changed.
import { SpriteBatch, type Img } from './sprites';

const touched = new WeakMap<object, number>();
// a picture changed since it was last drawn (a map tile stamped, the fog worked out again): copied to the card again
export function touch(img: object) { touched.set(img, (touched.get(img) ?? 0) + 1); }

const BIG = 256; // pictures past this size get a texture of their own instead of a spot on a sheet
type State = { fill: string | CanvasGradient | CanvasPattern; alpha: number; op: string; smooth: boolean; tf: number[]; clip: boolean; lw: number; stroke: string; cap: string };
type Big = { tex: WebGLTexture; ver: number; used: number; w: number; h: number };

const VQ = `#version 300 es
layout(location=0) in vec2 corner; uniform mat3 m; uniform vec2 view; uniform vec4 uv; out vec2 vUv;
void main() { vec3 p = m * vec3(corner, 1.0); vUv = uv.xy + corner * uv.zw; gl_Position = vec4(p.x / view.x * 2.0 - 1.0, 1.0 - p.y / view.y * 2.0, 0.0, 1.0); }`;
const FQ = `#version 300 es
precision highp float; uniform sampler2D tex; uniform float alpha; in vec2 vUv; out vec4 o;
void main() { o = texture(tex, vUv) * alpha; }`;
const VT = `#version 300 es
layout(location=0) in vec2 at; uniform vec2 view;
void main() { gl_Position = vec4(at.x / view.x * 2.0 - 1.0, 1.0 - at.y / view.y * 2.0, 0.0, 1.0); }`;
const FT = `#version 300 es
precision highp float; uniform vec4 col; out vec4 o; void main() { o = col; }`;
// whole-screen passes, drawn over the screen's corners: k picks which
const VP = `#version 300 es
layout(location=0) in vec2 corner; void main() { gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;
const FP = `#version 300 es
precision highp float; uniform sampler2D scene; uniform sampler2D lights; uniform int k; uniform vec4 col; uniform vec4 v; uniform vec4 w; uniform vec2 size; out vec4 o;
float soft(float b, float s) { if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b); float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b); return b + (2.0 * s - 1.0) * (d - b); }
uint mixu(uint h) { h ^= h >> 16; h *= 0x7feb352du; h ^= h >> 15; h *= 0x846ca68bu; h ^= h >> 16; return h; }
float hash(vec2 p) { ivec2 i = ivec2(floor(p)); return float(mixu(uint(i.x) * 1597334677u ^ mixu(uint(i.y) + 0x9e3779b9u))) / 4294967295.0; }
float noise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec3 shoulder(vec3 x) { return mix(x, 0.8 + 0.2 * (1.0 - exp(-(x - 0.8) * 5.0)), step(0.8, x)); } // (over-bright eases into white instead of clipping flat)
void main() {
  if (k == 3) { // the time of day: the world lit by the sky (col.rgb in the darks, v.rgb in the lights) plus the lamps' light map, then its saturation (col.a) and contrast (v.a)
    vec3 c = texelFetch(scene, ivec2(gl_FragCoord.xy), 0).rgb, L = texelFetch(lights, ivec2(gl_FragCoord.xy), 0).rgb;
    float y = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 r = c * (mix(col.rgb, v.rgb, smoothstep(0.08, 0.7, y)) + L * w.x) + L * L * w.y; // (w.x: how strongly lamps light what's under them; w.y: how much they glow themselves)
    r = mix(vec3(dot(r, vec3(0.299, 0.587, 0.114))), r, col.a);
    o = vec4(shoulder(max((r - 0.42) * v.a + 0.42, 0.0)), 1.0);
  } else if (k == 4) { // open water: where the ground's water tag (alpha w.a) still shows, slow ripples that carry the sky's colour (col.rgb) and glints of sun or moon (w.rgb); v: the view's corner in map pixels and the time
    vec4 b = texelFetch(scene, ivec2(gl_FragCoord.xy), 0);
    float m = clamp(1.0 - abs(b.a - w.a) / 0.02, 0.0, 1.0); // (anything drawn over the water since, a unit or a shadow, has raised the alpha and wiped the tag out)
    if (m <= 0.0) { o = b; return; }
    vec2 p = floor(vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) + v.xy); float t = v.z; // (whole map pixels, so the ripples are pixel art and stay put on the map as the view moves)
    vec2 q = p * vec2(1.0, 2.0); // (the ground is drawn squashed: ripples run wide)
    float n = noise(q * vec2(0.05, 0.035) + vec2(t * 0.3, t * 0.11)) * 0.6 + noise(q * vec2(0.11, 0.07) - vec2(t * 0.21, -t * 0.27)) * 0.4;
    float band = floor(n * 6.0) / 6.0; // (in steps, as the rest of the art is shaded)
    vec3 c = b.rgb / b.a; // (the tag dimmed it a hair)
    vec3 r = mix(c, col.rgb * 0.46, 0.12 + 0.4 * band * band); // the sky in the water, more on the swells
    r += col.rgb * step(0.74, n) * 0.07; // swells catching the light
    float h = hash(p * 1.0 + 7.0), s = sin(t * 2.3 + h * 600.0);
    r = mix(r, w.rgb, step(0.985, hash(p)) * step(0.975, s) * step(0.5, n)); // now and then a pixel flashes with the sun
    o = vec4(mix(b.rgb, r, m), b.a);
  } else if (k == 0) { // soft light: the scene under a colour (col.rgb, straight; col.a its strength)
    vec4 b = texelFetch(scene, ivec2(gl_FragCoord.xy), 0);
    vec3 r = vec3(soft(b.r, col.r), soft(b.g, col.g), soft(b.b, col.b));
    o = vec4(mix(b.rgb, r, col.a), b.a);
  } else if (k == 1) { // bloom's first half: the scene shrunk (one smoothed sample a pixel, as the canvas shrinks), only what's near white kept
    vec3 c = texture(scene, gl_FragCoord.xy / size).rgb;
    o = vec4(clamp((c * 0.5 - 0.5) * 4.0 + 0.5, 0.0, 1.0), 1.0);
  } else if (k == 5) { // the BRIGHTNESS setting as the frame goes on screen: an exposure curve, (1 - e^(-a x)) / (1 - e^(-a)) with a = v.x. Black stays
    // black, the darks and middles brighten (about 1.4 times at a = 0.7) and the brights ease into white instead of burning out
    vec4 b = texelFetch(scene, ivec2(gl_FragCoord.xy), 0);
    o = vec4((1.0 - exp(-v.x * b.rgb)) / (1.0 - exp(-v.x)), b.a);
  } else { // vignette: a radial fade from white to col.rgb (v: centre x, y and the two radii), laid on by multiplying
    vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
    float t = clamp((length(p - v.xy) - v.z) / (v.w - v.z), 0.0, 1.0);
    o = vec4(mix(vec3(1.0), col.rgb, t) * col.a, col.a);
  }
}`;

export class Surface extends SpriteBatch {
  globalCompositeOperation = 'source-over';
  lineWidth = 1; strokeStyle = '#000'; lineCap = 'butt';
  private applied = 'source-over'; // the blend the card is set for
  private tf = [1, 0, 0, 1, 0, 0];
  private stack: State[] = [];
  private clipped = false;
  private paths: number[][] = [];
  private bigs = new Map<object, Big>(); private frameNo = 0;
  private qProg!: WebGLProgram; private tProg!: WebGLProgram; private pProg!: WebGLProgram; private tBuf!: WebGLBuffer; private tVao!: WebGLVertexArrayObject;
  private scene: { tex: WebGLTexture; fbo: WebGLFramebuffer }[] = []; private stencil!: WebGLRenderbuffer; private cur = 0; private sw = 0; private sh = 0;
  private small: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } | null = null;
  private loc = new Map<string, WebGLUniformLocation | null>();

  constructor(canvas: HTMLCanvasElement) {
    super(canvas, true);
    this.more(); canvas.addEventListener('webglcontextrestored', () => this.more()); // (after the batch's own set-up, which runs first)
  }

  private more() {
    const gl = this.gl;
    this.qProg = this.compile(VQ, FQ); this.tProg = this.compile(VT, FT); this.pProg = this.compile(VP, FP);
    this.tBuf = gl.createBuffer()!; this.tVao = gl.createVertexArray()!; gl.bindVertexArray(this.tVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.scene = []; this.sw = this.sh = 0; this.small = null; this.lightMap = null; this.into = null; this.bigs.clear(); this.loc.clear();
  }
  private u(p: WebGLProgram, name: string) { const k = name + (p === this.qProg ? 'q' : p === this.tProg ? 't' : p === this.pProg ? 'p' : 's'); if (!this.loc.has(k)) this.loc.set(k, this.gl.getUniformLocation(p, name)); return this.loc.get(k)!; }

  // ---- the frame ----
  begin(w: number, h: number, bg = '#000') {
    super.begin(w, h);
    const gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (this.sw !== w || this.sh !== h) this.makeScene(w, h);
    this.frameNo++; this.cur = 0; this.rimNow = [0, 0, 0]; this.stack = []; this.tf = [1, 0, 0, 1, 0, 0]; this.paths = [];
    this.globalCompositeOperation = this.applied = 'source-over'; this.imageSmoothingEnabled = false; this.clipped = false;
    gl.viewport(0, 0, w, h); gl.disable(gl.STENCIL_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene[0].fbo); const c = this.rgba(bg); gl.clearColor(c[0], c[1], c[2], 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT); gl.clearColor(0, 0, 0, 1); // (alpha 0: what's drawn raises it, which is how water() knows where open water still shows)
  }
  private makeScene(w: number, h: number) {
    const gl = this.gl;
    for (const s of this.scene) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fbo); }
    if (this.stencil) gl.deleteRenderbuffer(this.stencil);
    this.stencil = gl.createRenderbuffer()!; gl.bindRenderbuffer(gl.RENDERBUFFER, this.stencil); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
    this.scene = [0, 1].map(() => {
      const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, this.stencil);
      return { tex, fbo };
    });
    this.sw = w; this.sh = h;
  }
  private target() { this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.into?.fbo ?? this.scene[this.cur].fbo); }
  // ---- the light map ----
  // Between lightsOn and lightsOff, everything drawn goes on a layer of its own, cleared black: the lamps, fires, blasts and
  // headlights of the night as light, not paint. daylight() then lights the world by the sky plus that layer, so a lamp shows
  // the true colours of the ground under it instead of washing it orange.
  private lightMap: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } | null = null; private into: { fbo: WebGLFramebuffer } | null = null; private wasStencil = false;
  private sizeLights() {
    const gl = this.gl, w = this.w, h = this.h;
    if (this.lightMap && this.lightMap.w === w && this.lightMap.h === h) return this.lightMap;
    if (this.lightMap) { gl.deleteTexture(this.lightMap.tex); gl.deleteFramebuffer(this.lightMap.fbo); }
    const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.clearColor(0, 0, 0, 1);
    return (this.lightMap = { tex, fbo, w, h });
  }
  lightsOn() {
    this.flush();
    const gl = this.gl, m = this.sizeLights();
    this.wasStencil = gl.isEnabled(gl.STENCIL_TEST); gl.disable(gl.STENCIL_TEST); // (the light map has no clip: daylight() is clipped instead)
    gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.clearColor(0, 0, 0, 1);
    this.into = m;
  }
  lightsOff() { this.flush(); this.into = null; if (this.wasStencil) this.gl.enable(this.gl.STENCIL_TEST); }
  // Open water ripples and shows the sky: sky, the colour it reflects; glint, the sun's or moon's; tag, the alpha the ground's
  // water is painted with (terrain.ts WATER_A); vx, vy the view's corner in map pixels; t the time in seconds
  water(sky: number[], glint: number[], tag: number, vx: number, vy: number, t: number) {
    this.flush();
    const gl = this.gl, from = this.scene[this.cur], to = this.scene[1 - this.cur];
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo); gl.disable(gl.BLEND);
    const stencil = gl.isEnabled(gl.STENCIL_TEST); gl.disable(gl.STENCIL_TEST);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, from.tex);
    this.pass(4, (p) => {
      gl.uniform4f(this.u(p, 'col'), sky[0], sky[1], sky[2], 1); gl.uniform4f(this.u(p, 'w'), glint[0], glint[1], glint[2], tag / 255);
      gl.uniform4f(this.u(p, 'v'), vx, vy, t % 3600, 0); gl.uniform2f(this.u(p, 'size'), this.w, this.h); // (the time wrapped, so the ripples never lose precision in a long game)
    });
    gl.activeTexture(gl.TEXTURE0); gl.enable(gl.BLEND); if (stencil) gl.enable(gl.STENCIL_TEST); this.cur = 1 - this.cur;
  }
  // The world lit by the time of day (inside the clip, if there is one): dark parts by `low`, light parts by `high` (so shadows
  // can go cool while the sun stays warm), plus the light map at strength `lamp` (glowing a little itself at `glow`); then
  // saturation and contrast. (Call it after lightsOn/lightsOff have drawn this frame's light map.)
  daylight(low: number[], high: number[], sat: number, con: number, lamp: number, glow: number) {
    this.flush();
    const gl = this.gl, m = this.sizeLights(), from = this.scene[this.cur], to = this.scene[1 - this.cur];
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo); // (what the clip leaves out stays as it was)
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo); gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, from.tex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, m.tex);
    this.pass(3, (p) => {
      gl.uniform1i(this.u(p, 'lights'), 3);
      gl.uniform4f(this.u(p, 'col'), low[0], low[1], low[2], sat); gl.uniform4f(this.u(p, 'v'), high[0], high[1], high[2], con); gl.uniform4f(this.u(p, 'w'), lamp, glow, 0, 0);
    });
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.enable(gl.BLEND); this.cur = 1 - this.cur;
  }
  // puts the finished frame on screen, brightened by lift (the BRIGHTNESS setting's a; 0 as it is). (Done here, not by the page:
  // Safari, so every iPhone, ignored the SVG filter that did it on a WebGL canvas.)
  end(lift = 0): HTMLCanvasElement {
    this.flush();
    const gl = this.gl, w = this.w, h = this.h;
    if (lift > 0) {
      const stencil = gl.isEnabled(gl.STENCIL_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.scene[this.cur].tex);
      this.pass(5, (p) => { gl.uniform4f(this.u(p, 'v'), lift, 0, 0, 0); });
      gl.activeTexture(gl.TEXTURE0); gl.enable(gl.BLEND); if (stencil) gl.enable(gl.STENCIL_TEST);
    } else {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.scene[this.cur].fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene[this.cur].fbo); // (left bound: getImageData reads the frame from it)
    if (this.frameNo % 120 === 0) for (const [k, b] of this.bigs) if (this.frameNo - b.used > 240) { gl.deleteTexture(b.tex); this.bigs.delete(k); } // (textures not drawn for a few seconds go)
    return this.canvas;
  }
  // the frame's pixels, top row first, as the canvas gives them (for the tools)
  getImageData(x: number, y: number, w: number, h: number) {
    this.flush();
    const gl = this.gl, d = new Uint8ClampedArray(w * h * 4), row = new Uint8Array(w * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene[this.cur].fbo);
    for (let j = 0; j < h; j++) { gl.readPixels(x, this.h - 1 - (y + j), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row); d.set(row, j * w * 4); }
    return { data: d, width: w, height: h };
  }

  // ---- state ----
  save() { this.stack.push({ fill: this.fillStyle, alpha: this.globalAlpha, op: this.globalCompositeOperation, smooth: this.imageSmoothingEnabled, tf: [...this.tf], clip: this.clipped, lw: this.lineWidth, stroke: this.strokeStyle, cap: this.lineCap }); }
  restore() {
    const s = this.stack.pop(); if (!s) return;
    this.fillStyle = s.fill; this.globalAlpha = s.alpha; this.globalCompositeOperation = s.op; this.imageSmoothingEnabled = s.smooth; this.tf = s.tf; this.lineWidth = s.lw; this.strokeStyle = s.stroke; this.lineCap = s.cap;
    if (this.clipped && !s.clip) { this.flush(); this.clipped = false; this.gl.disable(this.gl.STENCIL_TEST); }
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { this.tf = [a, b, c, d, e, f]; }
  private ident() { const t = this.tf; return t[0] === 1 && t[1] === 0 && t[2] === 0 && t[3] === 1 && t[4] === 0 && t[5] === 0; }
  // draws what's waiting with the blend it was asked for (a change of blend, or anything not on the sheets, sends it first)
  private blend() {
    const op = this.globalCompositeOperation === 'soft-light' ? 'source-over' : this.globalCompositeOperation;
    if (op === this.applied) return;
    this.flush(); this.applied = op;
    const gl = this.gl;
    if (op === 'lighter') gl.blendFunc(gl.ONE, gl.ONE);
    else if (op === 'multiply') gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA); // (over an opaque screen: the colour times what's under it)
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  flush() {
    if (!this.ni) return;
    const gl = this.gl;
    this.target(); gl.useProgram(this.prog); gl.uniform2f(this.u(this.prog, 'view'), this.w, this.h); gl.uniform3f(this.u(this.prog, 'rim'), this.rimNow[0], this.rimNow[1], this.rimNow[2]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex); gl.uniform1i(this.u(this.prog, 'sheets'), 0);
    gl.bindVertexArray(this.vao); this.drawList(this.items, this.ni); gl.bindVertexArray(null);
    this.ni = 0;
  }

  // Rim light on what's drawn from here until rim(0): each picture's edge facing (dx, dy) brightens by a (0.3: a third), as a
  // low sun catches the edges of things. The time of day's grade then warms it at sunset and silvers it by the moon.
  private rimNow = [0, 0, 0];
  rim(a: number, dx = 0, dy = -1) { if (a === this.rimNow[2] && dx === this.rimNow[0] && dy === this.rimNow[1]) return; this.flush(); this.rimNow = [dx, dy, a]; }

  // ---- drawing ----
  fillRect(x: number, y: number, w: number, h: number) {
    if (this.globalCompositeOperation === 'soft-light') { this.softLight(this.fillStyle as string); return; } // (only ever a wash over the whole screen)
    this.blend(); super.fillRect(x, y, w, h);
  }
  lit(imgs: Img[], a: number, b: number, t: number, x: number, y: number) { this.blend(); super.lit(imgs, a, b, t, x, y); }
  whiteOf(img: Img, x: number, y: number) { this.blend(); super.whiteOf(img, x, y); }
  clearRect(x: number, y: number, w: number, h: number) { this.save(); this.globalCompositeOperation = 'source-over'; this.globalAlpha = 1; this.fillStyle = '#000'; this.fillRect(x, y, w, h); this.restore(); }
  drawImage(img: Img, a: number, b: number, c?: number, d?: number, e?: number, f?: number, g?: number, h?: number) {
    const iw = img.width, ih = img.height;
    let sx = 0, sy = 0, sw = iw, sh = ih, dx = a, dy = b, dw = iw, dh = ih;
    if (e !== undefined) { sx = a; sy = b; sw = c!; sh = d!; dx = e; dy = f!; dw = g!; dh = h!; } else if (c !== undefined) { dw = c; dh = d!; }
    if (!sw || !sh || !dw || !dh) return;
    this.blend();
    if (iw > BIG || ih > BIG || touched.has(img)) { this.big(img, sx, sy, sw, sh, dx, dy, dw, dh); return; }
    if (this.ident() && sx === 0 && sy === 0 && sw === iw && sh === ih && dw === iw && dh === ih) { super.drawImage(img, dx, dy); return; } // (the usual: a picture where it is, whole, as the batch has always drawn them)
    const s = this.place(img); if (!s) return;
    // screen = M * (sub-picture pixel): the transform, then the picture's own move and stretch
    const t = this.tf, kx = dw / sw, ky = dh / sh;
    const m0 = t[0] * kx, m1 = t[1] * kx, m2 = t[2] * ky, m3 = t[3] * ky, m4 = t[0] * dx + t[2] * dy + t[4], m5 = t[1] * dx + t[3] * dy + t[5];
    const xs = [0, sw * m0, sh * m2, sw * m0 + sh * m2], ys = [0, sw * m1, sh * m3, sw * m1 + sh * m3];
    const X0 = Math.floor(m4 + Math.min(...xs)), Y0 = Math.floor(m5 + Math.min(...ys)), X1 = Math.ceil(m4 + Math.max(...xs)), Y1 = Math.ceil(m5 + Math.max(...ys)), det = m0 * m3 - m2 * m1;
    if (!det) return;
    const o = this.next(false), q = this.items, al = this.globalAlpha;
    q[o] = X0; q[o + 1] = Y0; q[o + 2] = X1 - X0; q[o + 3] = Y1 - Y0;
    q[o + 4] = m3 / det; q[o + 5] = -m1 / det; q[o + 6] = -m2 / det; q[o + 7] = m0 / det;
    q[o + 8] = m4; q[o + 9] = m5; q[o + 10] = 0; q[o + 11] = 0;
    q[o + 12] = s.layer; q[o + 13] = s.x + sx; q[o + 14] = s.y + sy; q[o + 15] = 0;
    q[o + 16] = 0; q[o + 17] = 0; q[o + 18] = 0; q[o + 19] = sw * 4096 + sh;
    q[o + 20] = al; q[o + 21] = al; q[o + 22] = al; q[o + 23] = al;
  }
  // a big picture (or one that changes) from its own texture
  private big(img: Img, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) {
    this.flush();
    const gl = this.gl, ver = touched.get(img) ?? 0;
    let b = this.bigs.get(img);
    if (!b || b.ver !== ver || b.w !== img.width || b.h !== img.height) {
      if (!b) { const tex = gl.createTexture()!; b = { tex, ver: -1, used: 0, w: 0, h: 0 }; this.bigs.set(img, b); }
      gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      b.ver = ver; b.w = img.width; b.h = img.height;
    }
    b.used = this.frameNo;
    const t = this.tf, f = this.imageSmoothingEnabled ? gl.LINEAR : gl.NEAREST;
    this.target(); gl.useProgram(this.qProg);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    // the unit square's corners onto the screen: (corner * size, scaled) through the transform
    gl.uniformMatrix3fv(this.u(this.qProg, 'm'), false, [t[0] * dw, t[1] * dw, 0, t[2] * dh, t[3] * dh, 0, t[0] * dx + t[2] * dy + t[4], t[1] * dx + t[3] * dy + t[5], 1]);
    gl.uniform2f(this.u(this.qProg, 'view'), this.w, this.h);
    gl.uniform4f(this.u(this.qProg, 'uv'), sx / img.width, sy / img.height, sw / img.width, sh / img.height);
    gl.uniform1i(this.u(this.qProg, 'tex'), 1); gl.uniform1f(this.u(this.qProg, 'alpha'), this.globalAlpha);
    gl.bindVertexArray(this.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ---- paths ----
  beginPath() { this.paths = []; }
  moveTo(x: number, y: number) { this.paths.push([x, y]); }
  lineTo(x: number, y: number) { const p = this.paths[this.paths.length - 1]; if (p) p.push(x, y); else this.paths.push([x, y]); }
  closePath() { const p = this.paths[this.paths.length - 1]; if (p && p.length >= 2) this.paths.push([p[0], p[1]]); }
  rect(x: number, y: number, w: number, h: number) { this.paths.push([x, y, x + w, y, x + w, y + h, x, y + h]); }
  private tris(pts: number[], col: [number, number, number, number]) { // triangles on the screen in one colour
    if (pts.length < 6) return;
    this.flush();
    const gl = this.gl; this.target(); gl.useProgram(this.tProg);
    gl.uniform2f(this.u(this.tProg, 'view'), this.w, this.h); gl.uniform4f(this.u(this.tProg, 'col'), col[0], col[1], col[2], col[3]);
    gl.bindVertexArray(this.tVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.tBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, pts.length / 2); gl.bindVertexArray(null);
  }
  private fans() { // each shape of the path (all the battlefield's are convex) as triangles fanned from its first point
    const out: number[] = [];
    for (const p of this.paths) for (let k = 4; k + 1 < p.length; k += 2) out.push(this.tx(p[0], p[1]), this.ty(p[0], p[1]), this.tx(p[k - 2], p[k - 1]), this.ty(p[k - 2], p[k - 1]), this.tx(p[k], p[k + 1]), this.ty(p[k], p[k + 1]));
    return out;
  }
  private tx(x: number, y: number) { const t = this.tf; return t[0] * x + t[2] * y + t[4]; }
  private ty(x: number, y: number) { const t = this.tf; return t[1] * x + t[3] * y + t[5]; }
  private colour(c: string, k = 1): [number, number, number, number] { const v = this.rgba(c), a = k * this.globalAlpha; return [v[0] * a, v[1] * a, v[2] * a, v[3] * a]; }
  fill() { this.blend(); this.tris(this.fans(), this.colour(this.fillStyle as string)); }
  stroke() { // each line as a band lineWidth wide (round ends: carried on half a width)
    this.blend();
    const out: number[] = [], w = this.lineWidth / 2, ext = this.lineCap === 'butt' ? 0 : w;
    for (const p of this.paths) for (let k = 2; k + 1 < p.length; k += 2) {
      const ax = this.tx(p[k - 2], p[k - 1]), ay = this.ty(p[k - 2], p[k - 1]), bx = this.tx(p[k], p[k + 1]), by = this.ty(p[k], p[k + 1]), L = Math.hypot(bx - ax, by - ay);
      if (!L) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy * w, ny = ux * w, x0 = ax - ux * ext, y0 = ay - uy * ext, x1 = bx + ux * ext, y1 = by + uy * ext;
      out.push(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
    }
    this.tris(out, this.colour(this.strokeStyle));
  }
  clip() { // only inside the path from now on (until the restore that ends it): marked on the stencil
    this.flush();
    const gl = this.gl; this.target();
    gl.enable(gl.STENCIL_TEST); gl.clearStencil(0); gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE); gl.colorMask(false, false, false, false);
    this.tris(this.fans(), [0, 0, 0, 0]);
    gl.colorMask(true, true, true, true); gl.stencilFunc(gl.EQUAL, 1, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    this.clipped = true;
  }

  // ---- what the canvas did with a picture of itself ----
  private pass(k: number, set: (p: WebGLProgram) => void) {
    const gl = this.gl, p = this.pProg; gl.useProgram(p);
    gl.uniform1i(this.u(p, 'k'), k); gl.uniform1i(this.u(p, 'scene'), 2); set(p);
    gl.bindVertexArray(this.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
  }
  // a colour washed over the screen in 'soft-light' (inside the clip, if there is one)
  softLight(c: string) {
    this.flush();
    const gl = this.gl, v = this.rgba(c), a = v[3] * this.globalAlpha, from = this.scene[this.cur], to = this.scene[1 - this.cur];
    if (a <= 0) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo); // (what the wash misses stays as it was)
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo); gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, from.tex);
    this.pass(0, (p) => { gl.uniform4f(this.u(p, 'col'), v[0] / v[3], v[1] / v[3], v[2] / v[3], a); });
    gl.activeTexture(gl.TEXTURE0); gl.enable(gl.BLEND); this.cur = 1 - this.cur;
  }
  // light spilling off bright things: the screen shrunk to an eighth keeping what's near white, stretched back soft and added on
  bloom(strength: number) {
    this.flush();
    const gl = this.gl, bw = Math.ceil(this.w / 8), bh = Math.ceil(this.h / 8);
    if (!this.small || this.small.w !== bw || this.small.h !== bh) {
      if (this.small) { gl.deleteTexture(this.small.tex); gl.deleteFramebuffer(this.small.fbo); }
      const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, bw, bh);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.small = { tex, fbo, w: bw, h: bh };
    }
    const stencil = gl.isEnabled(gl.STENCIL_TEST); gl.disable(gl.STENCIL_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.small.fbo); gl.viewport(0, 0, bw, bh); gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.scene[this.cur].tex);
    this.pass(1, (p) => { gl.uniform2f(this.u(p, 'size'), bw, bh); });
    gl.viewport(0, 0, this.w, this.h); gl.enable(gl.BLEND); gl.activeTexture(gl.TEXTURE0);
    if (stencil) gl.enable(gl.STENCIL_TEST);
    // stretched back over the screen and a little past its edges (as the canvas did), added on
    this.save(); this.setTransform(1, 0, 0, 1, 0, 0); this.globalCompositeOperation = 'lighter'; this.globalAlpha = strength; this.blend();
    const t = this.gl, b = this.small;
    this.target(); t.useProgram(this.qProg); t.activeTexture(t.TEXTURE1); t.bindTexture(t.TEXTURE_2D, b.tex);
    t.uniformMatrix3fv(this.u(this.qProg, 'm'), false, [this.w + 8, 0, 0, 0, this.h + 8, 0, -4, -4, 1]);
    t.uniform2f(this.u(this.qProg, 'view'), this.w, this.h);
    t.uniform4f(this.u(this.qProg, 'uv'), 0, 1, 1, -1); // (the small picture is upside down, as the card keeps a drawn picture)
    t.uniform1i(this.u(this.qProg, 'tex'), 1); t.uniform1f(this.u(this.qProg, 'alpha'), strength);
    t.bindVertexArray(this.quad); t.drawArrays(t.TRIANGLE_STRIP, 0, 4); t.bindVertexArray(null); t.activeTexture(t.TEXTURE0);
    this.restore(); this.blend();
  }
  // the corners darkened a touch: a radial fade from white at r0 to colour c at r1 round (cx, cy), multiplied in at strength a
  vignette(cx: number, cy: number, r0: number, r1: number, c: string, a: number) {
    this.flush();
    const gl = this.gl, v = this.rgba(c); this.target();
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); // (it reads no picture: one left bound there could be the one drawn on, and the card refuses that draw)
    gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
    this.pass(2, (p) => { gl.uniform4f(this.u(p, 'col'), v[0], v[1], v[2], a); gl.uniform4f(this.u(p, 'v'), cx, cy, r0, r1); gl.uniform2f(this.u(p, 'size'), this.w, this.h); });
    this.applied = ''; this.blend();
  }
  // the shadows (shadow()) laid down as one layer at strength a, so overlapping shadows never stack up darker
  layShadows(a: number) {
    if (!this.ns) return;
    this.flush();
    const gl = this.gl, w = this.w, h = this.h;
    if (a > 0) {
      this.sizeShadowLayer(w, h);
      const stencil = gl.isEnabled(gl.STENCIL_TEST); gl.disable(gl.STENCIL_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.clearColor(0, 0, 0, 1);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog); gl.uniform2f(this.u(this.prog, 'view'), w, h); gl.uniform3f(this.u(this.prog, 'rim'), 0, 0, 0); // (shadows have no rim)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex); gl.uniform1i(this.u(this.prog, 'sheets'), 0);
      gl.bindVertexArray(this.vao); this.drawList(this.shadows, this.ns);
      this.target(); gl.useProgram(this.prog2); gl.bindVertexArray(this.quad);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
      gl.uniform1i(this.u(this.prog2, 'layer'), 1); gl.uniform1f(this.u(this.prog2, 'alpha'), a);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0);
      if (stencil) gl.enable(gl.STENCIL_TEST);
      this.applied = ''; this.blend();
    }
    this.ns = 0;
  }
}
