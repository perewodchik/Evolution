/** Brain: NEAT-like recurrent network compiled from genes (docs/06-brain-behavior.md). */
import { GeneKind, Genome, LOCUS, NeuronGene, SynapseGene } from './genome';

// ------------------------------------------------------------------ channels

export const SECTORS = ['F', 'R', 'B', 'L'] as const;
export const SCENT_K = 4;

export const IN = {
  bias: 0, osc: 1, energy: 2, matter: 3, damage: 4, age: 5, infection: 6, hasPacket: 7, light: 8, hurt: 9,
  touch: 10, // +sector (F,R,B,L)
  eye: 14, // + sector*5 + {dist, r, g, b, kin}
  smell: 34, // + k
  smellGrad: 38, // + k*2 + {x, y}
} as const;
export const INPUT_COUNT = 46;

export const OUT = {
  move: 0, turn: 1, eat: 2, attack: 3, reproduce: 4, mate: 5, signal: 6, scent: 7, attach: 8, detach: 9,
} as const;
export const OUTPUT_COUNT = 10;

export const INPUT_NAMES: string[] = (() => {
  const n: string[] = ['bias', 'osc', 'energy', 'matter', 'damage', 'age', 'infection', 'packet', 'light', 'hurt'];
  for (const s of SECTORS) n.push(`touch.${s}`);
  for (const s of SECTORS) for (const k of ['dist', 'r', 'g', 'b', 'kin']) n.push(`eye.${s}.${k}`);
  for (let k = 0; k < SCENT_K; k++) n.push(`smell.${k}`);
  for (let k = 0; k < SCENT_K; k++) n.push(`smell.${k}.x`, `smell.${k}.y`);
  return n;
})();
export const OUTPUT_NAMES = Object.keys(OUT);

// ------------------------------------------------------------------ compiled brain

export const enum Act { Tanh = 0, Step = 1, Sin = 2, Abs = 3, Id = 4 }

export class Brain {
  /** node layout: [inputs | outputs | hidden] */
  readonly nNodes: number;
  readonly from: Int32Array;
  readonly to: Int32Array;
  readonly w: Float32Array;
  readonly w0: Float32Array;
  readonly plastic: Float32Array;
  readonly bias: Float32Array;
  readonly act: Uint8Array;
  prev: Float32Array;
  cur: Float32Array;
  /** which outputs have at least one incoming synapse */
  readonly connected: Uint8Array;
  readonly neurons: number;
  readonly plasticCount: number;
  readonly learnRate: number;
  /** node indices of neuromodulator neurons; none → modulator = 1 */
  readonly modulators: Int32Array;
  private sums: Float32Array;

  constructor(genome: Genome) {
    const neurons = genome.genes.filter((g) => g.kind === GeneKind.Neuron && g.enabled) as NeuronGene[];
    const index = new Map<number, number>();
    neurons.forEach((n, i) => index.set(n.hid, INPUT_COUNT + OUTPUT_COUNT + i));
    this.neurons = neurons.length;
    this.nNodes = INPUT_COUNT + OUTPUT_COUNT + neurons.length;
    this.bias = new Float32Array(this.nNodes);
    this.act = new Uint8Array(this.nNodes);
    neurons.forEach((n, i) => { this.bias[INPUT_COUNT + OUTPUT_COUNT + i] = n.bias; this.act[INPUT_COUNT + OUTPUT_COUNT + i] = n.act; });
    this.modulators = Int32Array.from(neurons.flatMap((n, i) => (n.mod ? [INPUT_COUNT + OUTPUT_COUNT + i] : [])));
    const syn: SynapseGene[] = [];
    for (const g of genome.genes) {
      if (g.kind !== GeneKind.Synapse || !g.enabled) continue;
      const f = resolveFrom(g.from, index), t = resolveTo(g.to, index);
      if (f < 0 || t < 0) continue;
      syn.push({ ...g, from: f, to: t });
    }
    this.from = Int32Array.from(syn, (s) => s.from);
    this.to = Int32Array.from(syn, (s) => s.to);
    this.w = Float32Array.from(syn, (s) => s.weight);
    this.w0 = Float32Array.from(syn, (s) => s.weight);
    this.plastic = Float32Array.from(syn, (s) => s.plastic);
    this.plasticCount = syn.filter((s) => s.plastic !== 0).length;
    this.prev = new Float32Array(this.nNodes);
    this.cur = new Float32Array(this.nNodes);
    this.sums = new Float32Array(this.nNodes);
    this.connected = new Uint8Array(OUTPUT_COUNT);
    for (let i = 0; i < this.to.length; i++) {
      const t = this.to[i];
      if (t >= INPUT_COUNT && t < INPUT_COUNT + OUTPUT_COUNT) this.connected[t - INPUT_COUNT] = 1;
    }
    this.learnRate = genome.reg[LOCUS.learnRate];
  }

  get synapses(): number { return this.from.length; }

  /** Write inputs into `cur` before calling step(). */
  get inputs(): Float32Array { return this.cur; }

  /** One pass: every synapse reads previous-tick values (D7). */
  step(): void {
    const { prev, cur, from, to, w, bias, act } = this;
    const sums = this.sums;
    for (let i = INPUT_COUNT; i < this.nNodes; i++) sums[i] = bias[i];
    for (let s = 0; s < from.length; s++) {
      const f = from[s];
      // inputs are read from the current tick (sensors), others from the previous tick
      sums[to[s]] += w[s] * (f < INPUT_COUNT ? cur[f] : prev[f]);
    }
    for (let i = INPUT_COUNT; i < this.nNodes; i++) cur[i] = activate(act[i], sums[i]);
    // plasticity (Hebbian), decays toward innate weight
    if (this.learnRate > 0 && this.plasticCount > 0) {
      let mod = 1;
      if (this.modulators.length) { mod = 0; for (const m of this.modulators) mod += cur[m]; mod /= this.modulators.length; }
      const lr = this.learnRate * mod;
      for (let s = 0; s < from.length; s++) {
        const p = this.plastic[s];
        if (p === 0) continue;
        const f = from[s];
        const pre = f < INPUT_COUNT ? cur[f] : prev[f];
        const post = cur[to[s]];
        let nw = w[s] + lr * p * pre * post - 0.01 * (w[s] - this.w0[s]);
        if (nw > 4) nw = 4; else if (nw < -4) nw = -4;
        w[s] = nw;
      }
    }
    this.prev.set(cur);
  }

  out(k: number): number { return this.cur[INPUT_COUNT + k]; }
}

function resolveFrom(ref: number, index: Map<number, number>): number {
  if (ref < 0) { const ch = -ref - 1; return ch < INPUT_COUNT ? ch : -1; }
  return index.get(ref) ?? -1;
}
function resolveTo(ref: number, index: Map<number, number>): number {
  if (ref < 0) { const ch = -ref - 1; return ch < OUTPUT_COUNT ? INPUT_COUNT + ch : -1; }
  return index.get(ref) ?? -1;
}

function activate(a: number, x: number): number {
  switch (a) {
    case Act.Step: return x > 0 ? 1 : 0;
    case Act.Sin: return Math.sin(x);
    case Act.Abs: return Math.min(4, Math.abs(x));
    case Act.Id: return x > 4 ? 4 : x < -4 ? -4 : x;
    default: return Math.tanh(x);
  }
}

/** Compile a brain if the genome has at least one enabled synapse into an output (docs/06 §6.1). */
export function compileBrain(genome: Genome): Brain | null {
  const b = new Brain(genome);
  for (let i = 0; i < OUTPUT_COUNT; i++) if (b.connected[i]) return b;
  return null;
}

export function brainCost(b: Brain | null): number {
  if (!b) return 0;
  return Math.ceil(2 * b.neurons + 0.5 * b.synapses + 1 * b.plasticCount);
}
