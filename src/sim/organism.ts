/** Organism state (docs/03-organism.md §3.1). */
import { CELL_SPECS, CellType, rotX, rotY } from './cells';
import { Genome } from './genome';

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
}

export const enum DeathCause { Starvation = 0, Aging = 1, Eaten = 2, Parasite = 3, Catastrophe = 4, Nucleus = 5, Background = 6 }
export const DEATH_CAUSE_NAMES = ['голод', 'старость', 'съеден', 'паразиты', 'катастрофа', 'ядро разрушено', 'случайность'];

export const enum Diet { Light = 0, Plant = 1, Meat = 2, Detritus = 3 }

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
  diet = [0, 0, 0, 0];
  children = 0;
  /** cached sums */
  capacity = 0;
  upkeep = 0;
  bodyMatter = 0;
  packet: Genome | null = null;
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
      cap += s.capacity; up += s.upkeep; m += s.matter;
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
