/** Full-state snapshots: rewind, save/load, branching (docs/12 §12.2). Restored runs continue bit-identically. */
import { compileBrain } from './brain';
import { WorldConfig } from './config';
import { Genome } from './genome';
import { Organism, makeCell } from './organism';
import { Sim } from './sim';
import { Species } from './species';
import { SERIES_KEYS } from './stats';

type Arr = Int32Array | Uint16Array | Uint32Array | Uint8Array | Float32Array;

export interface Snapshot {
  version: 1;
  cfg: WorldConfig;
  tick: number;
  world: Record<string, Arr | number>;
  lightEvents?: { x: number; y: number; r: number; f: number; until: number }[];
  scent: Float32Array[];
  organisms: OrgState[];
  aliveOrder: number[];
  slots: number;
  freeSlots: number[];
  counters: Record<string, number>;
  rng: Record<string, number[]>;
  ledger: ReturnType<Sim['ledger']['toJSON']>;
  seenTypes: number[];
  seenRoles: number[];
  events: Sim['events'];
  species: { next: number; rng: number[]; list: Species[] };
  stats: { series: Record<string, number[]>; muller: Sim['stats2']['muller']; window: number[]; seen: number[]; streak: [number, number][]; stagnant: number };
}

interface OrgState {
  slot: number;
  fields: Record<string, unknown>;
  genome: Genome;
  packet: Genome | null;
  brain: { w: Float32Array; prev: Float32Array; cur: Float32Array } | null;
}

const WORLD_ARRAYS = ['occ', 'terrain', 'lightBase', 'light', 'nutrient', 'detritus', 'detritusEnergy', 'meat', 'meatEnergy', 'parasites', 'parasiteKey'] as const;
const ORG_FIELDS = ['id', 'parentId', 'mateId', 'x', 'y', 'rot', 'birthTick', 'alive', 'energy', 'matter', 'damage', 'infection', 'age', 'speciesId',
  'generation', 'diet', 'children', 'vx', 'vy', 'vr', 'px', 'py', 'pr', 'touch', 'hurt', 'packetFrom', 'packetSpecies', 'infKey', 'defectRate',
  'ctlMove', 'ctlTurn', 'eatOut', 'attackOut', 'reproOut', 'mateOut', 'signalOut', 'scentOut', 'attachOut', 'detachOut', 'links', 'cells'] as const;
const COUNTERS = ['nextId', 'nextHid', 'totalMatter', 'reseeds', 'exchanges', 'recombinantBirths', 'births', 'deaths', 'dominantRole', 'lastExchanges'] as const;

const cloneGenome = (g: Genome): Genome => ({ reg: new Float64Array(g.reg), lock: g.lock, genes: g.genes.map((x) => ({ ...x })) });
const deep = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export function takeSnapshot(sim: Sim): Snapshot {
  const w = sim.world as unknown as Record<string, Arr | number>;
  const world: Record<string, Arr | number> = { ox: sim.world.ox, oy: sim.world.oy };
  const lightEvents = deep(sim.world.lightEvents);
  for (const k of WORLD_ARRAYS) world[k] = (w[k] as Arr).slice();
  const organisms: OrgState[] = [];
  for (const o of sim.orgs) {
    if (!o) continue;
    const fields: Record<string, unknown> = {};
    for (const k of ORG_FIELDS) fields[k] = deep((o as unknown as Record<string, unknown>)[k]);
    organisms.push({
      slot: o.slot, fields, genome: cloneGenome(o.genome), packet: o.packet ? cloneGenome(o.packet) : null,
      brain: o.brain ? { w: o.brain.w.slice(), prev: o.brain.prev.slice(), cur: o.brain.cur.slice() } : null,
    });
  }
  const counters: Record<string, number> = {};
  for (const k of COUNTERS) counters[k] = (sim as unknown as Record<string, number>)[k];
  const st = sim.stats2;
  return {
    version: 1, cfg: deep(sim.cfg), tick: sim.tick, world, lightEvents,
    scent: sim.scent.c.map((a) => a.slice()),
    organisms, aliveOrder: sim.alive.map((o) => o.slot), slots: sim.orgs.length, freeSlots: sim.freeSlots.slice(),
    counters,
    rng: { world: sim.rngWorld.getState(), order: sim.rngOrder.getState(), mut: sim.rngMut.getState(), life: sim.rngLife.getState(), catastrophe: sim.rngCatastrophe.getState() },
    ledger: deep(sim.ledger.toJSON()),
    seenTypes: [...sim.seenTypes], seenRoles: [...sim.seenRoles],
    events: deep(sim.events),
    species: { next: sim.species.nextId, rng: sim.species.rng.getState(), list: Array.from(sim.species.map.values()).map((s) => ({ ...deep({ ...s, ref: null }), ref: cloneGenome(s.ref) })) },
    stats: { series: deep(st.series), muller: deep(st.muller), window: [st.births, st.deaths, st.recomb, st.exchanges], seen: [...st.seenPhenotypes], streak: [...st.geneStreak], stagnant: st.stagnant },
  };
}

export function restoreSnapshot(snap: Snapshot): Sim {
  const sim = new Sim(deep(snap.cfg), false);
  sim.tick = snap.tick;
  const w = sim.world as unknown as Record<string, Arr | number>;
  for (const k of WORLD_ARRAYS) (w[k] as Arr).set(snap.world[k] as Arr);
  sim.world.ox = snap.world.ox as number; sim.world.oy = snap.world.oy as number;
  sim.world.lightEvents = deep(snap.lightEvents ?? []);
  sim.world.freeParasites = sim.world.parasites.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
  snap.scent.forEach((a, k) => sim.scent.c[k].set(a));
  sim.orgs = new Array(snap.slots).fill(null);
  for (const s of snap.organisms) {
    const f = s.fields as Record<string, never>;
    const o = new Organism(f.id, f.parentId, f.mateId, cloneGenome(s.genome), f.x, f.y, f.rot, f.birthTick);
    for (const k of ORG_FIELDS) if (f[k] !== undefined) (o as unknown as Record<string, unknown>)[k] = deep(f[k]); // older files lack newer fields
    o.cells = o.cells.map(makeCell);
    o.slot = s.slot;
    o.packet = s.packet ? cloneGenome(s.packet) : null;
    o.recompute();
    if (s.brain) {
      const b = compileBrain(o.genome)!;
      b.w.set(s.brain.w); b.prev.set(s.brain.prev); b.cur.set(s.brain.cur);
      o.brain = b;
    }
    sim.orgs[s.slot] = o;
  }
  sim.freeSlots = snap.freeSlots.slice();
  sim.alive = snap.aliveOrder.map((slot) => sim.orgs[slot]!);
  sim.rebuildCrown();
  for (const o of sim.alive) sim.byId.set(o.id, o);
  for (const k of COUNTERS) (sim as unknown as Record<string, number>)[k] = snap.counters[k];
  sim.rngWorld.setState(snap.rng.world); sim.rngOrder.setState(snap.rng.order);
  sim.rngMut.setState(snap.rng.mut); sim.rngLife.setState(snap.rng.life);
  if (snap.rng.catastrophe) sim.rngCatastrophe.setState(snap.rng.catastrophe);
  sim.ledger.load(snap.ledger);
  sim.seenTypes = new Set(snap.seenTypes); sim.seenRoles = new Set(snap.seenRoles);
  sim.events = deep(snap.events);
  sim.species.nextId = snap.species.next; sim.species.rng.setState(snap.species.rng);
  for (const s of snap.species.list) sim.species.map.set(s.id, { ...deep({ ...s, ref: null }), ref: cloneGenome(s.ref) } as Species);
  const st = sim.stats2;
  st.series = deep(snap.stats.series) as typeof st.series; st.muller = deep(snap.stats.muller);
  // files saved before a series key existed: pad it with zeros
  const len = st.series.tick.length;
  for (const k of SERIES_KEYS) if (!st.series[k]) st.series[k] = new Array(len).fill(0);
  [st.births, st.deaths, st.recomb, st.exchanges] = snap.stats.window;
  st.seenPhenotypes = new Set(snap.stats.seen); st.geneStreak = new Map(snap.stats.streak); st.stagnant = snap.stats.stagnant;
  return sim;
}

// ------------------------------------------------------------------ file format (.evo): JSON with base64 typed arrays

const TYPES: Record<string, new (b: ArrayBuffer) => Arr> = { Int32Array, Uint16Array, Uint32Array, Uint8Array, Float32Array, Float64Array: Float64Array as never };

function b64(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

export function snapshotToJSON(snap: Snapshot): string {
  return JSON.stringify(snap, (_k, v) => {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const a = v as unknown as Arr;
      return { __ta: a.constructor.name, d: b64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)) };
    }
    return v;
  });
}

export function snapshotFromJSON(text: string): Snapshot {
  return JSON.parse(text, (_k, v) => {
    if (v && typeof v === 'object' && '__ta' in v) {
      const u8 = unb64(v.d);
      return new TYPES[v.__ta](u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
    }
    return v;
  }) as Snapshot;
}
