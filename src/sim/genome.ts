/** Genome: regulatory loci + variable-length gene list (docs/04-genome-development.md). */
import { CellType, CELL_TYPE_COUNT } from './cells';
import { Rng, Hasher } from './rng';

// ---------------------------------------------------------------- loci

export interface LocusSpec { name: string; min: number; max: number; start: number; int?: boolean; log?: boolean }

export const LOCI: LocusSpec[] = [
  { name: 'divThreshold', min: 0.05, max: 1, start: 0.8 },
  { name: 'offspringEnergy', min: 0.05, max: 0.9, start: 0.4 },
  { name: 'offspringMatter', min: 0.05, max: 0.9, start: 0.5 },
  { name: 'budSize', min: 1, max: 8, start: 1, int: true },
  { name: 'mutationRate', min: 0.02, max: 4, start: 1, log: true },
  { name: 'recombRate', min: 0, max: 1, start: 0 },
  { name: 'donateRate', min: 0, max: 1, start: 0 },
  { name: 'acceptRate', min: 0, max: 1, start: 0 },
  { name: 'mateChoice', min: -1, max: 1, start: 0 },
  { name: 'stayAttached', min: 0, max: 1, start: 0 },
  { name: 'shareRate', min: 0, max: 1, start: 0 },
  { name: 'repairInvestment', min: 0, max: 1, start: 0.1 },
  { name: 'mouthGated', min: 0, max: 1, start: 0, int: true },
  { name: 'rhythmPeriod', min: 2, max: 200, start: 20 },
  { name: 'rhythmPhase', min: 0, max: 1, start: 0 },
  { name: 'signalR', min: 0, max: 255, start: 128, int: true },
  { name: 'signalG', min: 0, max: 255, start: 128, int: true },
  { name: 'signalB', min: 0, max: 255, start: 128, int: true },
  { name: 'scentChannel', min: 0, max: 3, start: 0, int: true },
  { name: 'scentRate', min: 0, max: 1, start: 0 },
  { name: 'learnRate', min: 0, max: 0.1, start: 0 },
  { name: 'growthReserve', min: 0, max: 1, start: 0.1 },
  { name: 'matterCapacity', min: 0.1, max: 2, start: 0.5 },
];

export const LOCUS = {
  divThreshold: 0, offspringEnergy: 1, offspringMatter: 2, budSize: 3, mutationRate: 4,
  recombRate: 5, donateRate: 6, acceptRate: 7, mateChoice: 8, stayAttached: 9, shareRate: 10,
  repairInvestment: 11, mouthGated: 12, rhythmPeriod: 13, rhythmPhase: 14,
  signalR: 15, signalG: 16, signalB: 17, scentChannel: 18, scentRate: 19, learnRate: 20,
  growthReserve: 21, matterCapacity: 22,
} as const;

// ---------------------------------------------------------------- genes

export const enum GeneKind { Grow = 0, Neuron = 1, Synapse = 2 }

export interface GrowGene {
  kind: GeneKind.Grow;
  hid: number;
  origin: number;
  enabled: boolean;
  /** source cell type, -1 = any */
  src: number;
  dMin: number; dMax: number;
  aMin: number; aMax: number;
  lMin: number; lMax: number;
  ageMin: number;
  /** cell type to place */
  type: number;
  /** placement direction from source (body space, 0..3) */
  dir: number;
  /** orientation of the new cell (body space, 0..3) */
  orient: number;
  mirror: boolean;
}

export interface NeuronGene {
  kind: GeneKind.Neuron; hid: number; origin: number; enabled: boolean;
  bias: number; act: number;
  /** neuromodulator (docs/06 §6.5): its output gates plasticity of the whole brain */
  mod?: boolean;
}

export interface SynapseGene {
  kind: GeneKind.Synapse; hid: number; origin: number; enabled: boolean;
  /** source: input channel (negative: -(ch+1)) or neuron hid */
  from: number;
  /** target: output channel (negative: -(ch+1)) or neuron hid */
  to: number;
  weight: number;
  plastic: number;
}

export type Gene = GrowGene | NeuronGene | SynapseGene;

export interface Genome {
  reg: Float64Array;
  lock: number;
  genes: Gene[];
}

export const MORPH_MAX = 8;

// ---------------------------------------------------------------- construction

export function startGenome(rng: Rng, nextHid: () => number): Genome {
  const reg = new Float64Array(LOCI.length);
  LOCI.forEach((l, i) => { reg[i] = l.start; });
  reg[LOCUS.signalR] = 64 + rng.int(128);
  reg[LOCUS.signalG] = 64 + rng.int(128);
  reg[LOCUS.signalB] = 64 + rng.int(128);
  reg[LOCUS.rhythmPhase] = rng.float();
  const g: GrowGene = {
    kind: GeneKind.Grow, hid: nextHid(), origin: 0, enabled: true,
    src: CellType.Nucleus, dMin: 0, dMax: 0, aMin: -MORPH_MAX, aMax: MORPH_MAX, lMin: 0, lMax: MORPH_MAX,
    ageMin: 0, type: CellType.Photo, dir: 0, orient: 0, mirror: false,
  };
  return { reg, lock: rng.u32(), genes: [g] };
}

export function cloneGene(g: Gene): Gene { return { ...g }; }

export function cloneGenome(g: Genome): Genome {
  return { reg: new Float64Array(g.reg), lock: g.lock, genes: g.genes.map(cloneGene) };
}

// ---------------------------------------------------------------- mutation

export interface MutationContext {
  rng: Rng;
  nextHid: () => number;
  /** cell types a new/changed grow gene may use */
  cellTypes: number[];
  /** allow neural mutations (stage 3+) */
  neural: boolean;
  inputs: number;
  outputs: number;
}

export const MUTATION_RATES = {
  locus: 0.30,
  geneParam: 0.20,
  changeType: 0.03,
  newGrow: 0.02,
  duplicate: 0.03,
  duplicateSegment: 0.01,
  remove: 0.03,
  toggle: 0.03,
  swap: 0.01,
  newSynapse: 0.03,
  newNeuron: 0.01,
  removeSynapse: 0.02,
  lockBit: 0.05,
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function mutateLocus(reg: Float64Array, i: number, rng: Rng) {
  const s = LOCI[i];
  let v = reg[i];
  if (s.log) {
    v = Math.exp(Math.log(v) + rng.gauss() * 0.2);
  } else if (s.int) {
    const mag = Math.max(1, Math.round(Math.abs(rng.gauss()) * (s.max - s.min) * 0.05));
    v += rng.chance(0.5) ? -mag : mag;
  } else {
    v += rng.gauss() * (s.max - s.min) * 0.05;
  }
  reg[i] = clamp(v, s.min, s.max);
}

function randomGrow(ctx: MutationContext): GrowGene {
  const { rng } = ctx;
  const d = rng.int(3);
  return {
    kind: GeneKind.Grow, hid: ctx.nextHid(), origin: 0, enabled: true,
    src: rng.chance(0.5) ? -1 : (rng.chance(0.5) ? CellType.Nucleus : ctx.cellTypes[rng.int(ctx.cellTypes.length)]),
    dMin: d, dMax: d + rng.int(3),
    aMin: -MORPH_MAX, aMax: MORPH_MAX, lMin: 0, lMax: MORPH_MAX,
    ageMin: 0,
    type: ctx.cellTypes[rng.int(ctx.cellTypes.length)],
    dir: rng.int(4), orient: rng.int(4), mirror: rng.chance(0.3),
  };
}

function mutateGeneParam(g: Gene, ctx: MutationContext) {
  const { rng } = ctx;
  const step = () => (rng.chance(0.5) ? -1 : 1);
  if (g.kind === GeneKind.Grow) {
    switch (rng.int(9)) {
      case 0: g.dMin = clamp(g.dMin + step(), 0, MORPH_MAX); break;
      case 1: g.dMax = clamp(g.dMax + step(), 0, MORPH_MAX); break;
      case 2: g.aMin = clamp(g.aMin + step(), -MORPH_MAX, MORPH_MAX); break;
      case 3: g.aMax = clamp(g.aMax + step(), -MORPH_MAX, MORPH_MAX); break;
      case 4: g.lMin = clamp(g.lMin + step(), 0, MORPH_MAX); break;
      case 5: g.lMax = clamp(g.lMax + step(), 0, MORPH_MAX); break;
      case 6: g.ageMin = rng.chance(0.5) ? 0 : clamp(g.ageMin + step() * 200, 0, 20000); break;
      case 7: if (rng.chance(0.5)) g.dir = rng.int(4); else g.orient = rng.int(4); break;
      default: g.mirror = !g.mirror; break;
    }
    if (rng.chance(0.15)) g.src = rng.chance(0.3) ? -1 : (rng.chance(0.3) ? CellType.Nucleus : ctx.cellTypes[rng.int(ctx.cellTypes.length)]);
  } else if (g.kind === GeneKind.Neuron) {
    if (rng.chance(0.8)) g.bias = clamp(g.bias + rng.gauss() * 0.3, -4, 4);
    else if (rng.chance(0.6)) g.act = rng.int(5);
    else g.mod = !g.mod;
  } else {
    if (rng.chance(0.85)) g.weight = clamp(g.weight + rng.gauss() * 0.4, -4, 4);
    else g.plastic = clamp(g.plastic + rng.gauss() * 0.3, -1, 1);
  }
}

function neuronHids(genes: Gene[]): number[] {
  return genes.filter((g) => g.kind === GeneKind.Neuron).map((g) => g.hid);
}

export function mutate(parent: Genome, ctx: MutationContext): { genome: Genome; mutations: number } {
  const { rng } = ctx;
  const g = cloneGenome(parent);
  const rate = g.reg[LOCUS.mutationRate];
  const p = (base: number) => rng.chance(Math.min(1, base * rate));
  let n = 0;

  if (p(MUTATION_RATES.locus)) {
    const k = 1 + rng.int(3);
    for (let i = 0; i < k; i++) mutateLocus(g.reg, rng.int(LOCI.length), rng);
    n++;
  }
  if (p(MUTATION_RATES.lockBit)) { g.lock = (g.lock ^ (1 << rng.int(32))) >>> 0; n++; }

  const genes = g.genes;
  if (genes.length > 0 && p(MUTATION_RATES.geneParam)) { mutateGeneParam(genes[rng.int(genes.length)], ctx); n++; }
  if (p(MUTATION_RATES.changeType)) {
    const grows = genes.filter((x) => x.kind === GeneKind.Grow) as GrowGene[];
    if (grows.length) { grows[rng.int(grows.length)].type = ctx.cellTypes[rng.int(ctx.cellTypes.length)]; n++; }
  }
  if (p(MUTATION_RATES.newGrow)) { genes.splice(rng.int(genes.length + 1), 0, randomGrow(ctx)); n++; }
  if (genes.length > 0 && p(MUTATION_RATES.duplicate)) {
    const i = rng.int(genes.length);
    const c = cloneGene(genes[i]);
    c.origin = genes[i].hid; c.hid = ctx.nextHid();
    if (rng.chance(0.5)) c.enabled = false;
    genes.splice(i + 1, 0, c); n++;
  }
  if (genes.length > 1 && p(MUTATION_RATES.duplicateSegment)) {
    const len = Math.min(genes.length, 2 + rng.int(4));
    const start = rng.int(genes.length - len + 1);
    const seg = genes.slice(start, start + len).map((x) => {
      const c = cloneGene(x); c.origin = x.hid; c.hid = ctx.nextHid(); return c;
    });
    // remap synapses inside the segment onto duplicated neurons
    const map = new Map<number, number>();
    seg.forEach((c) => { if (c.kind === GeneKind.Neuron) map.set(c.origin, c.hid); });
    seg.forEach((c) => {
      if (c.kind === GeneKind.Synapse) {
        if (map.has(c.from)) c.from = map.get(c.from)!;
        if (map.has(c.to)) c.to = map.get(c.to)!;
      }
    });
    genes.splice(start + len, 0, ...seg); n++;
  }
  if (genes.length > 0 && p(MUTATION_RATES.remove)) { genes.splice(rng.int(genes.length), 1); n++; }
  if (genes.length > 0 && p(MUTATION_RATES.toggle)) { const x = genes[rng.int(genes.length)]; x.enabled = !x.enabled; n++; }
  if (genes.length > 1 && p(MUTATION_RATES.swap)) {
    const i = rng.int(genes.length - 1);
    const t = genes[i]; genes[i] = genes[i + 1]; genes[i + 1] = t; n++;
  }

  if (ctx.neural) {
    const neurons = neuronHids(genes);
    const pickFrom = () => (neurons.length && rng.chance(0.4) ? neurons[rng.int(neurons.length)] : -(rng.int(ctx.inputs) + 1));
    const pickTo = () => (neurons.length && rng.chance(0.4) ? neurons[rng.int(neurons.length)] : -(rng.int(ctx.outputs) + 1));
    if (p(MUTATION_RATES.newSynapse)) {
      genes.push({
        kind: GeneKind.Synapse, hid: ctx.nextHid(), origin: 0, enabled: true,
        from: pickFrom(), to: pickTo(), weight: rng.gauss() * 0.5, plastic: 0,
      });
      n++;
    }
    if (p(MUTATION_RATES.newNeuron)) {
      const syns = genes.filter((x) => x.kind === GeneKind.Synapse && x.enabled) as SynapseGene[];
      if (syns.length) {
        const s = syns[rng.int(syns.length)];
        s.enabled = false;
        const nh = ctx.nextHid();
        genes.push({ kind: GeneKind.Neuron, hid: nh, origin: 0, enabled: true, bias: 0, act: 0 });
        genes.push({ kind: GeneKind.Synapse, hid: ctx.nextHid(), origin: 0, enabled: true, from: s.from, to: nh, weight: 1, plastic: 0 });
        genes.push({ kind: GeneKind.Synapse, hid: ctx.nextHid(), origin: 0, enabled: true, from: nh, to: s.to, weight: s.weight, plastic: 0 });
        n++;
      }
    }
    if (p(MUTATION_RATES.removeSynapse)) {
      const idx = genes.map((x, i) => (x.kind === GeneKind.Synapse ? i : -1)).filter((i) => i >= 0);
      if (idx.length) { genes.splice(idx[rng.int(idx.length)], 1); n++; }
    }
  }
  return { genome: g, mutations: n };
}

// ---------------------------------------------------------------- distance & recombination

function geneParamDiff(a: Gene, b: Gene): number {
  if (a.kind !== b.kind) return 1;
  if (a.kind === GeneKind.Grow && b.kind === GeneKind.Grow) {
    let d = 0;
    if (a.type !== b.type) d += 1;
    if (a.src !== b.src) d += 0.5;
    if (a.dir !== b.dir) d += 0.5;
    if (a.mirror !== b.mirror) d += 0.5;
    d += (Math.abs(a.dMin - b.dMin) + Math.abs(a.dMax - b.dMax)) / MORPH_MAX;
    return Math.min(1, d / 2);
  }
  if (a.kind === GeneKind.Synapse && b.kind === GeneKind.Synapse) return Math.min(1, Math.abs(a.weight - b.weight) / 4);
  if (a.kind === GeneKind.Neuron && b.kind === GeneKind.Neuron) return Math.min(1, Math.abs(a.bias - b.bias) / 4 + (a.act !== b.act ? 0.5 : 0) + (!a.mod !== !b.mod ? 0.5 : 0));
  return 1;
}

export const DIST_C = { unmatched: 1.0, param: 1.0, reg: 1.0 };

/** NEAT-like genetic distance (docs/04 §4.6). */
export function distance(a: Genome, b: Genome): number {
  const mb = new Map<number, Gene>();
  for (const g of b.genes) mb.set(g.hid, g);
  let matched = 0, diff = 0;
  for (const g of a.genes) {
    const o = mb.get(g.hid);
    if (o) { matched++; diff += geneParamDiff(g, o) + (g.enabled !== o.enabled ? 0.5 : 0); }
  }
  const unmatched = a.genes.length + b.genes.length - 2 * matched;
  const N = Math.max(1, a.genes.length, b.genes.length);
  let reg = 0;
  for (let i = 0; i < LOCI.length; i++) {
    const s = LOCI[i];
    reg += s.log
      ? Math.abs(Math.log(a.reg[i]) - Math.log(b.reg[i])) / Math.log(s.max / s.min)
      : Math.abs(a.reg[i] - b.reg[i]) / (s.max - s.min);
  }
  reg /= LOCI.length;
  return DIST_C.unmatched * unmatched / N + DIST_C.param * (matched ? diff / matched : 0) + DIST_C.reg * reg * 4;
}

/** Recombine main parent with a donor genome (docs/04 §4.7). */
export function recombine(main: Genome, donor: Genome, rng: Rng): Genome {
  const reg = new Float64Array(main.reg.length);
  for (let i = 0; i < reg.length; i++) reg[i] = rng.chance(0.5) ? main.reg[i] : donor.reg[i];
  let lock = 0;
  for (let b = 0; b < 32; b++) lock |= ((rng.chance(0.5) ? main.lock : donor.lock) & (1 << b));
  const md = new Map<number, Gene>();
  for (const g of donor.genes) md.set(g.hid, g);
  const mainHids = new Set(main.genes.map((g) => g.hid));
  const out: Gene[] = [];
  for (const g of main.genes) {
    const o = md.get(g.hid);
    out.push(cloneGene(o && rng.chance(0.5) ? o : g));
  }
  // insert donor-only genes after nearest matching predecessor
  let lastMatchedPos = -1;
  for (const g of donor.genes) {
    if (mainHids.has(g.hid)) {
      lastMatchedPos = out.findIndex((x) => x.hid === g.hid);
    } else if (rng.chance(0.5)) {
      out.splice(lastMatchedPos + 1, 0, cloneGene(g));
      lastMatchedPos++;
    }
  }
  return { reg, lock: lock >>> 0, genes: out };
}

// ---------------------------------------------------------------- misc

export function hashGenome(g: Genome, h = new Hasher()): Hasher {
  for (let i = 0; i < g.reg.length; i++) h.num(g.reg[i]);
  h.int(g.lock);
  for (const x of g.genes) {
    h.int(x.kind).int(x.hid).int(x.enabled ? 1 : 0);
    if (x.kind === GeneKind.Grow) h.int(x.src).int(x.dMin).int(x.dMax).int(x.aMin).int(x.aMax).int(x.lMin).int(x.lMax).int(x.ageMin).int(x.type).int(x.dir).int(x.orient).int(x.mirror ? 1 : 0);
    else if (x.kind === GeneKind.Neuron) h.num(x.bias).int(x.act).int(x.mod ? 1 : 0);
    else h.int(x.from).int(x.to).num(x.weight).num(x.plastic);
  }
  return h;
}

export function geneCount(g: Genome): number { return g.genes.length; }

export function isValidCellType(t: number): boolean { return t >= 0 && t < CELL_TYPE_COUNT; }

export function serializeGenome(g: Genome): string {
  return JSON.stringify({ reg: Array.from(g.reg), lock: g.lock, genes: g.genes });
}

export function deserializeGenome(s: string): Genome {
  const o = JSON.parse(s);
  return { reg: Float64Array.from(o.reg), lock: o.lock >>> 0, genes: o.genes };
}
