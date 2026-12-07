/** Organism state (docs/03-organism.md §3.1). */
import { CELL_SPECS, CellType, rotX, rotY } from './cells';
import { Genome } from './genome';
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
  /** diet totals (energy eu) by source */
  diet = [0, 0, 0, 0, 0];
  /** velocity and position/rotation accumulators (docs/03 §3.4) */
  vx = 0; vy = 0; vr = 0;
  px = 0; py = 0; pr = 0;
  /** contact bitmask by body sector F=1,R=2,B=4,L=8 (last tick) */
  touch = 0;
  /** damage received last tick */
  hurt = 0;
  children = 0;
  /** cached sums */
  capacity = 0;
  upkeep = 0;
  bodyMatter = 0;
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

  constructor(
    public id: number,
    public parentId: number,
    public mateId: number,
    public genome: Genome,
    public x: number,
    public y: number,
    public rot: number,
    public birthTick: number,
  ) {}

  recompute(): void {
    let cap = 0, up = 0, m = 0;
    for (const c of this.cells) {
      const s = CELL_SPECS[c.type];
      cap += s.capacity; up += s.upkeep; m += c.hp;
    }
    this.capacity = cap; this.upkeep = up; this.bodyMatter = m;
  }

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
