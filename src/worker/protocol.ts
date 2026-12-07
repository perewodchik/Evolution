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
  mateId: number; infection: number; hasPacket: boolean; role: number;
  brain: { neurons: number; synapses: number; nodes: number[]; edges: [number, number, number][]; values: number[]; outputs: number[] } | null;
  species: SpeciesSummary | null;
}

export interface SpeciesSummary {
  id: number; parentId: number; name: string; hue: number; count: number; peak: number; peakTick: number;
  founded: number; extinct: number; role: number; traits: string[]; deaths: number[]; totalBorn: number;
}

export type Message =
  | { type: 'series'; series: Record<string, number[]>; muller: { tick: number; counts: [number, number][] }[]; species: SpeciesSummary[] }
  | { type: 'frame'; width: number; height: number; pixels: ArrayBuffer; tick: number }
  | { type: 'stats'; stats: TickStats; tps: number; matterOk: boolean; playing: boolean; reseeds: number }
  | { type: 'events'; events: SimEvent[] }
  | { type: 'inspect'; info: OrganismInfo | null };
