/** Cell types and their physical properties (docs/03-organism.md §3.2). */
export const enum CellType {
  Nucleus = 0,
  Photo = 1,
  Root = 2,
  Mouth = 3,
  Flagellum = 4,
  Eye = 5,
  Nose = 6,
  Spike = 7,
  Armor = 8,
  Store = 9,
  Signal = 10,
  Adhesion = 11,
}

export const CELL_TYPE_COUNT = 12;

export interface CellSpec {
  name: string;
  /** matter (mu) the cell is made of */
  matter: number;
  /** energy (eu) dissipated to build it */
  build: number;
  /** upkeep (eu/tick) */
  upkeep: number;
  /** energy storage capacity (eu) */
  capacity: number;
  /** display colour #rrggbb */
  color: number;
  /** becomes meat (true) or detritus (false) on death */
  animal: boolean;
}

export const CELL_SPECS: CellSpec[] = [
  { name: 'nucleus', matter: 10, build: 200, upkeep: 20, capacity: 1000, color: 0xffffff, animal: false },
  { name: 'photo', matter: 8, build: 100, upkeep: 10, capacity: 300, color: 0x3ddc84, animal: false },
  { name: 'root', matter: 8, build: 100, upkeep: 6, capacity: 200, color: 0x9c6b3c, animal: false },
  { name: 'mouth', matter: 10, build: 150, upkeep: 30, capacity: 300, color: 0xff4d4d, animal: true },
  { name: 'flagellum', matter: 6, build: 120, upkeep: 15, capacity: 100, color: 0x56ccf2, animal: true },
  { name: 'eye', matter: 6, build: 150, upkeep: 25, capacity: 100, color: 0xb07cff, animal: true },
  { name: 'nose', matter: 6, build: 120, upkeep: 15, capacity: 100, color: 0xff8ad8, animal: true },
  { name: 'spike', matter: 8, build: 150, upkeep: 20, capacity: 100, color: 0xff9f1c, animal: true },
  { name: 'armor', matter: 20, build: 200, upkeep: 8, capacity: 50, color: 0x8e9aaf, animal: true },
  { name: 'store', matter: 12, build: 120, upkeep: 4, capacity: 5000, color: 0xffd23f, animal: false },
  { name: 'signal', matter: 6, build: 100, upkeep: 10, capacity: 100, color: 0xe0e0e0, animal: true },
  { name: 'adhesion', matter: 6, build: 100, upkeep: 8, capacity: 100, color: 0x2ec4b6, animal: false },
];

/** Direction vectors in body coordinates: 0=forward(up), 1=right, 2=back, 3=left. */
export const DIR_DX = [0, 1, 0, -1];
export const DIR_DY = [-1, 0, 1, 0];

/** Rotate body-space offset by rot quarter-turns clockwise. */
export function rotX(dx: number, dy: number, rot: number): number {
  switch (rot & 3) {
    case 0: return dx;
    case 1: return -dy;
    case 2: return -dx;
    default: return dy;
  }
}
export function rotY(dx: number, dy: number, rot: number): number {
  switch (rot & 3) {
    case 0: return dy;
    case 1: return dx;
    case 2: return -dy;
    default: return -dx;
  }
}
