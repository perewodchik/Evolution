/// <reference lib="webworker" />
import { CatastropheKind, catastrophe } from '../sim/catastrophe';
import { PRESETS, defaultConfig } from '../sim/config';
import { DEFAULT_BALANCE } from '../sim/balance';
import { LOCI } from '../sim/genome';
import { ColorScheme, Overlay, renderWorld } from '../sim/render';
import { Sim } from '../sim/sim';
import type { Command, Message, OrganismInfo, SpeciesSummary, Speed } from './protocol';
import { Snapshot, restoreSnapshot, snapshotFromJSON, snapshotToJSON, takeSnapshot } from '../sim/snapshot';
import { cloneGenome, deserializeGenome, Genome, serializeGenome } from '../sim/genome';
import { DeathCause } from '../sim/organism';
import { Terrain } from '../sim/world';

// ---------------------------------------------------------------- snapshots (docs/12 §12.2)
const SNAP_INTERVAL = 10000, SNAP_MAX = 30;
let snapshots: Snapshot[] = [];
function autoSnapshot() {
  if (!sim || sim.tick % SNAP_INTERVAL !== 0) return;
  if (snapshots.length && snapshots[snapshots.length - 1].tick >= sim.tick) {
    // after a rewind, drop the abandoned future
    snapshots = snapshots.filter((s) => s.tick < sim!.tick);
  }
  snapshots.push(takeSnapshot(sim));
  if (snapshots.length > SNAP_MAX) {
    // thin: drop every second snapshot in the older half
    const half = Math.floor(snapshots.length / 2);
    snapshots = snapshots.filter((_, i) => i >= half || i % 2 === 0);
  }
  post({ type: 'snapshots', ticks: snapshots.map((s) => s.tick) });
}
let clipboard: Genome | null = null;

const PARAM_KEYS = ['seasonAmp', 'lightDrift', 'catastropheInterval', 'parasites', 'exchange', 'colonies', 'neural', 'reseed'] as const;
/** all balance numbers are sent: the UI shows every one (NF-7) */
const BAL_KEYS = Object.keys(DEFAULT_BALANCE);
function sendParams() {
  if (!sim) return;
  const p: Record<string, number | boolean> = {};
  for (const k of PARAM_KEYS) p[k] = (sim.cfg as unknown as Record<string, number | boolean>)[k];
  for (const k of BAL_KEYS) p['balance.' + k] = (sim.cfg.balance as unknown as Record<string, number>)[k];
  post({ type: 'params', params: p });
}

function applyTool(tool: string, x: number, y: number, r: number) {
  if (!sim) return;
  const w = sim.world;
  const cells: number[] = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) cells.push(w.idx(x + dx, y + dy));
  switch (tool) {
    case 'light': case 'shade':
      for (const i of cells) w.lightBase[i] = Math.max(0, Math.min(65535, Math.round(w.lightBase[i] * (tool === 'light' ? 1.25 : 0.8))));
      w.updateLight(sim.tick);
      sim.log('intervention', `Кисть ${tool === 'light' ? 'света' : 'тени'} (${x}, ${y})`);
      break;
    case 'wall':
      for (const i of cells) if (w.occ[i] === 0) {
        // soil and dead matter move out of the rock (conserved): to the centre-most free neighbour
        const j = w.idx(x + r + 1, y);
        w.nutrient[j] += w.nutrient[i]; w.detritus[j] += w.detritus[i]; w.meat[j] += w.meat[i];
        w.detritusEnergy[j] += w.detritusEnergy[i]; w.meatEnergy[j] += w.meatEnergy[i];
        w.nutrient[i] = w.detritus[i] = w.meat[i] = w.detritusEnergy[i] = w.meatEnergy[i] = 0;
        w.occ[i] = -1; w.terrain[i] = Terrain.Rock; w.light[i] = 0;
      }
      sim.log('intervention', `Стена (${x}, ${y})`);
      break;
    case 'food': {
      // move soil nutrient into detritus here (conserved; no energy added)
      for (const i of cells) { const m = w.drawNutrient(i % w.W, (i / w.W) | 0, 10); w.detritus[i] += m; }
      sim.log('intervention', `Еда (${x}, ${y})`);
      break;
    }
    case 'erase': {
      let n = 0;
      for (const i of cells) {
        if (w.occ[i] === -1) { w.occ[i] = 0; w.terrain[i] = Terrain.Plain; }
        const o = sim.findOrganismAt(i % w.W, (i / w.W) | 0);
        if (o) { sim.kill(o, DeathCause.Catastrophe); n++; }
      }
      w.updateLight(sim.tick);
      sim.alive = sim.alive.filter((o) => o.alive);
      sim.log('intervention', `Ластик: убрано ${n} особей`);
      break;
    }
    case 'pipette': {
      const o = sim.findOrganismAt(x, y);
      if (o) { clipboard = cloneGenome(o.genome); sim.log('intervention', `Пипетка: скопирован геном #${o.id}`); }
      break;
    }
    case 'paste':
      if (clipboard) {
        const o = sim.spawn(cloneGenome(clipboard), x, y, 0, [{ type: 0, dx: 0, dy: 0, dir: 0 }], 600, 20);
        if (o) sim.log('intervention', `Вставлен организм #${o.id}`, o.id);
      }
      break;
  }
  sendFrame(); sendStats();
}

function runCatastrophe(kind: CatastropheKind, x: number, y: number, r: number) {
  if (!sim) return;
  catastrophe(sim, kind, x, y, r);
  sendFrame(); sendStats();
}
import { roleOf, Species } from '../sim/species';
import { INPUT_COUNT, OUTPUT_COUNT } from '../sim/brain';

function summary(s: Species): SpeciesSummary {
  return { id: s.id, parentId: s.parentId, name: s.name, hue: s.hue, count: s.count, peak: s.peak, peakTick: s.peakTick,
    founded: s.founded, extinct: s.extinct, role: s.role, traits: s.traits, deaths: s.deaths.slice(), totalBorn: s.totalBorn,
    crosses: Object.entries(s.crosses ?? {}).map(([id, n]) => ({ id: Number(id), name: sim!.species.map.get(Number(id))?.name ?? '?', n })).sort((x, y) => y.n - x.n).slice(0, 6) };
}
let lastSeries = 0;
function sendSeries() {
  if (!sim) return;
  const st = sim.stats2;
  const species: SpeciesSummary[] = [];
  const inMuller = new Set<number>();
  for (const m of st.muller) for (const [id] of m.counts) inMuller.add(id);
  for (const s of sim.species.map.values()) if (s.count > 0 || s.established || inMuller.has(s.id)) species.push(summary(s));
  post({ type: 'series', series: st.series as unknown as Record<string, number[]>, muller: st.muller, species });
}

let sim: Sim | null = null;
let playing = false;
let speed: Speed = 1;
let scheme: ColorScheme = 'anatomy';
let overlay: Overlay = 'none';
let selected = 0;
let running = false;
let lastFrame = 0;
let lastStats = 0;
let eventsSent = 0;
let tpsWindow: number[] = [];

const post = (m: Message, t?: Transferable[]) => (self as unknown as Worker).postMessage(m, t ?? []);

function sendFrame() {
  if (!sim) return;
  const { W, H } = sim.world;
  const px = new Uint8ClampedArray(W * H * 4);
  renderWorld(sim, px, scheme, overlay, selected);
  post({ type: 'frame', width: W, height: H, pixels: px.buffer, tick: sim.tick }, [px.buffer]);
}

function sendStats() {
  if (!sim) return;
  const now = performance.now();
  tpsWindow = tpsWindow.filter((t) => now - t < 1000);
  post({
    type: 'stats', stats: sim.stats(), tps: tpsWindow.length, matterOk: sim.matterNow() === sim.totalMatter,
    playing, reseeds: sim.reseeds,
  });
  if (sim.events.length !== eventsSent) {
    post({ type: 'events', events: sim.events.slice(-200) });
    eventsSent = sim.events.length;
  }
  if (selected) sendInspect(selected);
}

function ancestorsOf(id: number): number[] {
  const out: number[] = [];
  for (let p = sim!.byId.get(id); p && out.length < 12; p = sim!.byId.get(p.parentId)) out.push(p.id);
  return out;
}
function lineageOf(speciesId: number): { id: number; name: string; hue: number }[] {
  const out: { id: number; name: string; hue: number }[] = [];
  for (let s = sim!.species.map.get(speciesId); s && out.length < 50; s = sim!.species.map.get(s.parentId)) out.push({ id: s.id, name: s.name, hue: s.hue });
  return out;
}

function sendInspect(id: number) {
  if (!sim) return;
  const o = sim.alive.find((x) => x.id === id) ?? null;
  let info: OrganismInfo | null = null;
  if (o) {
    info = {
      id: o.id, parentId: o.parentId, generation: o.generation, age: o.age,
      energy: o.energy, capacity: o.capacity, matter: o.matter, damage: Math.round(o.damage),
      upkeep: o.upkeep, children: o.children, speciesId: o.speciesId,
      cells: o.cells.map((c) => ({ type: c.type, dx: c.dx, dy: c.dy, dir: c.dir })),
      genome: { reg: Object.fromEntries(LOCI.map((l, i) => [l.name, o.genome.reg[i]])), genes: o.genome.genes },
      diet: o.diet.slice(),
      mateId: o.mateId, infection: o.infection, hasPacket: !!o.packet, role: roleOf(o.diet), links: o.links.slice(),
      brain: o.brain ? {
        neurons: o.brain.neurons, synapses: o.brain.synapses,
        nodes: Array.from({ length: o.brain.nNodes }, (_, i) => i),
        edges: Array.from(o.brain.from, (f, i) => [f, o.brain!.to[i], o.brain!.w[i]] as [number, number, number]),
        values: Array.from(o.brain.cur),
        outputs: Array.from({ length: OUTPUT_COUNT }, (_, k) => o.brain!.cur[INPUT_COUNT + k]),
      } : null,
      species: sim.species.map.get(o.speciesId) ? summary(sim.species.map.get(o.speciesId)!) : null,
      ancestors: ancestorsOf(o.parentId),
      lineage: lineageOf(o.speciesId),
      genomeJSON: serializeGenome(o.genome),
    };
  } else selected = 0;
  post({ type: 'inspect', info });
}

function runSlice() {
  if (!sim) return;
  const start = performance.now();
  if (playing) {
    const budget = speed === 0 ? 40 : 14;
    const maxTicks = speed === 0 ? Infinity : speed;
    let n = 0;
    while (n < maxTicks && performance.now() - start < budget) {
      sim.step(); n++;
      tpsWindow.push(performance.now());
      autoSnapshot();
    }
  }
  const now = performance.now();
  const frameEvery = speed === 0 ? 500 : 33;
  if (now - lastFrame > frameEvery) { lastFrame = now; sendFrame(); }
  if (now - lastStats > 250) { lastStats = now; sendStats(); }
  if (now - lastSeries > 2000) { lastSeries = now; sendSeries(); }
  setTimeout(runSlice, playing && speed !== 0 ? Math.max(0, 16 - (performance.now() - start)) : playing ? 0 : 50);
}

self.onmessage = (e: MessageEvent<Command>) => {
  const c = e.data;
  switch (c.type) {
    case 'note': if (sim && c.text.trim()) { sim.log('note', c.text.trim()); sendStats(); } break;
    case 'genome':
      try { clipboard = deserializeGenome(c.text); sim?.log('intervention', 'Геном загружен в буфер вставки'); sendStats(); }
      catch { sim?.log('intervention', 'Не удалось прочитать геном из файла'); sendStats(); }
      break;
    case 'init': {
      const first = !running;
      const preset = PRESETS[c.preset ?? 'standard'] ?? PRESETS.standard;
      sim = new Sim(defaultConfig({ ...preset.patch, seed: c.seed, width: c.width, height: c.height, initialOrganisms: Math.round(c.width * c.height / 300) }));
      sim.log('start', `Мир «${preset.name}», seed ${c.seed}, ${c.width}×${c.height}`);
      selected = 0; eventsSent = 0; snapshots = [];
      snapshots.push(takeSnapshot(sim));
      post({ type: 'snapshots', ticks: [0] });
      sendParams();
      sendFrame(); sendStats(); sendSeries();
      if (first) { running = true; runSlice(); }
      break;
    }
    case 'play': playing = true; break;
    case 'pause': playing = false; sendStats(); break;
    case 'step': if (sim) { for (let i = 0; i < c.n; i++) sim.step(); sendFrame(); sendStats(); } break;
    case 'speed': speed = c.speed; break;
    case 'scheme': scheme = c.scheme; sendFrame(); break;
    case 'overlay': overlay = c.overlay; sendFrame(); break;
    case 'select': {
      const o = sim?.findOrganismAt(c.x, c.y);
      selected = o ? o.id : 0;
      sendInspect(selected); sendFrame();
      break;
    }
    case 'inspect': selected = c.id; sendInspect(c.id); break;
    case 'restore': {
      let best: Snapshot | null = null;
      for (const sn of snapshots) if (sn.tick <= c.tick && (!best || sn.tick > best.tick)) best = sn;
      if (best) { sim = restoreSnapshot(best); eventsSent = 0; sim.log('rewind', `Перемотка к тику ${best.tick}`); sendFrame(); sendStats(); sendSeries(); }
      break;
    }
    case 'save': if (sim) post({ type: 'saved', text: snapshotToJSON(takeSnapshot(sim)), tick: sim.tick }); break;
    case 'load': {
      sim = restoreSnapshot(snapshotFromJSON(c.text));
      snapshots = [takeSnapshot(sim)];
      eventsSent = 0; selected = 0;
      post({ type: 'snapshots', ticks: [sim.tick] });
      sendFrame(); sendStats(); sendSeries(); sendParams();
      if (!running) { running = true; runSlice(); }
      break;
    }
    case 'param': {
      if (!sim) break;
      if (c.key.startsWith('balance.')) (sim.cfg.balance as unknown as Record<string, number>)[c.key.slice(8)] = c.value as number;
      else (sim.cfg as unknown as Record<string, number | boolean>)[c.key] = c.value;
      sim.log('param', `Параметр ${c.key} = ${c.value}`);
      sendParams();
      break;
    }
    case 'tool': applyTool(c.tool, c.x, c.y, c.r); break;
    case 'catastrophe': runCatastrophe(c.kind, c.x, c.y, c.r); break;
    case 'locate': {
      const o = sim?.alive.find((x) => x.id === c.id);
      if (o) post({ type: 'located', id: o.id, x: o.x, y: o.y });
      break;
    }
  }
};
