import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/sim/config';
import { Sim } from '../../src/sim/sim';
import { restoreSnapshot, snapshotFromJSON, snapshotToJSON, takeSnapshot } from '../../src/sim/snapshot';

describe('snapshots (CT-6)', () => {
  it('restored sim continues bit-identically', () => {
    const a = new Sim(defaultConfig({ seed: 8, width: 64, height: 64, initialOrganisms: 60 }));
    for (let t = 0; t < 1500; t++) a.step();
    const snap = takeSnapshot(a);
    for (let t = 0; t < 1500; t++) a.step();
    const b = restoreSnapshot(snap);
    expect(b.matterNow()).toBe(b.totalMatter);
    for (let t = 0; t < 1500; t++) b.step();
    expect(b.tick).toBe(a.tick);
    expect(b.hash()).toBe(a.hash());
  });

  it('survives JSON file round-trip', () => {
    const a = new Sim(defaultConfig({ seed: 9, width: 48, height: 48, initialOrganisms: 40 }));
    for (let t = 0; t < 800; t++) a.step();
    const text = snapshotToJSON(takeSnapshot(a));
    const b = restoreSnapshot(snapshotFromJSON(text));
    for (let t = 0; t < 500; t++) { a.step(); b.step(); }
    expect(b.hash()).toBe(a.hash());
  });
});
