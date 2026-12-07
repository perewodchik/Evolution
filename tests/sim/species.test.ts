import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';
import { roleOf } from '../../src/sim/species';

describe('species (OB-4)', () => {
  it('species counts match living organisms and new species appear', () => {
    const sim = new Sim(defaultConfig({ seed: 2, width: 64, height: 64, initialOrganisms: 60 }));
    for (let t = 0; t < 6000; t++) sim.step();
    const counts = new Map<number, number>();
    for (const o of sim.alive) counts.set(o.speciesId, (counts.get(o.speciesId) ?? 0) + 1);
    for (const s of sim.species.map.values()) expect(s.count).toBe(counts.get(s.id) ?? 0);
    expect(sim.species.map.size).toBeGreaterThan(1);
    expect(sim.stats2.series.tick.length).toBe(12);
  });

  it('roles from diet', () => {
    expect(roleOf([100, 0, 0, 0, 0])).toBe(0);
    expect(roleOf([0, 100, 0, 0, 0])).toBe(1);
    expect(roleOf([0, 0, 100, 0, 0])).toBe(2);
    expect(roleOf([0, 0, 0, 100, 0])).toBe(3);
    expect(roleOf([0, 0, 0, 0, 100])).toBe(4);
    expect(roleOf([50, 50, 0, 0, 0])).toBe(5);
  });
});
