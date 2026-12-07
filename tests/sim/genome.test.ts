import { describe, expect, it } from 'vitest';
import { CellType } from '../../src/sim/cells';
import { GeneKind, GrowGene, distance, mutate, recombine, startGenome, LOCI, LOCUS } from '../../src/sim/genome';
import { Rng } from '../../src/sim/rng';

const mk = () => {
  let hid = 1;
  const nextHid = () => hid++;
  const rng = new Rng(7);
  return { rng, nextHid, ctx: { rng, nextHid, cellTypes: [CellType.Photo, CellType.Root, CellType.Store], neural: true, inputs: 10, outputs: 5 } };
};

describe('genome', () => {
  it('distance is 0 to itself and symmetric', () => {
    const { rng, nextHid, ctx } = mk();
    const a = startGenome(rng, nextHid);
    let b = a;
    for (let i = 0; i < 30; i++) b = mutate(b, ctx).genome;
    expect(distance(a, a)).toBe(0);
    expect(distance(a, b)).toBeCloseTo(distance(b, a), 10);
    expect(distance(a, b)).toBeGreaterThan(0);
  });

  it('mutation keeps loci in range and does not alias the parent', () => {
    const { rng, nextHid, ctx } = mk();
    let g = startGenome(rng, nextHid);
    const parentGenes = JSON.stringify(g.genes);
    const parent = g;
    for (let i = 0; i < 500; i++) g = mutate(g, ctx).genome;
    expect(JSON.stringify(parent.genes)).toBe(parentGenes);
    LOCI.forEach((s, i) => {
      expect(g.reg[i]).toBeGreaterThanOrEqual(s.min);
      expect(g.reg[i]).toBeLessThanOrEqual(s.max);
    });
    expect(g.reg[LOCUS.mutationRate]).toBeGreaterThanOrEqual(0.02);
  });

  it('genome length has no systematic upward bias (R7)', () => {
    const { rng, nextHid, ctx } = mk();
    // neutral drift: average length change per mutation step around zero
    let total = 0;
    const base = startGenome(rng, nextHid);
    for (let k = 0; k < 400; k++) {
      let g = base;
      for (let i = 0; i < 5; i++) g = mutate(g, { ...ctx, neural: false }).genome;
      total += g.genes.length - base.genes.length;
    }
    const meanChange = total / 400;
    // only new-random-gene adds without a matching delete rate; allow small drift
    expect(Math.abs(meanChange)).toBeLessThan(0.6);
  });

  it('recombination of identical parents returns the same genes', () => {
    const { rng, nextHid } = mk();
    const a = startGenome(rng, nextHid);
    const r = recombine(a, a, rng);
    expect(r.genes.map((g) => g.hid)).toEqual(a.genes.map((g) => g.hid));
  });

  it('recombination mixes donor-only genes', () => {
    const { rng, nextHid } = mk();
    const a = startGenome(rng, nextHid);
    const b = { ...a, genes: [...a.genes, { ...(a.genes[0] as GrowGene), hid: 999, type: CellType.Root }] };
    let seen = 0;
    for (let i = 0; i < 100; i++) if (recombine(a, b, rng).genes.some((g) => g.hid === 999)) seen++;
    expect(seen).toBeGreaterThan(20);
    expect(seen).toBeLessThan(80);
    expect(a.genes[0].kind).toBe(GeneKind.Grow);
  });
});
