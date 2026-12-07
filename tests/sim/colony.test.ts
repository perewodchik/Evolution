import { describe, expect, it } from 'vitest';
import { CellType } from '../../src/sim/cells';
import { colonies, link, shareEnergy, updateLinks } from '../../src/sim/colony';
import { defaultConfig } from '../../src/sim/config';
import { LOCUS, startGenome } from '../../src/sim/genome';
import { Sim } from '../../src/sim/sim';
import { Rng } from '../../src/sim/rng';
import { moveAll } from '../../src/sim/animals';

const N = { type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 };
const flat = { flat: true, wallFraction: 0, initialOrganisms: 0, reseed: false, parasites: false };

describe('colonies (docs/03 §3.7)', () => {
  it('linked organisms move together as one rigid body; separated ones unlink', () => {
    const sim = new Sim(defaultConfig({ seed: 1, width: 32, height: 32, ...flat }));
    const g = startGenome(new Rng(1, 3), sim.hid);
    const a = sim.spawn(g, 10, 10, 0, [N, { type: CellType.Flagellum, dx: 0, dy: 1, dir: 2 }], 5000, 0)!;
    const b = sim.spawn(g, 11, 10, 0, [N], 5000, 0)!;
    link(a, b);
    a.genome.reg[LOCUS.rhythmPeriod] = 1e9; a.genome.reg[LOCUS.rhythmPhase] = 0.25; // flagellum always on
    b.genome = { ...b.genome, reg: new Float64Array(b.genome.reg) };
    b.genome.reg[LOCUS.rhythmPeriod] = 1e9; b.genome.reg[LOCUS.rhythmPhase] = 0.75;
    let moved = false;
    for (let t = 0; t < 20; t++) {
      const order = sim.alive.slice();
      const byId = updateLinks(sim, order);
      expect(a.links).toContain(b.id);
      const ax = a.x, bx = b.x, ay = a.y, by = b.y;
      moveAll(sim, order, colonies(order, byId));
      expect(a.x - ax).toBe(b.x - bx);
      expect(a.y - ay).toBe(b.y - by);
      if (a.y !== ay) moved = true;
    }
    expect(moved).toBe(true);
    // pull them apart: link breaks
    sim.world.occ[b.cells[0].wi!] = 0;
    b.x += 5; b.cells[0].wi = sim.world.idx(b.x, b.y); sim.world.occ[b.cells[0].wi] = b.slot + 1;
    updateLinks(sim, sim.alive.slice());
    expect(a.links).not.toContain(b.id);
    expect(b.links).not.toContain(a.id);
  });

  it('energy flows from rich to poor only by the donor gene, conserving the total', () => {
    const sim = new Sim(defaultConfig({ seed: 1, width: 32, height: 32, ...flat }));
    const g = startGenome(new Rng(1, 3), sim.hid);
    const a = sim.spawn(g, 10, 10, 0, [N], 900, 0)!;
    const b = sim.spawn({ ...g, reg: new Float64Array(g.reg) }, 11, 10, 0, [N], 100, 0)!;
    link(a, b);
    const total = a.energy + b.energy;
    const byId = updateLinks(sim, sim.alive.slice());
    a.genome.reg[LOCUS.shareRate] = 0;
    shareEnergy(sim.alive, byId);
    expect(a.energy).toBe(900);
    a.genome.reg[LOCUS.shareRate] = 1;
    shareEnergy(sim.alive, byId);
    expect(a.energy).toBeLessThan(900);
    expect(a.energy + b.energy).toBe(total);
  });
});
