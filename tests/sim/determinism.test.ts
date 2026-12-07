import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';

describe('determinism (A7, CT-5)', () => {
  it('same seed gives identical state hash', () => {
    const run = (seed: number) => {
      const sim = new Sim(defaultConfig({ seed, width: 64, height: 64, initialOrganisms: 50 }));
      const hashes: number[] = [];
      for (let t = 0; t < 2000; t++) { sim.step(); if (t % 500 === 499) hashes.push(sim.hash()); }
      return hashes;
    };
    const a = run(42), b = run(42), c = run(43);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
});
