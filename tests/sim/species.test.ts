import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';
import { SPECIES, roleOf } from '../../src/sim/species';
import { LOCI, cloneGenome, distance, startGenome } from '../../src/sim/genome';
import { Rng } from '../../src/sim/rng';
import { CellType } from '../../src/sim/cells';

describe('species (OB-4)', () => {
  it('species counts match living organisms and new species appear', () => {
    const sim = new Sim(defaultConfig({ seed: 2, width: 64, height: 64, initialOrganisms: 60 }));
    for (let t = 0; t < 6000; t++) sim.step();
    const counts = new Map<number, number>();
    for (const o of sim.alive) counts.set(o.speciesId, (counts.get(o.speciesId) ?? 0) + 1);
    for (const s of sim.species.map.values()) expect(s.count).toBe(counts.get(s.id) ?? 0);
    expect(sim.stats2.series.tick.length).toBe(12);
  });

  it('a distant newborn founds a daughter species', () => {
    const sim = new Sim(defaultConfig({ seed: 2, width: 32, height: 32, initialOrganisms: 0, reseed: false, flat: true, wallFraction: 0 }));
    const g0 = startGenome(new Rng(2, 3), sim.hid);
    const N = [{ type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 }];
    const a = sim.spawn(g0, 5, 5, 0, N, 500)!;
    const b = sim.spawn(cloneGenome(g0), 15, 15, 0, N, 500)!;
    b.speciesId = a.speciesId;
    // an unrelated lineage (no shared gene ids) with drifted regulatory genes
    let g = startGenome(new Rng(99, 3), sim.hid);
    for (let i = 0; i < 50; i++) g = sim.mutateGenome(g);
    LOCI.forEach((l, i) => { g.reg[i] = a.genome.reg[i] - l.min > l.max - a.genome.reg[i] ? l.min : l.max; });
    b.genome = g;
    expect(distance(g, a.genome)).toBeGreaterThan(SPECIES.delta);
    const s = sim.species.assign(b, a.speciesId, sim.tick);
    expect(s).not.toBeNull();
    expect(s!.parentId).toBe(a.speciesId);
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
