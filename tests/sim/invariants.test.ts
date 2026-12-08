import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';

const slow = !!process.env.SLOW;

describe('conservation (A1, EV-2, EV-3)', () => {
  for (const seed of slow ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3]) {
    it(`matter and energy are conserved exactly, seed ${seed}`, () => {
      const sim = new Sim(defaultConfig({ seed, width: 64, height: 64, initialOrganisms: 60 }));
      const M = sim.totalMatter;
      let E = sim.totalEnergy();
      let lastLight = sim.ledger.lightIn, lastInj = sim.ledger.injected, lastDiss = sim.ledger.totalDissipated();
      const ticks = slow ? 20000 : 3000;
      for (let t = 0; t < ticks; t++) {
        sim.step();
        if (t % 100 === 0 || t === ticks - 1) {
          expect(sim.matterNow()).toBe(M);
          const E2 = sim.totalEnergy();
          const light = sim.ledger.lightIn, inj = sim.ledger.injected, diss = sim.ledger.totalDissipated();
          expect(E2).toBe(E + (light - lastLight) + (inj - lastInj) - (diss - lastDiss));
          E = E2; lastLight = light; lastInj = inj; lastDiss = diss;
          for (const o of sim.alive) {
            expect(o.energy).toBeGreaterThanOrEqual(0);
            expect(o.matter).toBeGreaterThanOrEqual(0);
            expect(o.energy).toBeLessThanOrEqual(o.capacity);
          }
        }
      }
    });
  }

  it('world arrays never go negative', () => {
    const sim = new Sim(defaultConfig({ seed: 11, width: 48, height: 48, initialOrganisms: 40 }));
    for (let t = 0; t < 2000; t++) sim.step();
    const w = sim.world;
    for (let i = 0; i < w.N; i++) {
      expect(w.nutrient[i] >= 0 && w.detritus[i] >= 0 && w.meat[i] >= 0 && w.detritusEnergy[i] >= 0 && w.meatEnergy[i] >= 0).toBe(true);
    }
  });

  it('occupancy grid matches organism bodies', () => {
    const sim = new Sim(defaultConfig({ seed: 5, width: 48, height: 48, initialOrganisms: 40 }));
    for (let t = 0; t < 1500; t++) sim.step();
    const w = sim.world;
    let occupied = 0;
    for (let i = 0; i < w.N; i++) if (w.occ[i] > 0) occupied++;
    let cells = 0;
    for (const o of sim.alive) {
      for (const c of o.cells) {
        cells++;
        expect(w.occ[w.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy))]).toBe(o.slot + 1);
      }
    }
    expect(occupied).toBe(cells);
  });
});

describe('incremental crown (shading)', () => {
  it('matches a full recomputation after a long run', () => {
    const sim = new Sim(defaultConfig({ seed: 5, width: 48, height: 48 }));
    for (let t = 0; t < 3000; t++) sim.step();
    const inc = sim.crown.slice();
    sim.rebuildCrown();
    expect(Array.from(inc)).toEqual(Array.from(sim.crown));
  });
});
