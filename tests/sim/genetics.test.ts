import { describe, expect, it } from 'vitest';
import { CellType } from '../../src/sim/cells';
import { defaultConfig } from '../../src/sim/config';
import { compatibility, matchBits } from '../../src/sim/genetics';
import { LOCUS, startGenome } from '../../src/sim/genome';
import { Rng } from '../../src/sim/rng';
import { Sim } from '../../src/sim/sim';

describe('gene exchange (EV-8, EV-9)', () => {
  it('compatibility falls with distance', () => {
    expect(compatibility(0)).toBe(1);
    expect(compatibility(1.5)).toBeCloseTo(0.25);
    expect(compatibility(3)).toBe(0);
  });

  it('touching organisms with exchange genes produce recombinant offspring', () => {
    const cfg = defaultConfig({ seed: 3, width: 32, height: 32, initialOrganisms: 0, flat: true, seasonAmp: 0, reseed: false, parasites: false });
    const sim = new Sim(cfg);
    let h = 1;
    const mk = () => {
      const g = startGenome(new Rng(9), () => h++);
      g.reg[LOCUS.donateRate] = 1; g.reg[LOCUS.acceptRate] = 1; g.reg[LOCUS.recombRate] = 1;
      return g;
    };
    const body = [{ type: CellType.Nucleus, dx: 0, dy: 0, dir: 0 }, { type: CellType.Photo, dx: 0, dy: -1, dir: 0 }];
    sim.spawn(mk(), 10, 10, 0, body, 800, 30);
    sim.spawn(mk(), 11, 10, 0, body, 800, 30);
    for (let t = 0; t < 400; t++) sim.step();
    expect(sim.exchanges).toBeGreaterThan(0);
    expect(sim.recombinantBirths).toBeGreaterThan(0);
    expect(sim.alive.some((o) => o.mateId > 0)).toBe(true);
  });

  it('starting organisms never exchange genes (genes start at 0)', () => {
    const sim = new Sim(defaultConfig({ seed: 4, width: 48, height: 48, initialOrganisms: 40 }));
    for (let t = 0; t < 300; t++) sim.step();
    // mutations may make rates slightly positive later; at the start nothing happens
    expect(sim.recombinantBirths).toBe(0);
  });
});

describe('parasites (EV-10)', () => {
  it('matchBits counts equal bits', () => {
    expect(matchBits(0, 0)).toBe(32);
    expect(matchBits(0xffffffff, 0)).toBe(0);
    expect(matchBits(0b1011, 0b0011)).toBe(31);
  });
});
