import { describe, expect, it } from 'vitest';
import { IN, OUT, compileBrain } from '../../src/sim/brain';
import { GeneKind, Genome, LOCI, LOCUS } from '../../src/sim/genome';

function genome(modBias: number | null): Genome {
  const reg = new Float64Array(LOCI.map((l) => l.start));
  reg[LOCUS.learnRate] = 0.1;
  const genes: Genome['genes'] = [
    { kind: GeneKind.Synapse, hid: 1, origin: 0, enabled: true, from: -(IN.bias + 1), to: -(OUT.move + 1), weight: 0.5, plastic: 1 },
  ];
  if (modBias !== null) genes.push({ kind: GeneKind.Neuron, hid: 2, origin: 0, enabled: true, bias: modBias, act: 0, mod: true });
  return { reg, lock: 0, genes };
}

describe('brain plasticity (docs/06 §6.5)', () => {
  it('Hebbian change is gated by a neuromodulator neuron', () => {
    const plain = compileBrain(genome(null))!;
    const silent = compileBrain(genome(0))!;
    const active = compileBrain(genome(3))!;
    for (const b of [plain, silent, active]) for (let t = 0; t < 20; t++) { b.cur[IN.bias] = 1; b.step(); }
    expect(plain.w[0]).toBeGreaterThan(0.5);
    expect(silent.w[0]).toBeCloseTo(0.5, 6);
    expect(active.w[0]).toBeGreaterThan(0.5);
  });
});
