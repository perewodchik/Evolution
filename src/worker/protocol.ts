import type { ColorScheme, Overlay } from '../sim/render';
import type { TickStats, SimEvent } from '../sim/sim';

export type Speed = 1 | 10 | 100 | 0; // 0 = MAX (no per-tick render)

export type Command =
  | { type: 'init'; seed: number; width: number; height: number }
  | { type: 'play' } | { type: 'pause' }
  | { type: 'step'; n: number }
  | { type: 'speed'; speed: Speed }
  | { type: 'scheme'; scheme: ColorScheme }
  | { type: 'overlay'; overlay: Overlay }
  | { type: 'select'; x: number; y: number }
  | { type: 'inspect'; id: number };

export interface OrganismInfo {
  id: number; parentId: number; generation: number; age: number;
  energy: number; capacity: number; matter: number; damage: number;
  upkeep: number; children: number; speciesId: number;
  cells: { type: number; dx: number; dy: number; dir: number }[];
  genome: { reg: Record<string, number>; genes: unknown[] };
  diet: number[];
}

export type Message =
  | { type: 'frame'; width: number; height: number; pixels: ArrayBuffer; tick: number }
  | { type: 'stats'; stats: TickStats; tps: number; matterOk: boolean; playing: boolean; reseeds: number }
  | { type: 'events'; events: SimEvent[] }
  | { type: 'inspect'; info: OrganismInfo | null };
