/** Deterministic PRNG (sfc32) with independent streams. No Math.random in sim. */
export class Rng {
  a: number; b: number; c: number; d: number;

  constructor(seed: number, stream = 0) {
    // splitmix32 to initialise state from (seed, stream)
    let s = (seed ^ Math.imul(stream + 1, 0x9e3779b9)) >>> 0;
    const next = () => {
      s = (s + 0x9e3779b9) >>> 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.a = next(); this.b = next(); this.c = next(); this.d = next();
    for (let i = 0; i < 12; i++) this.u32();
  }

  u32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) >>> 0;
    return t;
  }

  /** float in [0,1) */
  float(): number { return this.u32() / 4294967296; }

  /** integer in [0,n) */
  int(n: number): number { return Math.floor(this.float() * n); }

  chance(p: number): boolean { return this.float() < p; }

  /** approx. standard normal (Irwin–Hall, deterministic) */
  gauss(): number {
    let s = 0;
    for (let i = 0; i < 6; i++) s += this.float();
    return (s - 3) * Math.SQRT2;
  }

  shuffle<T>(arr: T[]): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
  }

  getState(): number[] { return [this.a, this.b, this.c, this.d]; }
  setState(s: number[]): void { [this.a, this.b, this.c, this.d] = s; }
}

/** FNV-1a 32-bit incremental hasher. */
export class Hasher {
  h = 0x811c9dc5;
  int(v: number): this {
    v |= 0;
    for (let i = 0; i < 4; i++) {
      this.h ^= (v >>> (i * 8)) & 0xff;
      this.h = Math.imul(this.h, 0x01000193) >>> 0;
    }
    return this;
  }
  array(a: ArrayLike<number>): this {
    for (let i = 0; i < a.length; i++) this.int(a[i]);
    return this;
  }
  num(v: number): this {
    // hash float bits deterministically
    const f = new Float64Array([v]);
    const u = new Int32Array(f.buffer);
    return this.int(u[0]).int(u[1]);
  }
  digest(): number { return this.h >>> 0; }
}
