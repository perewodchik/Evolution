/** World grid layers and environment processes (docs/02-world.md). */
import { WorldConfig } from './config';
import { Ledger } from './ledger';
import { Rng } from './rng';

export const WALL = -1;

export const enum Terrain { Plain = 0, Dark = 1, Shallow = 2, Rock = 3 }

export class World {
  readonly W: number;
  readonly H: number;
  readonly N: number;
  /** 0 empty, >0 organism slot+1, -1 wall */
  occ: Int32Array;
  terrain: Uint8Array;
  /** base light map (0..65535) before season/drift */
  lightBase: Uint16Array;
  light: Uint16Array;
  nutrient: Int32Array;
  detritus: Int32Array;
  detritusEnergy: Int32Array;
  meat: Int32Array;
  meatEnergy: Int32Array;
  parasites: Uint16Array;
  parasiteKey: Uint32Array;
  /** light drift offset */
  ox = 0;
  oy = 0;

  constructor(readonly cfg: WorldConfig) {
    this.W = cfg.width; this.H = cfg.height; this.N = this.W * this.H;
    this.occ = new Int32Array(this.N);
    this.terrain = new Uint8Array(this.N);
    this.lightBase = new Uint16Array(this.N);
    this.light = new Uint16Array(this.N);
    this.nutrient = new Int32Array(this.N);
    this.detritus = new Int32Array(this.N);
    this.detritusEnergy = new Int32Array(this.N);
    this.meat = new Int32Array(this.N);
    this.meatEnergy = new Int32Array(this.N);
    this.parasites = new Uint16Array(this.N);
    this.parasiteKey = new Uint32Array(this.N);
    // 4-neighbour table in DIR order (up, right, down, left) on the torus
    this.nb4 = new Int32Array(this.N * 4);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const i = (y * this.W + x) * 4;
      this.nb4[i] = this.idx(x, y - 1); this.nb4[i + 1] = this.idx(x + 1, y);
      this.nb4[i + 2] = this.idx(x, y + 1); this.nb4[i + 3] = this.idx(x - 1, y);
    }
    this.nb9 = new Int32Array(this.N * 9);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const i = (y * this.W + x) * 9;
      for (let k = 0; k < 9; k++) this.nb9[i + k] = this.idx(x + (k % 3) - 1, y + Math.floor(k / 3) - 1);
    }
  }
  /** 3×3 neighbourhood table: nb9[i*9+k], row-major from top-left, k=4 is the cell itself */
  readonly nb9: Int32Array;
  /** neighbour table: nb4[i*4+k] is the cell next to i in direction k */
  readonly nb4: Int32Array;
  /** temporary light modifiers (eclipse/flash, docs/02 §2.8): circle (x, y, r) × f until tick `until` */
  lightEvents: { x: number; y: number; r: number; f: number; until: number }[] = [];
  /** cells holding free parasites (upper bound; recounted by parasitesDecay) */
  freeParasites = 0;

  idx(x: number, y: number): number {
    const W = this.W, H = this.H;
    x %= W; if (x < 0) x += W;
    y %= H; if (y < 0) y += H;
    return y * W + x;
  }

  /** Generate terrain, light and soil from seed. */
  generate(rng: Rng): void {
    const { cfg } = this;
    const lightNoise = valueNoise(this.W, this.H, cfg.lightScale, 3, rng);
    const soilNoise = valueNoise(this.W, this.H, cfg.lightScale * 0.7, 3, rng);
    const terrNoise = valueNoise(this.W, this.H, cfg.lightScale * 1.3, 2, rng);
    let soilSum = 0;
    if (cfg.flat) { lightNoise.fill(1); soilNoise.fill(0.5); terrNoise.fill(1); }
    for (let i = 0; i < this.N; i++) {
      const l = cfg.lightMin + (cfg.lightMax - cfg.lightMin) * lightNoise[i];
      this.lightBase[i] = Math.round(Math.min(1, Math.max(0, l)) * 65535);
      soilSum += 0.25 + soilNoise[i];
    }
    const total = cfg.nutrientPerCell * this.N;
    let assigned = 0;
    for (let i = 0; i < this.N; i++) {
      const v = Math.floor(total * (0.25 + soilNoise[i]) / soilSum);
      this.nutrient[i] = v; assigned += v;
    }
    // distribute integer remainder deterministically
    for (let i = 0; assigned < total; i = (i + 7919) % this.N) { this.nutrient[i]++; assigned++; }
    // biomes from terrain noise: rock < wall, dark band next, shallow at the top end (docs/02 §2.5)
    for (let i = 0; i < this.N && !cfg.flat; i++) {
      const v = terrNoise[i];
      if (v >= cfg.wallFraction && v < cfg.wallFraction + cfg.darkFraction) this.terrain[i] = Terrain.Dark;
      else if (v > 1 - cfg.shallowFraction) {
        this.terrain[i] = Terrain.Shallow;
        // shallow water: poor soil — move 70% of its nutrient to the nearest cell (conserved)
        const mv = Math.floor(this.nutrient[i] * 0.7);
        this.nutrient[i] -= mv; this.nutrient[(i + 1) % this.N] += mv;
      }
    }
    // island ridges (docs/02 §2.5): thin walls along a contour of their own noise, with gaps as passages.
    // Generated after everything else so worlds without islands are unchanged.
    const ridge = cfg.islands > 0 && !cfg.flat;
    if (ridge) {
      const rn = valueNoise(this.W, this.H, cfg.lightScale * 0.5, 2, rng);
      const gap = valueNoise(this.W, this.H, Math.max(4, cfg.lightScale * 0.12), 1, rng);
      for (let i = 0; i < this.N; i++) {
        if (Math.abs(rn[i] - 0.5) < cfg.islands && gap[i] < 0.9) { this.terrain[i] = Terrain.Rock; this.occ[i] = WALL; }
      }
    }
    if (cfg.wallFraction > 0 || ridge) {
      for (let i = 0; i < this.N; i++) {
        if (terrNoise[i] < cfg.wallFraction) {
          this.terrain[i] = Terrain.Rock;
          this.occ[i] = WALL;
        }
      }
      // walls hold no soil: move it to neighbour cells (conserve)
      for (let i = 0; i < this.N; i++) {
        if (this.occ[i] === WALL && this.nutrient[i] > 0) {
          const j = this.findNonWall(i);
          this.nutrient[j] += this.nutrient[i];
          this.nutrient[i] = 0;
        }
      }
    }
    this.updateLight(0);
  }

  private findNonWall(i: number): number {
    const x0 = i % this.W, y0 = (i / this.W) | 0;
    for (let r = 1; r < Math.max(this.W, this.H); r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const j = this.idx(x0 + dx, y0 + dy);
        if (this.occ[j] !== WALL) return j;
      }
    }
    return i;
  }

  /** Season and drift (docs/02 §2.2). */
  updateLight(tick: number): void {
    const { cfg } = this;
    const phase = (2 * Math.PI * tick) / cfg.seasonLength;
    const season = 1 + cfg.seasonAmp * Math.sin(phase);
    // drift: offset moves along a direction that rotates once per 4 seasons
    const year = tick / cfg.seasonLength;
    const ang = (2 * Math.PI * Math.floor(year / 4)) / 7;
    this.ox = Math.round(Math.cos(ang) * cfg.lightDrift * year);
    this.oy = Math.round(Math.sin(ang) * cfg.lightDrift * year);
    const W = this.W;
    this.lightEvents = this.lightEvents.filter((e) => e.until > tick);
    for (let y = 0; y < this.H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (this.occ[i] === WALL) { this.light[i] = 0; continue; }
        let v = this.lightBase[this.idx(x + this.ox, y + this.oy)] * season;
        if (this.terrain[i] === Terrain.Dark) v *= 0.1;
        else if (this.terrain[i] === Terrain.Shallow) v *= 1.2;
        for (const e of this.lightEvents) {
          let dx = Math.abs(x - e.x), dy = Math.abs(y - e.y);
          if (dx > W / 2) dx = W - dx;
          if (dy > this.H / 2) dy = this.H - dy;
          if (dx * dx + dy * dy <= e.r * e.r) v *= e.f;
        }
        this.light[i] = v > 65535 ? 65535 : v < 0 ? 0 : Math.round(v);
      }
    }
  }

  /** Dead matter decays to soil; its energy dissipates (docs/02 §2.3). */
  decay(ledger: Ledger): void {
    const b = this.cfg.balance;
    const { detritus, detritusEnergy, meat, meatEnergy, nutrient } = this;
    const step = (v: number, rate: number) => Math.max(1, Math.floor((v * rate) / 65536));
    for (let i = 0; i < this.N; i++) {
      if (detritus[i] > 0) { const m = step(detritus[i], b.decayMatter); detritus[i] -= m; nutrient[i] += m; }
      if (detritusEnergy[i] > 0) {
        const e = detritus[i] === 0 ? detritusEnergy[i] : Math.min(detritusEnergy[i], step(detritusEnergy[i], b.decayEnergyDetritus));
        detritusEnergy[i] -= e; ledger.dissipate(e, 'decay');
      }
      if (meat[i] > 0) { const m = step(meat[i], b.decayMatter); meat[i] -= m; nutrient[i] += m; }
      if (meatEnergy[i] > 0) {
        const e = meat[i] === 0 ? meatEnergy[i] : Math.min(meatEnergy[i], step(meatEnergy[i], b.decayEnergyMeat));
        meatEnergy[i] -= e; ledger.dissipate(e, 'decay');
      }
    }
  }

  /** Conservative integer diffusion of soil nutrient. */
  diffuseNutrient(): void {
    const k = this.cfg.balance.nutrientDiff;
    const n = this.nutrient, W = this.W, H = this.H;
    const delta = new Int32Array(this.N);
    for (let y = 0; y < H; y++) {
      const yd = (y + 1) % H;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (this.occ[i] === WALL) continue;
        const r = y * W + ((x + 1) % W);
        const d = yd * W + x;
        if (this.occ[r] !== WALL) {
          const f = Math.trunc(((n[i] - n[r]) * k) / 65536 / 2);
          delta[i] -= f; delta[r] += f;
        }
        if (this.occ[d] !== WALL) {
          const f = Math.trunc(((n[i] - n[d]) * k) / 65536 / 2);
          delta[i] -= f; delta[d] += f;
        }
      }
    }
    for (let i = 0; i < this.N; i++) n[i] += delta[i];
  }

  /** Take `amount` of soil nutrient near (x,y), expanding rings. Returns amount actually taken. */
  drawNutrient(x: number, y: number, amount: number): number {
    let need = amount;
    for (let r = 0; r < 32 && need > 0; r++) {
      for (let dy = -r; dy <= r && need > 0; dy++) {
        for (let dx = -r; dx <= r && need > 0; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const i = this.idx(x + dx, y + dy);
          const t = Math.min(need, this.nutrient[i]);
          this.nutrient[i] -= t; need -= t;
        }
      }
    }
    return amount - need;
  }

  sumMatter(): number {
    let s = 0;
    for (let i = 0; i < this.N; i++) s += this.nutrient[i] + this.detritus[i] + this.meat[i];
    return s;
  }

  sumDeadEnergy(): number {
    let s = 0;
    for (let i = 0; i < this.N; i++) s += this.detritusEnergy[i] + this.meatEnergy[i];
    return s;
  }
}

/** Multi-octave periodic value noise in [0,1]. */
export function valueNoise(W: number, H: number, scale: number, octaves: number, rng: Rng): Float32Array {
  const out = new Float32Array(W * H);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const gx = Math.max(1, Math.round(W / scale)), gy = Math.max(1, Math.round(H / scale));
    const grid = new Float32Array(gx * gy);
    for (let i = 0; i < grid.length; i++) grid[i] = rng.float();
    for (let y = 0; y < H; y++) {
      const fy = (y / H) * gy; const y0 = Math.floor(fy); const ty = smooth(fy - y0);
      for (let x = 0; x < W; x++) {
        const fx = (x / W) * gx; const x0 = Math.floor(fx); const tx = smooth(fx - x0);
        const a = grid[(y0 % gy) * gx + (x0 % gx)], b = grid[(y0 % gy) * gx + ((x0 + 1) % gx)];
        const c = grid[((y0 + 1) % gy) * gx + (x0 % gx)], d = grid[((y0 + 1) % gy) * gx + ((x0 + 1) % gx)];
        out[y * W + x] += amp * ((a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty);
      }
    }
    total += amp; amp *= 0.5; scale *= 0.5;
  }
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < out.length; i++) { out[i] /= total; if (out[i] < mn) mn = out[i]; if (out[i] > mx) mx = out[i]; }
  const span = mx - mn || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - mn) / span;
  return out;
}

function smooth(t: number): number { return t * t * (3 - 2 * t); }
