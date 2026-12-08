/** Simulation core: tick phases (docs/13-architecture.md §13.4). Pure, no DOM. */
import { CELL_SPECS, CellType, DIR_DX, DIR_DY } from './cells';
import { WorldConfig } from './config';
import { GeneKind, GrowGene, LOCUS, MORPH_MAX, distance, hashGenome, mutate, recombine, startGenome } from './genome';
import { Ledger } from './ledger';
import { Cell, DeathCause, Diet, Organism, makeCell } from './organism';
import { Hasher, Rng } from './rng';
import { World } from './world';
import { SpeciesRegistry, SPECIES, ROLE_NAMES, roleOf } from './species';
import { Stats } from './stats';
import { feedAll, moveAll } from './animals';
import { scheduledCatastrophe } from './catastrophe';
import { colonies, link, shareEnergy, touching, updateLinks } from './colony';
import { INPUT_COUNT, OUTPUT_COUNT, brainCost, compileBrain } from './brain';
import { ScentField, emitScents, fillInputs, readOutputs } from './senses';
import { EXCHANGE, exchangeGenes, incompatibility, parasitesDecay, parasitesStep, releaseParasites } from './genetics';


export interface SimEvent { tick: number; kind: string; text: string; orgId?: number }

export interface TickStats {
  tick: number;
  population: number;
  cells: number;
  births: number;
  deaths: number;
  deathsByCause: number[];
  lightIn: number;
  dissipated: number;
  bodyMatter: number;
  freeMatter: number;
  maxCells: number;
  cellTypeCounts: number[];
  /** organisms whose food energy exceeds light energy */
  heterotrophs: number;
  /** organisms with at least one flagellum */
  movers: number;
}

/** nb9 index of the neighbour in world direction 0=up,1=right,2=down,3=left */
const NB_OF_DIR = [1, 5, 7, 3];

export class Sim {
  readonly world: World;
  readonly ledger = new Ledger();
  readonly scent: ScentField;
  readonly species: SpeciesRegistry;
  readonly stats2 = new Stats();
  /** dominant role last census */
  dominantRole = -1;
  tick = 0;
  orgs: (Organism | null)[] = [];
  freeSlots: number[] = [];
  alive: Organism[] = [];
  nextId = 1;
  nextHid = 1;
  /** M_total: fixed at creation */
  totalMatter = 0;
  events: SimEvent[] = [];
  /** cell types ever seen (for first-appearance events) */
  seenTypes = new Set<number>();
  reseeds = 0;
  exchanges = 0;
  recombinantBirths = 0;
  births = 0;
  deaths = 0;
  deathsByCause = [0, 0, 0, 0, 0, 0, 0];

  // independent RNG streams (docs/12 §12.1)
  readonly rngWorld: Rng;
  readonly rngOrder: Rng;
  readonly rngMut: Rng;
  readonly rngLife: Rng;
  /** catastrophes (manual and scheduled) — own stream so they do not shift the others */
  readonly rngCatastrophe: Rng;

  /**
   * Crown overlap: how many photo-cell crowns (3×3) cover each world cell. Maintained incrementally
   * whenever a photo cell is placed, removed or moved (crownAdd); rebuildCrown recomputes it from scratch.
   */
  crown: Uint8Array;
  /** living organisms by id (maintained at insert and kill) */
  byId = new Map<number, Organism>();

  constructor(readonly cfg: WorldConfig, init = true) {
    this.world = new World(cfg);
    this.rngWorld = new Rng(cfg.seed, 1);
    this.rngOrder = new Rng(cfg.seed, 2);
    this.rngMut = new Rng(cfg.seed, 3);
    this.rngLife = new Rng(cfg.seed, 4);
    this.rngCatastrophe = new Rng(cfg.seed, 5);
    this.crown = new Uint8Array(this.world.N);
    this.scent = new ScentField(this.world.W, this.world.H);
    this.species = new SpeciesRegistry(cfg.seed);
    if (!init) return;
    this.world.generate(this.rngWorld);
    this.totalMatter = this.world.sumMatter();
    this.seed(cfg.initialOrganisms);
  }

  readonly hid = (): number => this.nextHid++;

  mutateGenome(g: Organism['genome']): Organism['genome'] {
    return mutate(g, {
      rng: this.rngMut, nextHid: this.hid, cellTypes: this.cfg.enabledCellTypes, neural: this.cfg.neural, inputs: INPUT_COUNT, outputs: OUTPUT_COUNT,
    }).genome;
  }

  log(kind: string, text: string, orgId?: number): void {
    this.events.push({ tick: this.tick, kind, text, orgId });
    if (this.events.length > 5000) this.events.splice(0, 1000);
  }

  // ------------------------------------------------------------ seeding

  /** Spawn start organisms in bright free cells; matter drawn from soil, energy injected. */
  seed(n: number): void {
    const w = this.world;
    let placed = 0;
    let sp: ReturnType<SpeciesRegistry['found']> | null = null;
    for (let attempt = 0; attempt < n * 50 && placed < n; attempt++) {
      const x = this.rngWorld.int(w.W), y = this.rngWorld.int(w.H);
      const i = w.idx(x, y);
      if (w.occ[i] !== 0 || w.light[i] < 30000) continue;
      const fy = w.idx(x, y - 1);
      if (w.occ[fy] !== 0) continue;
      const genome = startGenome(this.rngWorld, this.hid);
      const o = new Organism(this.nextId++, 0, 0, genome, x, y, 0, this.tick);
      const need = CELL_SPECS[CellType.Nucleus].matter + CELL_SPECS[CellType.Photo].matter;
      const got = w.drawNutrient(x, y, need);
      o.matter = got;
      if (!this.addCell(o, { type: CellType.Nucleus, dx: 0, dy: 0, dir: 0, hp: 0 }, true)) { w.nutrient[i] += got; continue; }
      this.addCell(o, { type: CellType.Photo, dx: 0, dy: -1, dir: 0, hp: 0 }, true);
      o.energy = this.ledger.inject(this.cfg.initialEnergy);
      if (!sp) sp = this.species.found(o, this.tick);
      this.insert(o);
      this.species.enter(o, sp, this.tick);
      placed++;
    }
    if (placed) this.log('seed', `Подсев: ${placed} одноклеточных`);
  }

  /**
   * Place an organism with an explicit body (tests, editor, paste). Matter comes from soil nearby,
   * energy is injected (journalled). Returns null if the cells are not free.
   */
  spawn(genome: Organism['genome'], x: number, y: number, rot: number, layout: { type: number; dx: number; dy: number; dir: number }[], energy: number, matter = 0): Organism | null {
    const w = this.world;
    const o = new Organism(this.nextId++, 0, 0, genome, x, y, rot, this.tick);
    for (const c of layout) if (w.occ[w.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy))] !== 0) return null;
    const need = layout.reduce((a, c) => a + CELL_SPECS[c.type].matter, 0) + matter;
    o.matter = w.drawNutrient(x, y, need);
    for (const c of layout) this.addCell(o, { ...c, hp: 0 }, true);
    o.energy = this.ledger.inject(energy);
    this.insert(o);
    this.species.enter(o, this.species.found(o, this.tick), this.tick);
    if (o.energy > o.capacity) o.energy -= this.ledger.dissipate(o.energy - o.capacity, 'overflow');
    return o;
  }

  private insert(o: Organism): void {
    const slot = this.freeSlots.length ? this.freeSlots.pop()! : this.orgs.length;
    o.slot = slot;
    this.orgs[slot] = o;
    this.byId.set(o.id, o);
    for (const c of o.cells) {
      c.wi = this.world.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy));
      this.world.occ[c.wi] = slot + 1;
      if (c.type === CellType.Photo) this.crownAdd(c.wi, 1);
    }
    o.recompute();
    o.brain = this.cfg.neural ? compileBrain(o.genome) : null;
    this.alive.push(o);
  }

  /** Build a cell: takes matter from o.matter; when `free`, build energy is not charged. */
  private addCell(o: Organism, c: Cell, free = false): boolean {
    c = makeCell(c);
    const s = CELL_SPECS[c.type];
    if (o.matter < s.matter) return false;
    if (!free) {
      if (o.energy < s.build) return false;
      o.energy -= this.ledger.dissipate(s.build, 'build');
    }
    o.matter -= s.matter;
    c.hp = s.matter;
    o.cells.push(c);
    if (o.slot >= 0) {
      c.wi = this.world.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy));
      this.world.occ[c.wi] = o.slot + 1;
      if (c.type === CellType.Photo) this.crownAdd(c.wi, 1);
      o.recompute();
    }
    if (!this.seenTypes.has(c.type)) {
      this.seenTypes.add(c.type);
      if (this.tick > 0) this.log('first-organ', `Первая клетка типа «${s.name}»`, o.id);
    }
    return true;
  }

  // ------------------------------------------------------------ tick

  step(): void {
    const w = this.world, b = this.cfg.balance;
    this.ledger.resetTick();
    this.births = 0; this.deaths = 0;
    this.deathsByCause.fill(0);

    // 1. environment
    if (this.tick % this.cfg.lightUpdateInterval === 0) w.updateLight(this.tick);
    if (this.tick % b.decayInterval === 0) w.decay(this.ledger);
    if (this.tick % (b.decayInterval * 4) === 0) parasitesDecay(this);
    if (this.tick % b.nutrientDiffInterval === 0) w.diffuseNutrient();

    if (this.cfg.catastropheInterval > 0 && this.tick > 0 && this.tick % this.cfg.catastropheInterval === 0) scheduledCatastrophe(this);

    // order
    const order = this.alive.slice();
    this.rngOrder.shuffle(order);

    // 2–3. senses and brains
    this.scent.step();
    for (const o of order) {
      if (o.brain) { fillInputs(this, o, o.brain); o.brain.step(); }
      readOutputs(o, o.brain);
    }
    emitScents(this, order);

    // 4–5. thrust and movement; 7. feeding and attack
    for (const o of order) { o.touch = 0; o.hurt = 0; }
    const byId = updateLinks(this, order);
    moveAll(this, order, colonies(order, byId));
    if (this.cfg.exchange && this.tick % EXCHANGE.interval === 0) exchangeGenes(this, order);
    feedAll(this, order);
    parasitesStep(this, order);

    // 8. metabolism: photosynthesis with geometric shading
    for (const o of order) if (o.alive && o.cells.length) this.metabolize(o);
    shareEnergy(order, byId);

    // 9. development
    for (const o of order) if (o.alive && (o.age + o.id) % b.growthInterval === 0) this.grow(o);

    // 10. reproduction
    for (const o of order) if (o.alive) this.tryReproduce(o);

    // 11. cleanup
    this.alive = this.alive.filter((o) => o.alive);
    for (const o of this.alive) o.age++;

    if (this.alive.length === 0 && this.cfg.reseed) {
      this.reseeds++;
      this.log('extinction', 'Жизнь угасла — подсев');
      this.seed(this.cfg.initialOrganisms);
    }
    this.tick++;
    this.bookkeeping();
  }

  private bookkeeping(): void {
    const sp = this.species;
    if (this.tick % 100 === 0) {
      for (const s of sp.map.values()) {
        if (!s.established && s.count >= SPECIES.established) {
          s.established = true;
          const parent = sp.map.get(s.parentId);
          const traits = s.traits.length ? ` (новое: ${s.traits.join(', ')})` : '';
          this.log('species', parent ? `Новый вид ${s.name} отделился от ${parent.name}${traits}` : `Вид ${s.name} основан`);
        }
      }
    }
    if (this.tick % SPECIES.refreshInterval === 0) sp.refresh(this.alive);
    if (this.tick % this.stats2.interval === 0) {
      sp.census(this.alive);
      this.stats2.exchanges = this.exchanges - this.lastExchanges; this.lastExchanges = this.exchanges;
      const prevSpecies = this.stats2.series.species.length ? this.stats2.series.species[this.stats2.series.species.length - 1] : 0;
      this.stats2.record(this);
      this.stats2.compact();
      const S = this.stats2.series;
      const nowSpecies = S.species[S.species.length - 1];
      if (prevSpecies >= 10 && nowSpecies < prevSpecies * 0.7) this.log('mass-extinction', `Массовое вымирание: видов ${prevSpecies} → ${nowSpecies}`);
      if (this.stats2.stagnant === 20) this.log('stagnation', 'Застой: 20 интервалов без новых фенотипов');
      const rf = S.recombFraction[S.recombFraction.length - 1];
      if (rf > 0.1 && !this.seenRoles.has(100)) { this.seenRoles.add(100); this.log('sex', `Рекомбинация стала регулярной: ${(rf * 100).toFixed(0)}% рождений`); }
      // dominant role change
      const roles = [0, 0, 0, 0, 0, 0, 0];
      for (const o of this.alive) roles[roleOf(o.diet)]++;
      let best = 0;
      for (let r = 1; r < 6; r++) if (roles[r] > roles[best]) best = r;
      if (best !== this.dominantRole && this.alive.length) {
        if (this.dominantRole >= 0) this.log('role', `Доминирующая роль: ${ROLE_NAMES[best]}`);
        this.dominantRole = best;
      }
      // first heterotroph roles
      for (let r = 1; r < 6; r++) {
        if (roles[r] >= 5 && !this.seenRoles.has(r)) { this.seenRoles.add(r); this.log('role', `Появились: ${ROLE_NAMES[r]} (${roles[r]})`); }
      }
    }
  }
  lastExchanges = 0;
  seenRoles = new Set<number>();

  crownAdd(wi: number, d: number): void {
    const nb = this.world.nb9, cr = this.crown, base = wi * 9;
    for (let k = 0; k < 9; k++) cr[nb[base + k]] += d;
  }

  /** Recompute crown overlap from all living photo cells (after restoring a snapshot; tests). */
  rebuildCrown(): void {
    this.crown.fill(0);
    for (const o of this.alive) for (const c of o.cells) if (c.type === CellType.Photo) this.crownAdd(c.wi!, 1);
  }


  private metabolize(o: Organism): void {
    const w = this.world, b = this.cfg.balance, cr = this.crown;
    // income
    let income = 0;
    const matterCap = Math.max(20, Math.floor(o.gMatterCapacity * o.bodyMatter));
    const center = b.crownCenter, side = (1 - b.crownCenter) / 8;
    for (const c of o.cells) {
      if (c.defect) continue;
      if (c.type === CellType.Photo) {
        const nb = w.nb9, base = c.wi! * 9;
        let e = 0;
        for (let k = 0; k < 9; k++) {
          const j = nb[base + k];
          e += (w.light[j] * (k === 4 ? center : side)) / cr[j];
        }
        income += (e / 65535) * b.photoMax;
        if (o.matter < matterCap) o.matter += this.uptake(c.wi!, b.photoUptake, o.rot);
      } else if (c.type === CellType.Nucleus && o.matter < matterCap) {
        o.matter += this.uptake(c.wi!, b.photoUptake, o.rot);
      } else if (c.type === CellType.Root) {
        if (o.matter < matterCap) o.matter += this.uptake(c.wi!, b.rootUptake, o.rot);
        this.absorbOrganic(o, c.wi!);
      }
    }
    const inc = Math.floor(income);
    o.energy += this.ledger.light(inc);
    o.d0 += inc;

    // upkeep, repair, aging
    const up = o.upkeep + brainCost(o.brain) + (o.packet ? EXCHANGE.packetUpkeep : 0);
    const repair = Math.floor(o.gRepair * b.repairBudget * up);
    const pay = Math.min(o.energy, up);
    o.energy -= this.ledger.dissipate(pay, 'upkeep');
    if (pay < up) {
      // starvation: shed a cell (its matter returns to free matter pool), or die
      if (!this.starve(o)) { this.kill(o, DeathCause.Starvation); return; }
    }
    const rpay = Math.min(o.energy, repair);
    o.energy -= this.ledger.dissipate(rpay, 'repair');
    o.damage = Math.max(0, o.damage + up * b.agingRate - rpay * b.repairEfficiency);

    // overflow
    if (o.energy > o.capacity) o.energy -= this.ledger.dissipate(o.energy - o.capacity, 'overflow');
    // excretion
    if (o.matter > matterCap * 2) {
      const ex = o.matter - matterCap * 2;
      o.matter -= ex; w.nutrient[w.idx(o.x, o.y)] += ex;
    }
    // mortality (Gompertz-like)
    const r = o.damage / b.damageScale;
    const p = b.baseMortality + r * r * r * r;
    if (this.rngLife.chance(p)) this.kill(o, r > 0.5 ? DeathCause.Aging : DeathCause.Background);
  }

  /** 3×3 neighbourhood of a world index (row-major, centre = 4), torus-wrapped (a view into world.nb9). */
  nb9(i: number): Int32Array { return this.world.nb9.subarray(i * 9, i * 9 + 9); }

  /** Take up to `rate` nutrient from the richest of the cell and its 4 neighbours (ties: body-relative order, A3). */
  private uptake(i: number, rate: number, rot: number): number {
    const w = this.world, nb = w.nb9, base = i * 9;
    let best = i;
    for (let j = 0; j < 4; j++) {
      const k = (rot + j) & 3;
      const n = nb[base + NB_OF_DIR[k]];
      if (w.nutrient[n] > w.nutrient[best]) best = n;
    }
    const t = Math.min(rate, w.nutrient[best]);
    w.nutrient[best] -= t;
    return t;
  }

  /**
   * Osmotrophy: a root absorbs dead organic matter (detritus, then meat) from its cell and 4 neighbours,
   * with the energy it contains (docs/03 §3.2). The most primitive heterotrophy; no mouth needed.
   */
  private absorbOrganic(o: Organism, i: number): void {
    const w = this.world, b = this.cfg.balance;
    const nb = w.nb9, base = i * 9;
    let left = b.rootOrganic;
    for (let j = 0; j < 5 && left > 0; j++) {
      const n = j === 4 ? i : nb[base + NB_OF_DIR[(o.rot + j) & 3]];
      for (let mi = 0; mi < 2; mi++) {
        const meat = mi === 1;
        const pool = meat ? w.meat : w.detritus, epool = meat ? w.meatEnergy : w.detritusEnergy;
        const m = Math.min(left, pool[n]);
        if (m <= 0) continue;
        const e = Math.floor((epool[n] * m) / pool[n]);
        pool[n] -= m; epool[n] -= e; left -= m;
        const gain = Math.floor(e * b.eatEfficiency);
        this.ledger.dissipate(e - gain, 'transfer');
        o.energy += gain; o.matter += m;
        o.eat(meat ? Diet.Meat : Diet.Detritus, gain);
      }
    }
  }

  /** Remove the outermost non-nucleus cell. Returns false if only the nucleus is left. */
  /** build energy credit of transplanted bud cells (see tryPlace) */
  private budCredit = 0;
  private outermostBuild(o: Organism): number {
    let best = -1, bestD = -1;
    for (let i = 0; i < o.cells.length; i++) {
      const c = o.cells[i];
      if (c.type === CellType.Nucleus) continue;
      const d = Math.abs(c.dx) + Math.abs(c.dy);
      if (d > bestD) { bestD = d; best = i; }
    }
    return best < 0 ? 0 : CELL_SPECS[o.cells[best].type].build;
  }

  private starve(o: Organism): boolean {
    let best = -1, bestD = -1;
    for (let i = 0; i < o.cells.length; i++) {
      const c = o.cells[i];
      if (c.type === CellType.Nucleus) continue;
      const d = Math.abs(c.dx) + Math.abs(c.dy);
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best < 0) return false;
    this.removeCell(o, best, true);
    return true;
  }

  /** Remove a cell; its matter goes to the organism (autolysis) or to dead matter. Keeps body connected. */
  removeCell(o: Organism, idx: number, autolysis: boolean): void {
    const w = this.world;
    const c = o.cells[idx];
    const j = w.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy));
    w.occ[j] = 0;
    if (c.type === CellType.Photo) this.crownAdd(j, -1);
    const m = c.hp;
    if (autolysis) o.matter += m;
    else this.dropDead(j, m, 0, CELL_SPECS[c.type].animal);
    o.cells.splice(idx, 1);
    this.pruneDisconnected(o);
    o.recompute();
    if (o.energy > o.capacity) o.energy -= this.ledger.dissipate(o.energy - o.capacity, 'overflow');
  }

  /** Cells no longer connected to the nucleus become dead matter. */
  pruneDisconnected(o: Organism): void {
    const key = (x: number, y: number) => (x + 64) * 256 + (y + 64);
    const set = new Map<number, number>();
    o.cells.forEach((c, i) => set.set(key(c.dx, c.dy), i));
    const seen = new Uint8Array(o.cells.length);
    const nuc = o.cells.findIndex((c) => c.type === CellType.Nucleus);
    if (nuc < 0) return;
    const stack = [nuc]; seen[nuc] = 1;
    while (stack.length) {
      const c = o.cells[stack.pop()!];
      for (let k = 0; k < 4; k++) {
        const n = set.get(key(c.dx + DIR_DX[k], c.dy + DIR_DY[k]));
        if (n !== undefined && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
    }
    if (seen.every((s) => s === 1)) return;
    const w = this.world;
    const keep: Cell[] = [];
    o.cells.forEach((c, i) => {
      if (seen[i]) { keep.push(c); return; }
      const j = w.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy));
      w.occ[j] = 0;
      if (c.type === CellType.Photo) this.crownAdd(j, -1);
      this.dropDead(j, c.hp, 0, CELL_SPECS[c.type].animal);
    });
    o.cells = keep;
  }

  dropDead(j: number, matter: number, energy: number, animal: boolean): void {
    const w = this.world;
    if (animal) { w.meat[j] += matter; w.meatEnergy[j] += energy; }
    else { w.detritus[j] += matter; w.detritusEnergy[j] += energy; }
  }

  kill(o: Organism, cause: DeathCause): void {
    if (!o.alive) return;
    const w = this.world;
    o.alive = false;
    this.byId.delete(o.id);
    releaseParasites(this, o);
    this.deaths++;
    this.stats2.deaths++;
    const ext = this.species.leave(o, cause, this.tick);
    if (ext && ext.established) this.log('extinction', `Вымер вид ${ext.name}`);
    this.deathsByCause[cause]++;
    // distribute energy over cells by capacity
    const cap = o.capacity || 1;
    let left = o.energy;
    let nucIdx = 0;
    for (let i = 0; i < o.cells.length; i++) {
      const c = o.cells[i];
      const j = w.idx(o.wx(c.dx, c.dy), o.wy(c.dx, c.dy));
      w.occ[j] = 0;
      if (c.type === CellType.Photo) this.crownAdd(j, -1);
      const e = Math.floor((o.energy * CELL_SPECS[c.type].capacity) / cap);
      left -= e;
      this.dropDead(j, c.hp, e, CELL_SPECS[c.type].animal);
      if (c.type === CellType.Nucleus) nucIdx = j;
    }
    // remainder energy and free matter at nucleus
    this.dropDead(nucIdx, o.matter, left, false);
    o.energy = 0; o.matter = 0;
    o.cells = [];
    this.orgs[o.slot] = null;
    this.freeSlots.push(o.slot);
  }

  // ------------------------------------------------------------ development (docs/04 §4.3)

  /** One development step. `free`: the cell is a transplanted bud cell, its build energy was paid by the parent. */
  private grow(o: Organism, free = false): boolean {
    const b = this.cfg.balance;
    if (o.cells.length >= b.maxCells) return false;
    if (!free && o.energy < o.gGrowthReserve * o.capacity) return false;
    const w = this.world;
    if (!o.growPlan || o.age >= o.growPlanUntil) this.buildGrowPlan(o);
    const plan = o.growPlan!;
    for (let q = 0; q < plan.length; q += 4) {
      if (this.tryPlace(o, plan[q], plan[q + 1], plan[q + 2], plan[q + 3], w, free)) return true;
    }
    return false;
  }

  /**
   * Ordered list of placements the development program could make: (type, dx, dy, orient) × n.
   * Morphogens depend only on the body layout, so the list changes only when cells change
   * (Organism.recompute clears it) or the organism reaches a gene's ageMin. Placements that can never
   * succeed for this body (outside MORPH_MAX, nucleus, own cell) are left out; the world and resources are
   * checked at each attempt. Order and result are exactly those of trying every rule on every cell.
   */
  private buildGrowPlan(o: Organism): void {
    // deterministic cell order: by manhattan distance, then dy, then dx
    const cells = o.cells.slice().sort((a, c) =>
      (Math.abs(a.dx) + Math.abs(a.dy)) - (Math.abs(c.dx) + Math.abs(c.dy)) || a.dy - c.dy || a.dx - c.dx);
    const plan: number[] = [];
    let until = Infinity;
    const ok = (type: number, tx: number, ty: number) =>
      Math.abs(tx) <= MORPH_MAX && Math.abs(ty) <= MORPH_MAX && type !== CellType.Nucleus && !o.hasCellAt(tx, ty);
    for (const gene of o.genome.genes) {
      if (gene.kind !== GeneKind.Grow || !gene.enabled) continue;
      if (o.age < gene.ageMin) { if (gene.ageMin < until) until = gene.ageMin; continue; }
      for (const c of cells) {
        if (!matchGrow(gene, c)) continue;
        const tx = c.dx + DIR_DX[gene.dir], ty = c.dy + DIR_DY[gene.dir];
        if (ok(gene.type, tx, ty)) plan.push(gene.type, tx, ty, gene.orient);
        if (gene.mirror && tx !== 0) {
          const mo = gene.orient === 1 ? 3 : gene.orient === 3 ? 1 : gene.orient;
          if (this.adjacentToBody(o, -tx, ty) && ok(gene.type, -tx, ty)) plan.push(gene.type, -tx, ty, mo);
        }
      }
    }
    o.growPlan = Int32Array.from(plan);
    o.growPlanUntil = until;
  }

  private adjacentToBody(o: Organism, x: number, y: number): boolean {
    for (let k = 0; k < 4; k++) if (o.hasCellAt(x + DIR_DX[k], y + DIR_DY[k])) return true;
    return false;
  }

  /** returns true if a cell was built (growth step consumed) */
  private tryPlace(o: Organism, type: number, tx: number, ty: number, orient: number, w: World, free = false): boolean {
    if (Math.abs(tx) > MORPH_MAX || Math.abs(ty) > MORPH_MAX) return false;
    if (type === CellType.Nucleus) return false;
    if (o.hasCellAt(tx, ty)) return false;
    const j = w.idx(o.wx(tx, ty), o.wy(tx, ty));
    if (w.occ[j] !== 0) return false;
    const s = CELL_SPECS[type];
    // a bud rebuilds transplanted cells for free, but only up to the build energy of the cells actually cut off
    const credit = free && this.budCredit >= s.build;
    if (o.matter < s.matter || (!credit && o.energy < s.build)) return false;
    if (credit) this.budCredit -= s.build;
    this.addCell(o, { type, dx: tx, dy: ty, dir: orient, hp: 0, defect: o.defectRate > 0 && this.rngLife.chance(o.defectRate) }, credit);
    return true;
  }

  // ------------------------------------------------------------ reproduction (docs/05 §5.1)

  private tryReproduce(o: Organism): void {
    const b = this.cfg.balance, g = o.genome.reg;
    if (o.reproOut < -0.5) return;
    if (o.reproOut <= 0.5 && o.energy < o.gDivThreshold * o.capacity) return;
    const nuc = CELL_SPECS[CellType.Nucleus];
    if (o.matter < nuc.matter) return;
    const copy = Math.ceil(o.genome.genes.length * b.copyCostPerGene * (1 + b.fidelityCost / g[LOCUS.mutationRate]));
    const avail = o.energy - copy - nuc.build;
    const childE = Math.min(nuc.capacity, Math.floor(g[LOCUS.offspringEnergy] * avail));
    if (childE < b.minZygoteEnergy || avail - childE < 0) return;
    const spot = this.findBirthSpot(o);
    if (spot < 0) return;
    const w = this.world;
    // pay
    o.energy -= this.ledger.dissipate(copy, 'copy');
    o.energy -= this.ledger.dissipate(nuc.build, 'build');
    o.energy -= childE;
    const extra = Math.floor(g[LOCUS.offspringMatter] * (o.matter - nuc.matter));
    let childM = nuc.matter + extra;
    o.matter -= childM;
    // budding (docs/04 §4.3): the outermost budSize−1 cells are cut off and go to the bud as matter;
    // the bud rebuilds them with its own program without paying build energy (the cells were already built)
    let budCells = 0;
    const want = Math.round(g[LOCUS.budSize]) - 1;
    this.budCredit = 0;
    while (budCells < want && o.cells.length > 2) {
      const before = o.matter;
      this.budCredit += this.outermostBuild(o);
      if (!this.starve(o)) break;
      childM += o.matter - before; o.matter = before;
      budCells++;
    }
    // genome
    let base = o.genome, mateId = 0, defectRate = 0;
    if (o.packet && this.rngLife.chance(g[LOCUS.recombRate])) {
      defectRate = incompatibility(distance(o.genome, o.packet));
      base = recombine(o.genome, o.packet, this.rngMut);
      mateId = o.packetFrom;
      if (o.packetSpecies && o.packetSpecies !== o.speciesId && this.species.cross(o.speciesId, o.packetSpecies)) {
        const s1 = this.species.map.get(o.speciesId), s2 = this.species.map.get(o.packetSpecies);
        if (s1?.established && s2?.established) this.log('hybrid', `Первое межвидовое скрещивание: ${s1.name} × ${s2.name}`, o.id);
      }
      o.packet = null;
      this.recombinantBirths++;
    }
    const genome = this.mutateGenome(base);
    const x = spot % w.W, y = (spot / w.W) | 0;
    const child = new Organism(this.nextId++, o.id, mateId, genome, x, y, this.rngLife.int(4), this.tick);
    child.defectRate = defectRate;
    child.matter = childM;
    child.energy = childE;
    child.generation = o.generation + 1;
    child.speciesId = o.speciesId;
    this.addCell(child, { type: CellType.Nucleus, dx: 0, dy: 0, dir: 0, hp: 0 }, true);
    this.insert(child);
    for (let k = 0; k < budCells; k++) if (!this.grow(child, true)) break;
    this.budCredit = 0;
    if (this.cfg.colonies && g[LOCUS.stayAttached] > 0 && this.rngLife.chance(g[LOCUS.stayAttached]) && touching(this, child, o)) link(o, child);
    const ns = this.species.assign(child, o.speciesId, this.tick);
    if (ns) ns.traits = ns.traits.filter((t) => !(this.species.map.get(ns.parentId)?.traits ?? []).includes(t));
    o.children++;
    this.births++;
    this.stats2.births++;
    if (mateId) this.stats2.recomb++;
  }

  private findBirthSpot(o: Organism): number {
    const w = this.world, R = this.cfg.balance.birthRadius;
    for (let r = 1; r <= R; r++) {
      const cand: number[] = [];
      for (const c of o.cells) {
        const cx = o.wx(c.dx, c.dy), cy = o.wy(c.dx, c.dy);
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== r) continue;
          const j = w.idx(cx + dx, cy + dy);
          if (w.occ[j] === 0) cand.push(j);
        }
      }
      if (cand.length) return cand[this.rngLife.int(cand.length)];
    }
    return -1;
  }

  // ------------------------------------------------------------ accounting

  /** E = Σ organism energy + dead-matter energy */
  totalEnergy(): number {
    let s = this.world.sumDeadEnergy();
    for (const o of this.alive) s += o.energy;
    return s;
  }

  /** Σ all matter; must equal totalMatter */
  matterNow(): number {
    let s = this.world.sumMatter();
    for (const o of this.alive) s += o.matter + o.bodyMatter;
    return s;
  }

  stats(): TickStats {
    let cells = 0, body = 0, free = 0, maxCells = 0, het = 0, movers = 0;
    const types = new Array(CELL_SPECS.length).fill(0);
    for (const o of this.alive) {
      cells += o.cells.length; body += o.bodyMatter; free += o.matter;
      if (o.cells.length > maxCells) maxCells = o.cells.length;
      let mv = false;
      for (const c of o.cells) { types[c.type]++; if (c.type === CellType.Flagellum) mv = true; }
      if (mv) movers++;
      const d = o.diet;
      if (d[1] + d[2] + d[3] + d[4] > d[0]) het++;
    }
    return {
      tick: this.tick, population: this.alive.length, cells, births: this.births, deaths: this.deaths,
      deathsByCause: this.deathsByCause.slice(), lightIn: this.ledger.tickLight, dissipated: this.ledger.tickDissipated,
      bodyMatter: body, freeMatter: free, maxCells, cellTypeCounts: types, heterotrophs: het, movers,
    };
  }

  /** Deterministic hash of full state (A7). */
  hash(): number {
    const h = new Hasher();
    const w = this.world;
    h.int(this.tick).array(w.occ).array(w.parasites).array(w.parasiteKey).array(w.nutrient).array(w.detritus).array(w.meat).array(w.detritusEnergy).array(w.meatEnergy);
    for (const o of this.alive) {
      h.int(o.id).int(o.x).int(o.y).int(o.rot).int(o.energy).int(o.matter).num(o.damage).int(o.cells.length);
      for (const c of o.cells) h.int(c.type).int(c.dx).int(c.dy).int(c.dir);
      hashGenome(o.genome, h);
    }
    return h.digest();
  }

  findOrganismAt(x: number, y: number): Organism | null {
    const v = this.world.occ[this.world.idx(x, y)];
    if (v <= 0) return null;
    return this.orgs[v - 1] ?? null;
  }
}

export function matchGrow(g: GrowGene, c: Cell): boolean {
  if (g.src !== -1 && g.src !== c.type) return false;
  const d = Math.abs(c.dx) + Math.abs(c.dy);
  if (d < g.dMin || d > g.dMax) return false;
  const a = -c.dy;
  if (a < g.aMin || a > g.aMax) return false;
  const l = Math.abs(c.dx);
  if (l < g.lMin || l > g.lMax) return false;
  return true;
}


