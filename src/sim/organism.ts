/** Organism state (docs/03-organism.md §3.1). */
import { CELL_SPECS, CellType, rotX, rotY } from './cells';
import { Genome, LOCUS } from './genome';
import type { Brain } from './brain';

export interface Cell {
  type: number;
  /** offset from nucleus in body space (forward = -y) */
  dx: number;
  dy: number;
  /** orientation in body space 0..3 */
  dir: number;
  /** remaining strength (mu) */
  hp: number;
  /** cached world index (kept in sync by Sim when the body is placed/moved) */
  wi?: number;
  /** built defective (hybrid incompatibility): no function */
  defect?: boolean;
}

/**
 * Every stored cell has the same fields in the same order, so V8 keeps one hidden class for cells and
 * the many loops over cells stay monomorphic (mixed shapes made them several times slower).
 */
export function makeCell(c: Cell): Cell {
  return { type: c.type, dx: c.dx, dy: c.dy, dir: c.dir, hp: c.hp, wi: c.wi ?? -1, defect: !!c.defect };
}

export const enum DeathCause { Starvation = 0, Aging = 1, Eaten = 2, Parasite = 3, Catastrophe = 4, Nucleus = 5, Background = 6 }
export const DEATH_CAUSE_NAMES = ['голод', 'старость', 'съеден', 'паразиты', 'катастрофа', 'ядро разрушено', 'случайность'];

export const enum Diet { Light = 0, LivePlant = 1, LiveAnimal = 2, Meat = 3, Detritus = 4 }
export const DIET_NAMES = ['свет', 'живые растения', 'живые животные', 'мясо', 'детрит'];

export class Organism {
  slot = -1;
  alive = true;
  energy = 0;
  matter = 0;
  damage = 0;
  infection = 0;
  age = 0;
  speciesId = 0;
  generation = 0;
  cells: Cell[] = [];
  // hot cached values next to the hot state (V8 lays fields out in declaration order)
  /** working flagella, signal cells, working mouths+spikes (cached by recompute) */
  flagella = 0; signals = 0; biters = 0;
  capacity = 0;
  upkeep = 0;
  bodyMatter = 0;
  /** genes read every tick (see cacheGenes) */
  gMatterCapacity = 0; gRepair = 0; gDonate = 0; gAccept = 0; gMateChoice = 0; gDivThreshold = 0; gGrowthReserve = 0;
  gScentChannel = 0; gScentRate = 0; gMouthGated = 0;
  /** diet totals (energy eu) by source, kept as fields (hot path); `diet` gives/sets them as an array */
  d0 = 0; d1 = 0; d2 = 0; d3 = 0; d4 = 0;
  get diet(): number[] { return [this.d0, this.d1, this.d2, this.d3, this.d4]; }
  set diet(v: number[]) { [this.d0, this.d1, this.d2, this.d3, this.d4] = v; }
  /** add energy obtained from a diet source */
  eat(source: Diet, amount: number): void {
    switch (source) {
      case Diet.Light: this.d0 += amount; break;
      case Diet.LivePlant: this.d1 += amount; break;
      case Diet.LiveAnimal: this.d2 += amount; break;
      case Diet.Meat: this.d3 += amount; break;
      default: this.d4 += amount;
    }
  }
  /** velocity and position/rotation accumulators (docs/03 §3.4) */
  vx = 0; vy = 0; vr = 0;
  px = 0; py = 0; pr = 0;
  /** contact bitmask by body sector F=1,R=2,B=4,L=8 (last tick) */
  touch = 0;
  /** damage received last tick */
  hurt = 0;
  children = 0;
  brain: Brain | null = null;
  /** control state from brain outputs (NaN = unconnected → default behaviour) */
  ctlMove = NaN; ctlTurn = NaN;
  eatOut = 1; attackOut = 0; reproOut = 0; mateOut = 0; signalOut = 1; scentOut = 1; attachOut = 0; detachOut = 0;
  /** ids of organisms this one is attached to (colony, docs/03 §3.7) */
  links: number[] = [];
  packet: Genome | null = null;
  infKey = 0;
  /** probability that a newly built cell is defective (hybrids) */
  defectRate = 0;
  packetFrom = 0;
  /** species of the packet's donor (for the crossing matrix, docs/09 §9.2) */
  packetSpecies = 0;

  constructor(
    public id: number,
    public parentId: number,
    public mateId: number,
    genome: Genome,
    public x: number,
    public y: number,
    public rot: number,
    public birthTick: number,
  ) { this._genome = genome; this.cacheGenes(); }

  private _genome!: Genome;
  get genome(): Genome { return this._genome; }
  set genome(g: Genome) { this._genome = g; this.cacheGenes(); }
  /**
   * Genes read every tick, copied into plain fields: reading them through genome.reg costs a cache miss per
   * organism per phase. The genome does not change during life; the setter refreshes the copies.
   */
  private cacheGenes(): void {
    const r = this._genome.reg;
    this.gMatterCapacity = r[LOCUS.matterCapacity]; this.gRepair = r[LOCUS.repairInvestment];
    this.gDonate = r[LOCUS.donateRate]; this.gAccept = r[LOCUS.acceptRate]; this.gMateChoice = r[LOCUS.mateChoice];
    this.gDivThreshold = r[LOCUS.divThreshold]; this.gGrowthReserve = r[LOCUS.growthReserve];
    this.gScentChannel = r[LOCUS.scentChannel]; this.gScentRate = r[LOCUS.scentRate]; this.gMouthGated = r[LOCUS.mouthGated];
  }

  recompute(): void {
    let cap = 0, up = 0, m = 0, fl = 0, sig = 0, eat = 0;
    for (const c of this.cells) {
      const s = CELL_SPECS[c.type];
      cap += s.capacity; up += s.upkeep; m += c.hp;
      if (c.type === CellType.Flagellum && !c.defect) fl++;
      if (c.type === CellType.Signal) sig++;
      if ((c.type === CellType.Mouth || c.type === CellType.Spike) && !c.defect) eat++;
    }
    this.flagella = fl; this.signals = sig; this.biters = eat;
    this.capacity = cap; this.upkeep = up; this.bodyMatter = m;
    this.growPlan = null;
  }
  /** thrust of this tick (movement scratch) */
  fx = 0; fy = 0; tq = 0;
  /** cached development plan (Sim.buildGrowPlan); null = rebuild */
  growPlan: Int32Array | null = null;
  growPlanUntil = 0;

  /** world x of a body-space offset */
  wx(dx: number, dy: number): number { return this.x + rotX(dx, dy, this.rot); }
  wy(dx: number, dy: number): number { return this.y + rotY(dx, dy, this.rot); }

  hasCellAt(dx: number, dy: number): boolean {
    for (const c of this.cells) if (c.dx === dx && c.dy === dy) return true;
    return false;
  }

  countType(t: CellType): number {
    let n = 0;
    for (const c of this.cells) if (c.type === t) n++;
    return n;
  }
}
