/** Pixel renderer: one pixel per world cell (docs/10 §10.1 palette). Pure, usable in worker. */
import { CELL_SPECS } from './cells';
import { LOCUS } from './genome';
import { Sim } from './sim';
import { ROLE_COLORS, roleOf } from './species';

export type ColorScheme = 'anatomy' | 'lineage' | 'species' | 'role' | 'age';
export type Overlay = 'none' | 'light' | 'nutrient' | 'dead' | 'scent' | 'parasites';

/** scent channel colours for the scent overlay */
const SCENT_RGB = [[255, 120, 60], [80, 200, 255], [180, 255, 90], [255, 90, 220]];

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
function hexRgb(c: string): [number, number, number] { const v = parseInt(c.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
const ROLE_RGB = ROLE_COLORS.map(hexRgb);

const BG = [0x0e, 0x11, 0x16];

export function renderWorld(sim: Sim, out: Uint8ClampedArray, scheme: ColorScheme, overlay: Overlay, selectedId = 0): void {
  const w = sim.world, N = w.N;
  for (let i = 0; i < N; i++) {
    let r = BG[0], g = BG[1], b = BG[2];
    if (w.occ[i] === -1) { r = 0x3a; g = 0x3f; b = 0x47; }
    else {
      if (overlay === 'light') {
        const l = w.light[i] / 65535; r += l * 70; g += l * 60; b += l * 20;
      } else if (overlay === 'scent') {
        const sf = sim.scent, si = sf.cellOf(w.W, i);
        for (let k = 0; k < sf.c.length; k++) {
          const v = Math.min(1, Math.log1p(sf.c[k][si]) / 6);
          r += v * SCENT_RGB[k][0] * 0.5; g += v * SCENT_RGB[k][1] * 0.5; b += v * SCENT_RGB[k][2] * 0.5;
        }
      } else if (overlay === 'parasites') {
        const v = Math.min(1, w.parasites[i] / 100);
        if (v > 0) { const h = (w.parasiteKey[i] % 360); const c = hslToRgb(h, 0.8, 0.5); r += v * c[0] * 0.7; g += v * c[1] * 0.7; b += v * c[2] * 0.7; }
      } else if (overlay === 'nutrient') {
        const n = Math.min(1, w.nutrient[i] / 48); r += n * 30; g += n * 60; b += n * 20;
      } else {
        const l = w.light[i] / 65535; r += l * 10; g += l * 12; b += l * 6;
      }
      const dead = w.detritus[i] + w.meat[i];
      if (dead > 0 && overlay !== 'light') {
        const d = Math.min(1, dead / 20) * (overlay === 'dead' ? 1 : 0.6);
        if (w.meat[i] > w.detritus[i]) { r += d * 0x60; g += d * 0x20; b += d * 0x20; }
        else { r += d * 0x3c; g += d * 0x2a; b += d * 0x18; }
      }
    }
    const k = i * 4;
    out[k] = r; out[k + 1] = g; out[k + 2] = b; out[k + 3] = 255;
  }
  for (const o of sim.alive) {
    const reg = o.genome.reg;
    const lr = reg[LOCUS.signalR], lg = reg[LOCUS.signalG], lb = reg[LOCUS.signalB];
    const sel = o.id === selectedId;
    let tint: [number, number, number] | null = null;
    if (scheme === 'species') tint = hslToRgb(sim.species.map.get(o.speciesId)?.hue ?? 0, 0.6, 0.52);
    else if (scheme === 'role') tint = ROLE_RGB[roleOf(o.diet)];
    else if (scheme === 'age') { const a = Math.min(1, o.age / 20000); tint = [80 + a * 175, 220 - a * 120, 255 - a * 200]; }
    for (const c of o.cells) {
      const i = w.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy));
      const k = i * 4;
      const col = CELL_SPECS[c.type].color;
      let r = (col >> 16) & 255, g = (col >> 8) & 255, b = col & 255;
      if (c.type === 10) { r = lr * o.signalOut; g = lg * o.signalOut; b = lb * o.signalOut; }
      if (scheme === 'lineage') {
        const shade = c.type === 0 ? 1.25 : 0.9;
        r = lr * shade; g = lg * shade; b = lb * shade;
      }
      if (tint) { const sh = c.type === 0 ? 1.2 : 0.9; r = tint[0] * sh; g = tint[1] * sh; b = tint[2] * sh; }
      if (sel) { r = 0x4c; g = 0xc2; b = 0xff; }
      out[k] = r; out[k + 1] = g; out[k + 2] = b;
    }
  }
}
