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
  | { type: 'inspect'; id: number }
  | { type: 'restore'; tick: number }
  | { type: 'save' }
  | { type: 'load'; text: string }
  | { type: 'param'; key: string; value: number | boolean }
  | { type: 'tool'; tool: Tool; x: number; y: number; r: number }
  | { type: 'catastrophe'; kind: 'eclipse' | 'plague' | 'epidemic' | 'flash'; x: number; y: number; r: number }
  | { type: 'locate'; id: number };

export type Tool = 'select' | 'light' | 'shade' | 'wall' | 'food' | 'erase' | 'pipette' | 'paste';

export interface OrganismInfo {
  id: number; parentId: number; generation: number; age: number;
  energy: number; capacity: number; matter: number; damage: number;
  upkeep: number; children: number; speciesId: number;
  cells: { type: number; dx: number; dy: number; dir: number }[];
  genome: { reg: Record<string, number>; genes: unknown[] };
  diet: number[];
  mateId: number; infection: number; hasPacket: boolean; role: number; links: number[];
  brain: { neurons: number; synapses: number; nodes: number[]; edges: [number, number, number][]; values: number[]; outputs: number[] } | null;
  species: SpeciesSummary | null;
}

export interface SpeciesSummary {
  id: number; parentId: number; name: string; hue: number; count: number; peak: number; peakTick: number;
  founded: number; extinct: number; role: number; traits: string[]; deaths: number[]; totalBorn: number;
}

export type Message =
  | { type: 'saved'; text: string; tick: number }
  | { type: 'snapshots'; ticks: number[] }
  | { type: 'located'; id: number; x: number; y: number }
  | { type: 'params'; params: Record<string, number | boolean> }
  | { type: 'series'; series: Record<string, number[]>; muller: { tick: number; counts: [number, number][] }[]; species: SpeciesSummary[] }
  | { type: 'frame'; width: number; height: number; pixels: ArrayBuffer; tick: number }
  | { type: 'stats'; stats: TickStats; tps: number; matterOk: boolean; playing: boolean; reseeds: number }
  | { type: 'events'; events: SimEvent[] }
  | { type: 'inspect'; info: OrganismInfo | null };
