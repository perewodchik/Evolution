import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';

describe('world light events (docs/02 §2.8)', () => {
  it('an eclipse darkens its circle only for its duration', () => {
    const sim = new Sim(defaultConfig({ seed: 3, width: 32, height: 32, flat: true, wallFraction: 0, initialOrganisms: 0, reseed: false }));
    const w = sim.world;
    w.updateLight(0);
    const i = w.idx(10, 10), far = w.idx(25, 25);
    const before = w.light[i], farBefore = w.light[far];
    w.lightEvents.push({ x: 10, y: 10, r: 3, f: 0.1, until: 100 });
    w.updateLight(0);
    expect(w.light[i]).toBeLessThan(before * 0.2);
    expect(w.light[far]).toBe(farBefore);
    w.updateLight(100);
    expect(w.lightEvents.length).toBe(0);
    expect(Math.abs(w.light[i] - before)).toBeLessThanOrEqual(before * 0.02 + 1);
  });
});
