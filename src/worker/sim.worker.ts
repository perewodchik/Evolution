/// <reference lib="webworker" />
import { defaultConfig } from '../sim/config';
import { LOCI } from '../sim/genome';
import { ColorScheme, Overlay, renderWorld } from '../sim/render';
import { Sim } from '../sim/sim';
import type { Command, Message, OrganismInfo, SpeciesSummary, Speed } from './protocol';
import { roleOf, Species } from '../sim/species';
import { INPUT_COUNT, OUTPUT_COUNT } from '../sim/brain';

function summary(s: Species): SpeciesSummary {
  return { id: s.id, parentId: s.parentId, name: s.name, hue: s.hue, count: s.count, peak: s.peak, peakTick: s.peakTick,
    founded: s.founded, extinct: s.extinct, role: s.role, traits: s.traits, deaths: s.deaths.slice(), totalBorn: s.totalBorn };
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
      mateId: o.mateId, infection: o.infection, hasPacket: !!o.packet, role: roleOf(o.diet),
      brain: o.brain ? {
        neurons: o.brain.neurons, synapses: o.brain.synapses,
        nodes: Array.from({ length: o.brain.nNodes }, (_, i) => i),
        edges: Array.from(o.brain.from, (f, i) => [f, o.brain!.to[i], o.brain!.w[i]] as [number, number, number]),
        values: Array.from(o.brain.cur),
        outputs: Array.from({ length: OUTPUT_COUNT }, (_, k) => o.brain!.cur[INPUT_COUNT + k]),
      } : null,
      species: sim.species.map.get(o.speciesId) ? summary(sim.species.map.get(o.speciesId)!) : null,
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
    case 'init': {
      const first = !sim;
      sim = new Sim(defaultConfig({ seed: c.seed, width: c.width, height: c.height, initialOrganisms: Math.round(c.width * c.height / 300) }));
      selected = 0; eventsSent = 0;
      sendFrame(); sendStats(); sendSeries();
      if (first) runSlice();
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
  }
};
