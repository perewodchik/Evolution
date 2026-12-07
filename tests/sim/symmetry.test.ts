import { describe, expect, it } from 'vitest';
import { CellType, rotX, rotY } from '../../src/sim/cells';
import { defaultConfig } from '../../src/sim/config';
import { GeneKind, LOCUS, startGenome } from '../../src/sim/genome';
import { Rng } from '../../src/sim/rng';
import { Sim } from '../../src/sim/sim';

function flatSim(seed = 1) {
  const cfg = defaultConfig({ seed, width: 64, height: 64, initialOrganisms: 0, flat: true, seasonAmp: 0, reseed: false });
  cfg.balance.baseMortality = 0;
  cfg.balance.agingRate = 0;
  cfg.balance.minZygoteEnergy = 1e12; // no reproduction
  return new Sim(cfg);
}

function swimmerGenome() {
  let h = 1;
  const g = startGenome(new Rng(5), () => h++);
  g.genes = []; // body given explicitly, no growth
  g.reg[LOCUS.rhythmPeriod] = 10;
  g.reg[LOCUS.rhythmPhase] = 0.1;
  return g;
}

// asymmetric body: nucleus, photo forward, two flagella (one off-axis) -> moves and turns
const BODY = [
  { type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 },
  { type: CellType.Photo, dx: 0, dy: -1, dir: 0 },
  { type: CellType.Flagellum, dx: 0, dy: 1, dir: 0 },
  { type: CellType.Flagellum, dx: 1, dy: 0, dir: 0 },
];

describe('isotropy (A3)', () => {
  it('same organism in 4 rotations follows rotated trajectories', () => {
    const results: { dx: number; dy: number; drot: number; energy: number }[] = [];
    for (let r = 0; r < 4; r++) {
      const sim = flatSim();
      const o = sim.spawn(swimmerGenome(), 32, 32, r, BODY, 1000, 40)!;
      expect(o).not.toBeNull();
      const path: string[] = [];
      for (let t = 0; t < 120; t++) {
        sim.step();
        // displacement in the organism's initial frame
        let dx = o.x - 32, dy = o.y - 32;
        if (dx > 32) dx -= 64; if (dx < -32) dx += 64; if (dy > 32) dy -= 64; if (dy < -32) dy += 64;
        path.push(`${rotX(dx, dy, 4 - r)},${rotY(dx, dy, 4 - r)},${(o.rot - r + 4) & 3}`);
      }
      const last = path[path.length - 1].split(',').map(Number);
      results.push({ dx: last[0], dy: last[1], drot: last[2], energy: o.energy });
    }
    for (let r = 1; r < 4; r++) expect(results[r]).toEqual(results[0]);
    // it actually moved
    expect(Math.abs(results[0].dx) + Math.abs(results[0].dy) + results[0].drot).toBeGreaterThan(0);
  });

  it('development grows the same shape in any rotation', () => {
    const shapes: string[] = [];
    for (let r = 0; r < 4; r++) {
      const sim = flatSim();
      let h = 1;
      const g = startGenome(new Rng(5), () => h++);
      g.genes.push({ kind: GeneKind.Grow, hid: 100, origin: 0, enabled: true, src: CellType.Photo, dMin: 1, dMax: 3, aMin: -8, aMax: 8, lMin: 0, lMax: 8, ageMin: 0, type: CellType.Photo, dir: 1, orient: 1, mirror: true });
      g.genes.push({ kind: GeneKind.Grow, hid: 101, origin: 0, enabled: true, src: CellType.Nucleus, dMin: 0, dMax: 0, aMin: -8, aMax: 8, lMin: 0, lMax: 8, ageMin: 0, type: CellType.Root, dir: 2, orient: 2, mirror: false });
      const o = sim.spawn(g, 32, 32, r, [{ type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 }], 1000, 200)!;
      for (let t = 0; t < 200; t++) sim.step();
      shapes.push(o.cells.map((c) => `${c.type}@${c.dx},${c.dy}>${c.dir}`).sort().join(' '));
    }
    expect(shapes[0].split(' ').length).toBeGreaterThan(3);
    for (let r = 1; r < 4; r++) expect(shapes[r]).toBe(shapes[0]);
  });
});

describe('order independence (A2)', () => {
  it('two mouths on one meat cell get equal shares regardless of order', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const sim = flatSim(seed);
      const g = swimmerGenome();
      // mouths face each other across cell (32,32)
      const a = sim.spawn(g, 30, 32, 1, [{ type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 }, { type: CellType.Mouth, dx: 0, dy: -1, dir: 0 }], 500)!;
      const b = sim.spawn(g, 34, 32, 3, [{ type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 }, { type: CellType.Mouth, dx: 0, dy: -1, dir: 0 }], 500)!;
      const t = sim.world.idx(32, 32);
      const got = sim.world.drawNutrient(10, 10, 20);
      sim.world.meat[t] += got; sim.world.meatEnergy[t] += sim.ledger.inject(2000);
      const ma = a.matter, mb = b.matter;
      sim.step();
      expect(a.matter - ma).toBe(b.matter - mb);
      expect(a.matter - ma).toBeGreaterThan(0);
    }
  });

  it('two organisms moving into the same cell are both blocked', () => {
    const sim = flatSim();
    const g = swimmerGenome();
    g.reg[LOCUS.rhythmPhase] = 0.1;
    // single-flagellum movers heading toward each other with one free cell between
    const body = [{ type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 }, { type: CellType.Flagellum, dx: 0, dy: 1, dir: 0 }];
    const a = sim.spawn(g, 30, 32, 1, body, 1000)!; // faces right
    const b = sim.spawn(g, 34, 32, 3, body, 1000)!; // faces left
    for (let t = 0; t < 30; t++) sim.step();
    // symmetric: equal distance from the middle
    expect(32 - a.x).toBe(b.x - 32);
    expect(a.x).toBeLessThan(32);
  });
});
