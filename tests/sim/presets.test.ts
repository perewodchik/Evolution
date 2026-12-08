import { describe, expect, it } from 'vitest';
import { PRESETS, defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';

describe('world presets (CT-9)', () => {
  for (const [key, p] of Object.entries(PRESETS)) {
    it(`${key} runs and conserves matter`, () => {
      const sim = new Sim(defaultConfig({ ...p.patch, seed: 3, width: 48, height: 48, initialOrganisms: 40 }));
      const M = sim.totalMatter;
      for (let t = 0; t < 400; t++) sim.step();
      expect(sim.matterNow()).toBe(M);
      expect(sim.alive.length).toBeGreaterThan(0);
    });
  }
});

describe('scheduled catastrophes (CT-4)', () => {
  it('fire on schedule, conserve matter and stay deterministic', () => {
    const run = () => {
      const sim = new Sim(defaultConfig({ seed: 4, width: 48, height: 48, initialOrganisms: 40, catastropheInterval: 500 }));
      const M = sim.totalMatter;
      for (let t = 0; t < 2001; t++) sim.step();
      expect(sim.matterNow()).toBe(M);
      return sim;
    };
    const a = run(), b = run();
    expect(a.events.filter((e) => e.kind === 'catastrophe').length).toBe(4);
    expect(a.hash()).toBe(b.hash());
  });
});
