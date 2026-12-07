/** Time series sampled every statsInterval ticks (docs/11 §11.1). */
import { CellType } from './cells';
import { LOCUS } from './genome';
import type { Sim } from './sim';
import { roleOf } from './species';

export const SERIES_KEYS = [
  'tick', 'population', 'species', 'shannon',
  'role0', 'role1', 'role2', 'role3', 'role4', 'role5',
  'meanCells', 'maxCells', 'meanSynapses', 'brains', 'movers', 'eyes',
  'mutationRate', 'recombRate', 'donateRate', 'acceptRate', 'divThreshold', 'repairInvestment', 'learnRate', 'genomeLength',
  'recombFraction', 'exchanges', 'infected', 'births', 'deaths',
  'matterBody', 'matterFree', 'matterDead', 'matterSoil',
  'lightIn', 'dissipated',
  'novelty', 'persistentGenes', 'ecology', 'colonial', 'meanColony',
] as const;
export type SeriesKey = (typeof SERIES_KEYS)[number];

export class Stats {
  interval = 500;
  series: Record<SeriesKey, number[]> = Object.fromEntries(SERIES_KEYS.map((k) => [k, []])) as unknown as Record<SeriesKey, number[]>;
  /** Muller samples: tick → [speciesId, count][] */
  muller: { tick: number; counts: [number, number][] }[] = [];
  // window counters
  births = 0; deaths = 0; recomb = 0; exchanges = 0; lightIn = 0; dissipated = 0;
  private lastDissipated = 0;
  private lastLight = 0;
  /** phenotype hashes ever seen with ≥2 carriers (novelty, docs/08 §8.4) */
  seenPhenotypes = new Set<number>();
  /** gene hid → consecutive samples carried by ≥5% of population */
  geneStreak = new Map<number, number>();
  /** samples in a row with zero novelty */
  stagnant = 0;

  record(sim: Sim): void {
    const alive = sim.alive;
    const n = alive.length;
    const roles = [0, 0, 0, 0, 0, 0, 0];
    let cells = 0, maxCells = 0, syn = 0, brains = 0, movers = 0, eyes = 0, genes = 0, infected = 0, colonial = 0, linkSum = 0;
    const loci = [LOCUS.mutationRate, LOCUS.recombRate, LOCUS.donateRate, LOCUS.acceptRate, LOCUS.divThreshold, LOCUS.repairInvestment, LOCUS.learnRate];
    const lsum = loci.map(() => 0);
    let free = 0, body = 0;
    for (const o of alive) {
      roles[roleOf(o.diet)]++;
      cells += o.cells.length; if (o.cells.length > maxCells) maxCells = o.cells.length;
      if (o.brain) { brains++; syn += o.brain.synapses; }
      let mv = false, ey = false;
      for (const c of o.cells) { if (c.type === CellType.Flagellum) mv = true; if (c.type === CellType.Eye) ey = true; }
      if (mv) movers++; if (ey) eyes++;
      genes += o.genome.genes.length;
      if (o.infection > 0) infected++;
      if (o.links.length) { colonial++; linkSum += o.links.length; }
      loci.forEach((l, i) => { lsum[i] += o.genome.reg[l]; });
      free += o.matter; body += o.bodyMatter;
    }
    const w = sim.world;
    let dead = 0, soil = 0;
    for (let i = 0; i < w.N; i++) { dead += w.detritus[i] + w.meat[i]; soil += w.nutrient[i]; }
    const living = sim.species.living();
    let shannon = 0;
    for (const s of living) { const p = s.count / Math.max(1, n); if (p > 0) shannon -= p * Math.log(p); }
    const S = this.series;
    const d = Math.max(1, n);
    const push = (k: SeriesKey, v: number) => S[k].push(Number.isFinite(v) ? v : 0);
    push('tick', sim.tick); push('population', n); push('species', living.length); push('shannon', shannon);
    for (let r = 0; r < 6; r++) push(`role${r}` as SeriesKey, roles[r]);
    push('meanCells', cells / d); push('maxCells', maxCells); push('meanSynapses', brains ? syn / brains : 0);
    push('brains', brains); push('movers', movers); push('eyes', eyes);
    const lk: SeriesKey[] = ['mutationRate', 'recombRate', 'donateRate', 'acceptRate', 'divThreshold', 'repairInvestment', 'learnRate'];
    lk.forEach((k, i) => push(k, lsum[i] / d));
    push('genomeLength', genes / d);
    push('recombFraction', this.births ? this.recomb / this.births : 0);
    push('exchanges', this.exchanges); push('infected', infected / d);
    push('births', this.births); push('deaths', this.deaths);
    push('colonial', colonial / d); push('meanColony', colonial ? linkSum / colonial : 0);
    push('matterBody', body); push('matterFree', free); push('matterDead', dead); push('matterSoil', soil);
    const light = sim.ledger.lightIn, diss = sim.ledger.totalDissipated();
    push('lightIn', light - this.lastLight); push('dissipated', diss - this.lastDissipated);
    this.lastLight = light; this.lastDissipated = diss;
    // novelty: phenotypes (body layout + connected outputs) never seen before, with ≥2 carriers
    const ph = new Map<number, number>();
    for (const o of alive) {
      let h = 0x811c9dc5;
      const cs = o.cells.map((c) => (c.type << 16) ^ ((c.dx + 64) << 8) ^ (c.dy + 64) ^ (c.dir << 20)).sort((a, b) => a - b);
      for (const v of cs) h = Math.imul(h ^ v, 0x01000193);
      if (o.brain) for (let k = 0; k < o.brain.connected.length; k++) if (o.brain.connected[k]) h = Math.imul(h ^ (1000 + k), 0x01000193);
      ph.set(h >>> 0, (ph.get(h >>> 0) ?? 0) + 1);
    }
    let novelty = 0;
    for (const [h, c] of ph) if (c >= 2 && !this.seenPhenotypes.has(h)) { this.seenPhenotypes.add(h); novelty++; }
    if (this.seenPhenotypes.size > 500000) this.seenPhenotypes.clear();
    this.stagnant = novelty === 0 ? this.stagnant + 1 : 0;
    // persistent adaptations: genes carried by ≥5% for ≥10 consecutive samples
    const carriers = new Map<number, number>();
    for (const o of alive) for (const g of o.genome.genes) if (g.enabled) carriers.set(g.hid, (carriers.get(g.hid) ?? 0) + 1);
    const thr = Math.max(2, n * 0.05);
    const next = new Map<number, number>();
    let persistent = 0;
    for (const [hid, c] of carriers) if (c >= thr) { const v = (this.geneStreak.get(hid) ?? 0) + 1; next.set(hid, v); if (v >= 10) persistent++; }
    this.geneStreak = next;
    let ecology = 0;
    for (let r = 0; r < 6; r++) if (roles[r] >= 5) ecology++;
    push('novelty', novelty); push('persistentGenes', persistent); push('ecology', ecology);
    this.muller.push({ tick: sim.tick, counts: living.map((s) => [s.id, s.count] as [number, number]) });
    this.births = this.deaths = this.recomb = this.exchanges = 0;
  }

  /** Thin old samples (keep every 2nd in the older half) when too many. */
  compact(max = 4000): void {
    const len = this.series.tick.length;
    if (len <= max) return;
    const half = Math.floor(len / 2);
    const keep = (i: number) => i >= half || i % 2 === 0;
    for (const k of SERIES_KEYS) this.series[k] = this.series[k].filter((_, i) => keep(i));
    this.muller = this.muller.filter((_, i) => keep(i));
  }
}
