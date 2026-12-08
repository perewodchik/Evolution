/**
 * Gene exchange at contact (docs/05 §5.2) and parasites with key/lock matching (docs/02 §2.6).
 * Nothing here rewards sex directly: it only provides the physical possibility.
 */
import { CellType, DIR_DX, DIR_DY } from './cells';
import { LOCUS, distance } from './genome';
import { DeathCause, Organism } from './organism';
import type { Sim } from './sim';

export const EXCHANGE = {
  /** distance at which crossing becomes impossible */
  deltaMax: 3.0,
  packetUpkeep: 2,
  /** contacts are evaluated every `interval` ticks with the probability of `interval` independent ticks */
  interval: 4,
};

/** compatibility f(δ) = max(0, 1 − δ/δmax)² */
export function compatibility(delta: number): number {
  const x = Math.max(0, 1 - delta / EXCHANGE.deltaMax);
  return x * x;
}

/** developmental defect probability for hybrids */
export function incompatibility(delta: number): number {
  return Math.min(0.5, Math.max(0, (delta - 1) / 2));
}

function labelSimilarity(a: Organism, b: Organism): number {
  const ga = a.genome.reg, gb = b.genome.reg;
  const d = Math.abs(ga[LOCUS.signalR] - gb[LOCUS.signalR]) + Math.abs(ga[LOCUS.signalG] - gb[LOCUS.signalG]) + Math.abs(ga[LOCUS.signalB] - gb[LOCUS.signalB]);
  return 1 - (2 * d) / (255 * 3);
}

/** Packets pass between touching organisms. Called once per tick after movement. */
export function exchangeGenes(sim: Sim, order: Organism[]): void {
  const w = sim.world, rng = sim.rngLife;
  for (const a of order) {
    if (!a.alive) continue;
    const donate = a.gDonate;
    if (donate <= 0) continue;
    const seen: number[] = [];
    for (const c of a.cells) {
      const base = c.wi! * 4;
      for (let k = 0; k < 4; k++) {
        const v = w.occ[w.nb4[base + k]];
        if (v <= 0 || v === a.slot + 1 || seen.includes(v)) continue;
        seen.push(v);
        const b = sim.orgs[v - 1];
        if (!b || !b.alive) continue;
        const accept = b.gAccept;
        if (accept <= 0) continue;
        let p = donate * accept * (1 + Math.max(0, a.mateOut) + Math.max(0, b.mateOut));
        if (c.type === CellType.Adhesion) p *= 2;
        const choice = b.gMateChoice;
        p *= Math.max(0, 1 + choice * labelSimilarity(a, b));
        p = 1 - Math.pow(1 - Math.min(1, p * 0.1), EXCHANGE.interval); // per-tick rate 0.1·p over the interval
        const r = rng.float();
        if (r >= p) continue;
        const f = compatibility(distance(a.genome, b.genome));
        if (r >= p * f) continue;
        // donor pays the copy
        const g = a.genome.reg, bal = sim.cfg.balance;
        const copy = Math.ceil(a.genome.genes.length * bal.copyCostPerGene * (1 + bal.fidelityCost / g[LOCUS.mutationRate]));
        if (a.energy < copy) continue;
        a.energy -= sim.ledger.dissipate(copy, 'copy');
        if (b.packet && rng.chance(0.5)) continue;
        b.packet = sim.mutateGenome(a.genome);
        b.packetFrom = a.id;
        b.packetSpecies = a.speciesId;
        sim.exchanges++;
      }
    }
  }
}

// ------------------------------------------------------------------ parasites

export const PARASITE = {
  /** min matching bits for any infection chance */
  minMatch: 24,
  infectRate: 0.1,
  /** infection growth per tick (fraction) */
  growth: 0.02,
  /** energy drained per tick per unit of infection */
  drain: 0.05,
  /** fraction of infection shed per tick to neighbouring cells */
  shed: 0.02,
  cap: 400,
  /** chance per tick of a spill-over (new parasite lineage adapted to a random host) */
  spillover: 0.001,
  keyMutation: 0.02,
};

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
export function matchBits(key: number, lock: number): number { return 32 - popcount((key ^ lock) >>> 0); }

export function parasitesStep(sim: Sim, order: Organism[]): void {
  if (!sim.cfg.parasites) return;
  const w = sim.world, rng = sim.rngLife;
  // spill-over: a new parasite lineage whose key is close to a random host's lock
  if (order.length && rng.chance(PARASITE.spillover * (sim.cfg.parasiteRate ?? 1))) {
    const h = order[rng.int(order.length)];
    const key = (h.genome.lock ^ (1 << rng.int(32)) ^ (1 << rng.int(32))) >>> 0;
    const i = w.idx(h.x, h.y);
    w.parasiteKey[i] = key; w.parasites[i] = Math.min(PARASITE.cap, w.parasites[i] + 50);
    w.freeParasites++;
  }
  for (const o of order) {
    if (!o.alive || o.infection === 0) continue;
    // growth, clearance by repair, drain
    const repair = o.gRepair;
    o.infection = Math.min(10000, o.infection + Math.ceil(o.infection * PARASITE.growth) - Math.floor(repair * 3));
    if (o.infection <= 0) { o.infection = 0; continue; }
    const drain = Math.min(o.energy, Math.ceil(o.infection * PARASITE.drain));
    o.energy -= sim.ledger.dissipate(drain, 'parasite');
    // shed to a neighbour cell
    const shed = Math.floor(o.infection * PARASITE.shed);
    if (shed > 0) {
      const k = rng.int(4);
      const j = w.idx(o.x + DIR_DX[k] * 2, o.y + DIR_DY[k] * 2);
      if (w.occ[j] !== -1) {
        let key = o.infKey;
        if (rng.chance(PARASITE.keyMutation)) key = (key ^ (1 << rng.int(32))) >>> 0;
        if (w.parasites[j] === 0 || rng.chance(0.5)) w.parasiteKey[j] = key;
        w.parasites[j] = Math.min(PARASITE.cap, w.parasites[j] + shed);
        w.freeParasites++;
        o.infection -= shed;
      }
    }
    if (o.energy <= 0 && o.infection > 0) sim.kill(o, DeathCause.Parasite);
  }
  infect(sim);
}

/**
 * New infections: free parasites in a cell attack an uninfected organism occupying that cell or a neighbour.
 * Iterates over the (few) cells holding parasites rather than over all organism cells.
 */
function infect(sim: Sim): void {
  const w = sim.world, rng = sim.rngLife, P = w.parasites;
  if (w.freeParasites === 0) return;
  for (let j = 0; j < P.length; j++) {
    const n = P[j];
    if (n === 0) continue;
    for (let k = 0; k < 5; k++) {
      const v = w.occ[k === 4 ? j : w.nb4[j * 4 + k]];
      if (v <= 0) continue;
      const o = sim.orgs[v - 1];
      if (!o || !o.alive || o.infection !== 0) continue;
      const m = matchBits(w.parasiteKey[j], o.genome.lock);
      if (m < PARASITE.minMatch) continue;
      const p = Math.min(1, PARASITE.infectRate * (sim.cfg.parasiteRate ?? 1)) * ((m - PARASITE.minMatch + 1) / (33 - PARASITE.minMatch));
      if (rng.chance(p)) { o.infection = n; o.infKey = w.parasiteKey[j]; P[j] = 0; break; }
    }
  }
}

/** Free parasites die without hosts. */
export function parasitesDecay(sim: Sim): void {
  const w = sim.world, p = w.parasites;
  if (w.freeParasites === 0) return;
  let n = 0;
  for (let i = 0; i < p.length; i++) if (p[i] > 0) { p[i] = Math.floor(p[i] * 0.9); if (p[i] > 0) n++; }
  w.freeParasites = n;
}

/** Release parasites of a dead host around it. */
export function releaseParasites(sim: Sim, o: Organism): void {
  if (o.infection <= 0) return;
  const w = sim.world;
  for (let k = 0; k < 4; k++) {
    const j = w.idx(o.x + DIR_DX[k], o.y + DIR_DY[k]);
    if (w.occ[j] === -1) continue;
    w.parasiteKey[j] = o.infKey;
    w.parasites[j] = Math.min(PARASITE.cap, w.parasites[j] + Math.ceil(o.infection / 4));
    w.freeParasites++;
  }
  o.infection = 0;
}
