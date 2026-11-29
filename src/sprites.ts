// Everything standing on the map (trees, buildings, units, people and animals) and their shadows, drawn on the
// graphics card in two calls a frame instead of one canvas call per picture. Drawing tens of thousands of pictures
// one by one with a 2D canvas took the browser about 13 microseconds each; here the cost is the list, not the count.
//
// Pictures are copied once, the first time they're drawn, into a few big sheets (an atlas) on the card. A picture
// must not change after it's first drawn: every one that does (the light of the hour, a re-aimed shadow, a white hit
// flash) is worked out by the card here instead, from the pictures that don't.
//
// It paints like the 2D canvas it replaces: whole pixels, no smoothing, the same blending. Usage, each frame:
//   batch.begin(w, h); ...shadow()/draw()/fillRect()...; ctx.drawImage(batch.end(shadowAlpha), 0, 0)

// What the drawing code needs from a canvas: the same names, so it can draw on either
export interface Paint { fillStyle: string | CanvasGradient | CanvasPattern; globalAlpha: number; imageSmoothingEnabled: boolean; fillRect(x: number, y: number, w: number, h: number): void; drawImage(img: HTMLCanvasElement, x: number, y: number): void }

export type Img = HTMLCanvasElement;
export interface Slot { layer: number; x: number; y: number; w: number; h: number; gen: number }

export const S = 2048; const MAX_LAYERS = 16; // sheet size; at most 16 sheets (256 MB) before they're emptied and refilled
export const F = 24; // numbers per picture drawn: the six fours the vertex shader reads (dst, inv, org, srcA, srcB, col)

const VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 dst;   // the screen rectangle covered (x, y, w, h)
layout(location=2) in vec4 inv;   // screen to picture: p = inv * (screen - org) + anchor
layout(location=3) in vec4 org;   // org.xy, anchor.zw
layout(location=4) in vec4 srcA;  // sheet, x, y of the picture; mix towards B by
layout(location=5) in vec4 srcB;  // sheet, x, y of the second picture (the next light of the day), w|h packed
layout(location=6) in vec4 col;   // colour (premultiplied): a solid rectangle, or the white of a hit flash
uniform vec2 view;
out vec2 vScreen; flat out vec4 vInv; flat out vec4 vOrg; flat out vec4 vA; flat out vec4 vB; flat out vec4 vCol;
void main() {
  vec2 p = dst.xy + corner * dst.zw;
  vScreen = p; vInv = inv; vOrg = org; vA = srcA; vB = srcB; vCol = col;
  gl_Position = vec4(p.x / view.x * 2.0 - 1.0, 1.0 - p.y / view.y * 2.0, 0.0, 1.0);
}`;

// srcA.w: how far to blend to picture B (0..1), or -1 for a solid colour, -2 for a white silhouette
const FS = `#version 300 es
precision highp float; precision highp sampler2DArray;
uniform sampler2DArray sheets; uniform vec3 rim; // rim light: x, y the step toward the light, z how much a picture's edge facing it brightens (0: none)
in vec2 vScreen; flat in vec4 vInv; flat in vec4 vOrg; flat in vec4 vA; flat in vec4 vB; flat in vec4 vCol;
out vec4 o;
void main() {
  if (vA.w == -1.0) { o = vCol; return; }
  vec2 d = vScreen - vOrg.xy;
  vec2 p = floor(vec2(vInv.x * d.x + vInv.z * d.y, vInv.y * d.x + vInv.w * d.y) + vOrg.zw);
  vec2 size = vec2(floor(vB.w / 4096.0), mod(vB.w, 4096.0));
  if (p.x < 0.0 || p.y < 0.0 || p.x >= size.x || p.y >= size.y) discard;
  vec4 a = texelFetch(sheets, ivec3(int(vA.y + p.x), int(vA.z + p.y), int(vA.x)), 0);
  if (vA.w > 0.0) { vec4 b = texelFetch(sheets, ivec3(int(vB.y + p.x), int(vB.z + p.y), int(vB.x)), 0); a = b * vA.w + a * (1.0 - vA.w * b.a); }
  if (vA.w == -2.0) a = vec4(a.a);
  else if (rim.z > 0.0 && a.a > 0.5 && vInv == vec4(1, 0, 0, 1)) { // (a picture drawn as it is: not a stretched glow)
    float e = 0.0; // open air on the light's side: the edge pixel, and more softly the one inside it (a unit's outermost pixels are deepened as an outline, see LOOK.edge, so the light shows on the paint within)
    for (int k = 1; k <= 2; k++) { vec2 q = p + rim.xy * float(k); float n = q.x >= 0.0 && q.y >= 0.0 && q.x < size.x && q.y < size.y ? texelFetch(sheets, ivec3(int(vA.y + q.x), int(vA.z + q.y), int(vA.x)), 0).a : 0.0; e = max(e, (1.0 - n) * (k == 1 ? 1.0 : 0.7)); }
    a.rgb *= 1.0 + rim.z * e; // the light catches it, in its own colour
  }
  o = a * vCol.a;
}`;

// the shadow layer laid down at the day's strength
const VS2 = `#version 300 es
layout(location=0) in vec2 corner; out vec2 uv;
void main() { uv = corner; gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;
const FS2 = `#version 300 es
precision highp float; uniform sampler2D layer; uniform float alpha; in vec2 uv; out vec4 o;
void main() { o = texture(layer, uv) * alpha; }`;

// '#rgb', '#rrggbb', 'rgb(r,g,b)' and 'rgba(r,g,b,a)' read straight off (blasts fade through a new colour every frame),
// premultiplied as the card wants them; anything else is left to the browser (see rgba)
function quick(c: string): [number, number, number, number] | null {
  let r: number, g: number, b: number, a = 1;
  if (c[0] === '#') {
    const n = parseInt(c.slice(1), 16);
    if (c.length === 7) { r = n >> 16; g = (n >> 8) & 255; b = n & 255; } else if (c.length === 4) { r = ((n >> 8) & 15) * 17; g = ((n >> 4) & 15) * 17; b = (n & 15) * 17; } else return null;
  } else {
    const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(c);
    if (!m) return null;
    r = +m[1]; g = +m[2]; b = +m[3]; if (m[4] !== undefined) a = Math.max(0, Math.min(1, +m[4]));
  }
  a = Math.round(a * 255) / 255; // (as the canvas keeps it: a byte)
  return [(r / 255) * a, (g / 255) * a, (b / 255) * a, a];
}

export class SpriteBatch implements Paint {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  fillStyle: string | CanvasGradient | CanvasPattern = '#000';
  globalAlpha = 1;
  imageSmoothingEnabled = false; // (always: pixel art)
  protected prog!: WebGLProgram; protected prog2!: WebGLProgram; protected vao!: WebGLVertexArrayObject; protected quad!: WebGLVertexArrayObject; protected inst!: WebGLBuffer;
  protected tex: WebGLTexture | null = null; private layers = 0; private gen = 0;
  private slots = new WeakMap<Img, Slot>();
  private shelves: { layer: number; y: number; h: number; x: number }[] = []; private nextY: number[] = [];
  protected fbo!: WebGLFramebuffer; protected fboTex!: WebGLTexture; protected fboW = 0; protected fboH = 0;
  protected shadows = new Float32Array(F * 1024); protected ns = 0;
  protected items = new Float32Array(F * 1024); protected ni = 0;
  private colours = new Map<string, [number, number, number, number]>();
  private full = false; // the sheets ran out mid-frame: empty them before the next
  protected white!: Slot;
  protected w = 0; protected h = 0;

  constructor(canvas = document.createElement('canvas'), opaque = false) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: !opaque, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is needed to draw the battlefield');
    this.gl = gl;
    this.canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    this.canvas.addEventListener('webglcontextrestored', () => this.setup());
    this.setup();
  }

  protected compile(vs: string, fs: string) {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p); return p;
  }
  // the off-screen layer shadows are laid into, resized to the screen when it changes
  protected sizeShadowLayer(w: number, h: number) {
    if (this.fboW === w && this.fboH === h) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
    this.fboW = w; this.fboH = h;
  }

  protected setup() {
    const gl = this.gl;
    this.prog = this.compile(VS, FS); this.prog2 = this.compile(VS2, FS2);
    const corners = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray()!; gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.inst = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    for (let k = 0; k < 6; k++) { gl.enableVertexAttribArray(1 + k); gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, F * 4, k * 16); gl.vertexAttribDivisor(1 + k, 1); }
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.fbo = gl.createFramebuffer()!; this.fboTex = gl.createTexture()!; this.fboW = this.fboH = 0;
    this.tex = null; this.layers = 0; this.reset();
  }

  // empties the sheets: every picture is copied again when next drawn
  private reset() {
    this.gen++; this.shelves = []; this.nextY = []; this.full = false;
    if (!this.tex) this.grow(1); // (one sheet to start: more as pictures arrive)
    else for (let l = 0; l < this.layers; l++) this.nextY[l] = 0;
    // one white pixel, for solid rectangles (kept at the top left of the first sheet)
    const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 1, 1);
    this.white = this.place(c)!;
  }

  // more sheets: a bigger stack, the old sheets copied across so what's already placed stays put
  private grow(layers: number) {
    const gl = this.gl, old = this.tex, was = this.layers;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, S, S, layers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    if (old) {
      const rf = gl.createFramebuffer();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rf);
      for (let l = 0; l < was; l++) { gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, old, 0, l); gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, 0, 0, S, S); }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.deleteFramebuffer(rf); gl.deleteTexture(old);
    }
    for (let l = was; l < layers; l++) this.nextY[l] = 0;
    this.tex = tex; this.layers = layers;
  }

  // a spot on a sheet for this picture, copying it there the first time
  protected place(img: Img): Slot | null {
    const s = this.slots.get(img);
    if (s && s.gen === this.gen) return s;
    const w = img.width, h = img.height;
    if (!w || !h || w > S || h > S) return null;
    let at: { layer: number; x: number; y: number } | null = null;
    for (const sh of this.shelves) if (sh.h >= h && sh.h <= h * 1.5 + 4 && sh.x + w <= S) { at = { layer: sh.layer, x: sh.x, y: sh.y }; sh.x += w + 1; break; } // a shelf of about this height with room left
    if (!at) for (let l = 0; l < this.layers && !at; l++) if (this.nextY[l] + h <= S) { // a new shelf
      const sh = { layer: l, y: this.nextY[l], h, x: w + 1 }; this.nextY[l] += h + 1; this.shelves.push(sh); at = { layer: l, x: 0, y: sh.y };
    }
    if (!at) {
      if (this.layers >= MAX_LAYERS) { this.full = true; return null; }
      this.grow(Math.min(MAX_LAYERS, this.layers * 2)); return this.place(img);
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, at.x, at.y, at.layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, img);
    const slot = { ...at, w, h, gen: this.gen }; this.slots.set(img, slot);
    return slot;
  }

  protected rgba(c: string): [number, number, number, number] {
    let v = this.colours.get(c);
    if (!v && (v = quick(c))) { if (this.colours.size > 4000) this.colours.clear(); this.colours.set(c, v); }
    if (!v) {
      const g = (this.probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!);
      g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; // (the browser reads any colour the canvas could)
      const a = d[3] / 255; v = [(d[0] / 255) * a, (d[1] / 255) * a, (d[2] / 255) * a, a];
      if (this.colours.size > 4000) this.colours.clear();
      this.colours.set(c, v);
    }
    return v;
  }
  private probe: CanvasRenderingContext2D | null = null;

  get empty() { return !this.ni && !this.ns; } // nothing drawn since begin (laying its blank canvas over the screen would be a whole screen's work for nothing)
  begin(w: number, h: number) {
    if (this.full) this.reset();
    this.w = w; this.h = h; this.ns = 0; this.ni = 0; this.globalAlpha = 1;
  }

  // where the next picture's numbers go in its list (shadows or everything else), the list grown as needed
  protected next(shadow: boolean) {
    const n = shadow ? this.ns++ : this.ni++, a = shadow ? this.shadows : this.items;
    if ((n + 1) * F > a.length) { const b = new Float32Array(a.length * 2); b.set(a); if (shadow) this.shadows = b; else this.items = b; }
    return n * F;
  }

  // a picture at whole pixel (x, y), its top left; t > 0 blends towards picture b (the next light of the day)
  protected put(s: Slot, x: number, y: number, b: Slot | null, t: number, white = false) {
    const o = this.next(false), a = this.items, al = this.globalAlpha;
    a[o] = x; a[o + 1] = y; a[o + 2] = s.w; a[o + 3] = s.h;
    a[o + 4] = 1; a[o + 5] = 0; a[o + 6] = 0; a[o + 7] = 1;
    a[o + 8] = x; a[o + 9] = y; a[o + 10] = 0; a[o + 11] = 0;
    a[o + 12] = s.layer; a[o + 13] = s.x; a[o + 14] = s.y; a[o + 15] = white ? -2 : b ? t : 0;
    a[o + 16] = b ? b.layer : 0; a[o + 17] = b ? b.x : 0; a[o + 18] = b ? b.y : 0; a[o + 19] = s.w * 4096 + s.h;
    a[o + 20] = al; a[o + 21] = al; a[o + 22] = al; a[o + 23] = al;
  }

  drawImage(img: Img, x: number, y: number) {
    const s = this.place(img); if (s) this.put(s, Math.round(x), Math.round(y), null, 0);
  }
  // a picture in the light of the hour: imgs[a] blended towards imgs[b] by t, in 32 steps like the canvas did
  lit(imgs: Img[], a: number, b: number, t: number, x: number, y: number) {
    const lv = Math.round(t * 32);
    if (lv <= 0 || lv >= 32) { this.drawImage(imgs[lv <= 0 ? a : b], x, y); return; }
    const A = this.place(imgs[a]), B = this.place(imgs[b]);
    if (A && B) this.put(A, Math.round(x), Math.round(y), B, lv / 32);
  }
  // a picture as a white silhouette (hit by a blast)
  whiteOf(img: Img, x: number, y: number) {
    const s = this.place(img); if (s) this.put(s, Math.round(x), Math.round(y), null, 0, true);
  }
  private style: unknown = null; private styleRGBA: [number, number, number, number] = [0, 0, 0, 0]; // (the last colour asked for: most come in runs)
  fillRect(x: number, y: number, w: number, h: number) {
    if (w <= 0 || h <= 0) return;
    if (this.fillStyle !== this.style) { this.style = this.fillStyle; this.styleRGBA = this.rgba(this.fillStyle as string); }
    const c = this.styleRGBA, k = this.globalAlpha, o = this.next(false), a = this.items;
    a[o] = x; a[o + 1] = y; a[o + 2] = w; a[o + 3] = h; // (written out: a fill call cost more than the sixteen numbers, tens of thousands of times a frame)
    a[o + 4] = 0; a[o + 5] = 0; a[o + 6] = 0; a[o + 7] = 0; a[o + 8] = 0; a[o + 9] = 0; a[o + 10] = 0; a[o + 11] = 0;
    a[o + 12] = this.white.layer; a[o + 13] = 0; a[o + 14] = 0; a[o + 15] = -1; a[o + 16] = 0; a[o + 17] = 0; a[o + 18] = 0; a[o + 19] = 0;
    a[o + 20] = c[0] * k; a[o + 21] = c[1] * k; a[o + 22] = c[2] * k; a[o + 23] = c[3] * k;
  }
  // a shadow picture, re-aimed by m (screen pixels per baked pixel) about its anchor (ax, ay), standing at (x, y)
  shadow(img: Img, ax: number, ay: number, m: number[], x: number, y: number) {
    const s = this.place(img); if (!s) return;
    // the box it covers once turned, as the canvas version cut it: the turned corners' extremes
    const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], l = -ax, r = s.w - ax, t = -ay, b = s.h - ay;
    const xa = m0 * l, xb = m0 * r, xc = m2 * t, xd = m2 * b, ya = m1 * l, yb = m1 * r, yc = m3 * t, yd = m3 * b;
    const x0 = Math.floor(Math.min(xa, xb) + Math.min(xc, xd)), x1 = Math.max(xa, xb) + Math.max(xc, xd);
    const y0 = Math.floor(Math.min(ya, yb) + Math.min(yc, yd)), y1 = Math.max(ya, yb) + Math.max(yc, yd);
    const X = Math.round(x + x0), Y = Math.round(y + y0), det = m0 * m3 - m2 * m1;
    const o = this.next(true), a = this.shadows;
    a[o] = X; a[o + 1] = Y; a[o + 2] = Math.max(1, Math.ceil(x1) - x0); a[o + 3] = Math.max(1, Math.ceil(y1) - y0);
    a[o + 4] = m3 / det; a[o + 5] = -m1 / det; a[o + 6] = -m2 / det; a[o + 7] = m0 / det;
    a[o + 8] = X - x0; a[o + 9] = Y - y0; a[o + 10] = ax; a[o + 11] = ay;
    a[o + 12] = s.layer; a[o + 13] = s.x; a[o + 14] = s.y; a[o + 15] = 0;
    a[o + 16] = 0; a[o + 17] = 0; a[o + 18] = 0; a[o + 19] = s.w * 4096 + s.h;
    a[o + 20] = a[o + 21] = a[o + 22] = a[o + 23] = 1;
  }

  // draws the frame: the shadows as one layer at the day's strength, then everything standing, in the order given
  end(shadowAlpha: number): HTMLCanvasElement {
    const gl = this.gl, w = this.w, h = this.h;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (gl.isContextLost()) return this.canvas;
    gl.useProgram(this.prog);
    gl.uniform2f(gl.getUniformLocation(this.prog, 'view'), w, h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex); gl.uniform1i(gl.getUniformLocation(this.prog, 'sheets'), 0);
    gl.bindVertexArray(this.vao);
    if (this.ns && shadowAlpha > 0) {
      this.sizeShadowLayer(w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
      this.drawList(this.shadows, this.ns);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(this.prog2); gl.bindVertexArray(this.quad);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
      gl.uniform1i(gl.getUniformLocation(this.prog2, 'layer'), 1); gl.uniform1f(gl.getUniformLocation(this.prog2, 'alpha'), shadowAlpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.useProgram(this.prog); gl.bindVertexArray(this.vao); gl.activeTexture(gl.TEXTURE0);
    }
    this.drawList(this.items, this.ni);
    gl.bindVertexArray(null);
    return this.canvas;
  }

  protected drawList(a: Float32Array, n: number) {
    if (!n) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    gl.bufferData(gl.ARRAY_BUFFER, a.subarray(0, n * F), gl.STREAM_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }
}
