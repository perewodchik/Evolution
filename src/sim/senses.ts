/** Sensors and chemical signals (docs/06 §6.2, docs/02 §2.4). */
import { CELL_SPECS, CellType, DIR_DX, DIR_DY } from './cells';
import { Brain, IN, OUT, SCENT_K } from './brain';
import { LOCUS } from './genome';
import { Organism } from './organism';
import type { Sim } from './sim';

export const EYE_RANGE = 12;

/** Scent field at half resolution, K channels (Float32, deterministic order of operations). */
export class ScentField {
  readonly SW: number;
  readonly SH: number;
  c: Float32Array[];
  private tmp: Float32Array;
  constructor(W: number, H: number, public diffusion = 0.2, public decay = 0.02) {
    this.SW = Math.max(1, W >> 1); this.SH = Math.max(1, H >> 1);
    this.c = Array.from({ length: SCENT_K }, () => new Float32Array(this.SW * this.SH));
    this.tmp = new Float32Array(this.SW * this.SH);
  }
  cellOf(W: number, i: number): number {
    const x = i % W, y = (i - x) / W;
    return Math.min(this.SH - 1, y >> 1) * this.SW + Math.min(this.SW - 1, x >> 1);
  }
  add(k: number, si: number, v: number) { this.c[k][si] += v; }
  step(): void {
    const { SW, SH, diffusion: D, decay } = this;
    for (let k = 0; k < SCENT_K; k++) {
      const a = this.c[k], t = this.tmp;
      for (let y = 0; y < SH; y++) {
        const yu = (y === 0 ? SH - 1 : y - 1) * SW, yd = (y === SH - 1 ? 0 : y + 1) * SW, yr = y * SW;
        for (let x = 0; x < SW; x++) {
          const xl = x === 0 ? SW - 1 : x - 1, xr = x === SW - 1 ? 0 : x + 1;
          const v = a[yr + x];
          const lap = a[yr + xl] + a[yr + xr] + a[yu + x] + a[yd + x] - 4 * v;
          const n = (v + D * 0.25 * lap) * (1 - decay);
          t[yr + x] = n < 1e-4 ? 0 : n;
        }
      }
      this.c[k] = t; this.tmp = a;
    }
  }
}

/** Emit scents: meat smells in channel 0 (physics); organisms emit their base scent and signal-cell scent. */
export function emitScents(sim: Sim, order: Organism[]): void {
  const w = sim.world, sf = sim.scent;
  // meat: sample every 4th cell row-major offset by tick for cost (deterministic)
  const off = sim.tick & 3;
  for (let i = off; i < w.N; i += 4) if (w.meat[i] > 0) sf.add(0, sf.cellOf(w.W, i), w.meat[i] * 0.02 * 4);
  for (const o of order) {
    if (!o.alive) continue;
    const g = o.genome.reg;
    const ch = g[LOCUS.scentChannel] | 0;
    let amount = g[LOCUS.scentRate] * 2;
    const signalCells = o.countType(CellType.Signal);
    if (signalCells) amount += signalCells * 4 * o.scentOut;
    if (amount <= 0) continue;
    const cost = Math.ceil(amount);
    if (o.energy < cost) continue;
    o.energy -= sim.ledger.dissipate(cost, 'other');
    sf.add(ch, sf.cellOf(w.W, w.idx(o.x, o.y)), amount);
  }
}

const tmpRGB = [0, 0, 0];
function colorOfCell(sim: Sim, occ: number, i: number): number[] {
  const o = sim.orgs[occ - 1]!;
  const c = o.cells.find((x) => x.wi === i);
  if (c && c.type === CellType.Signal) {
    const g = o.genome.reg, br = o.signalOut;
    tmpRGB[0] = (g[LOCUS.signalR] / 255) * br; tmpRGB[1] = (g[LOCUS.signalG] / 255) * br; tmpRGB[2] = (g[LOCUS.signalB] / 255) * br;
  } else {
    const col = CELL_SPECS[c ? c.type : 0].color;
    tmpRGB[0] = ((col >> 16) & 255) / 255; tmpRGB[1] = ((col >> 8) & 255) / 255; tmpRGB[2] = (col & 255) / 255;
  }
  return tmpRGB;
}

function kin(a: Organism, b: Organism): number {
  const ga = a.genome.reg, gb = b.genome.reg;
  const d = Math.abs(ga[LOCUS.signalR] - gb[LOCUS.signalR]) + Math.abs(ga[LOCUS.signalG] - gb[LOCUS.signalG]) + Math.abs(ga[LOCUS.signalB] - gb[LOCUS.signalB]);
  return 1 - (2 * d) / (255 * 3);
}

/** Fill brain inputs for organism o (docs/06 §6.2). */
export function fillInputs(sim: Sim, o: Organism, brain: Brain): void {
  const inp = brain.inputs, w = sim.world, g = o.genome.reg;
  inp.fill(0, 0, 46);
  inp[IN.bias] = 1;
  inp[IN.osc] = Math.sin(2 * Math.PI * (o.age / g[LOCUS.rhythmPeriod] + g[LOCUS.rhythmPhase]));
  inp[IN.energy] = o.capacity ? o.energy / o.capacity : 0;
  inp[IN.matter] = Math.min(1, o.matter / Math.max(1, o.bodyMatter));
  inp[IN.damage] = Math.min(1, o.damage / sim.cfg.balance.damageScale);
  inp[IN.age] = Math.min(1, o.age / 20000);
  inp[IN.infection] = Math.min(1, o.infection / 1000);
  inp[IN.hasPacket] = o.packet ? 1 : 0;
  inp[IN.light] = w.light[w.idx(o.x, o.y)] / 65535;
  inp[IN.hurt] = o.hurt > 0 ? 1 : 0;
  for (let s = 0; s < 4; s++) if (o.touch & (1 << s)) inp[IN.touch + s] = 1;
  const self = o.slot + 1;
  for (const c of o.cells) {
    if (c.defect) continue;
    if (c.type === CellType.Eye) {
      const k = (c.dir + o.rot) & 3;
      let x = o.wx(c.dx, c.dy), y = o.wy(c.dx, c.dy);
      for (let d = 1; d <= EYE_RANGE; d++) {
        x += DIR_DX[k]; y += DIR_DY[k];
        const i = w.idx(x, y);
        const v = w.occ[i];
        if (v === self) continue;
        let rgb: number[] | null = null, kv = 0;
        if (v > 0) { rgb = colorOfCell(sim, v, i); kv = kin(o, sim.orgs[v - 1]!); }
        else if (v === -1) { tmpRGB[0] = tmpRGB[1] = tmpRGB[2] = 0.25; rgb = tmpRGB; }
        else if (w.meat[i] > 0) { tmpRGB[0] = 0.48; tmpRGB[1] = 0.18; tmpRGB[2] = 0.18; rgb = tmpRGB; }
        else if (w.detritus[i] > 0) { tmpRGB[0] = 0.29; tmpRGB[1] = 0.23; tmpRGB[2] = 0.16; rgb = tmpRGB; }
        if (!rgb) continue;
        const base = IN.eye + c.dir * 5;
        const dist = 1 - (d - 1) / EYE_RANGE;
        if (dist > inp[base]) {
          inp[base] = dist; inp[base + 1] = rgb[0]; inp[base + 2] = rgb[1]; inp[base + 3] = rgb[2]; inp[base + 4] = kv;
        }
        break;
      }
    } else if (c.type === CellType.Nose) {
      const sf = sim.scent;
      const si = sf.cellOf(w.W, c.wi!);
      const sx = si % sf.SW, sy = (si - sx) / sf.SW;
      const L = sy * sf.SW + (sx === 0 ? sf.SW - 1 : sx - 1), R = sy * sf.SW + (sx === sf.SW - 1 ? 0 : sx + 1);
      const U = (sy === 0 ? sf.SH - 1 : sy - 1) * sf.SW + sx, D = (sy === sf.SH - 1 ? 0 : sy + 1) * sf.SW + sx;
      for (let k = 0; k < SCENT_K; k++) {
        const a = sf.c[k];
        const v = a[si];
        inp[IN.smell + k] = Math.max(inp[IN.smell + k], Math.log1p(v) / 8);
        const gx = (a[R] - a[L]) / (v + 1), gy = (a[D] - a[U]) / (v + 1);
        // world gradient → body frame (forward = -y)
        let bx = gx, by = gy;
        switch (o.rot) { case 1: bx = gy; by = -gx; break; case 2: bx = -gx; by = -gy; break; case 3: bx = -gy; by = gx; break; }
        inp[IN.smellGrad + k * 2] = Math.max(-1, Math.min(1, bx));
        inp[IN.smellGrad + k * 2 + 1] = Math.max(-1, Math.min(1, -by));
      }
    }
  }
}

/** Read brain outputs into organism control state; defaults when an output is unconnected. */
export function readOutputs(o: Organism, brain: Brain | null): void {
  if (!brain) { o.ctlMove = NaN; o.ctlTurn = NaN; o.eatOut = 1; o.attackOut = 0; o.reproOut = 0; o.mateOut = 0; o.signalOut = 1; o.scentOut = 1; o.attachOut = 0; o.detachOut = 0; return; }
  const con = brain.connected;
  o.ctlMove = con[OUT.move] || con[OUT.turn] ? brain.out(OUT.move) : NaN;
  o.ctlTurn = con[OUT.move] || con[OUT.turn] ? brain.out(OUT.turn) : NaN;
  o.eatOut = con[OUT.eat] ? brain.out(OUT.eat) : 1;
  o.attackOut = con[OUT.attack] ? brain.out(OUT.attack) : 0;
  o.reproOut = con[OUT.reproduce] ? brain.out(OUT.reproduce) : 0;
  o.mateOut = con[OUT.mate] ? brain.out(OUT.mate) : 0;
  o.signalOut = con[OUT.signal] ? Math.max(0, brain.out(OUT.signal)) : 1;
  o.scentOut = con[OUT.scent] ? Math.max(0, brain.out(OUT.scent)) : 1;
  o.attachOut = con[OUT.attach] ? brain.out(OUT.attach) : 0;
  o.detachOut = con[OUT.detach] ? brain.out(OUT.detach) : 0;
}
