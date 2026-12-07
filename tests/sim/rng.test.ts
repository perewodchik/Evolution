import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/sim/rng';

describe('rng', () => {
  it('is deterministic per seed and stream', () => {
    const a = new Rng(1, 0), b = new Rng(1, 0), c = new Rng(1, 1);
    const sa = Array.from({ length: 5 }, () => a.u32());
    expect(Array.from({ length: 5 }, () => b.u32())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.u32())).not.toEqual(sa);
  });
  it('int is roughly uniform', () => {
    const r = new Rng(3); const n = [0, 0, 0, 0];
    for (let i = 0; i < 40000; i++) n[r.int(4)]++;
    for (const v of n) expect(Math.abs(v - 10000)).toBeLessThan(500);
  });
});
