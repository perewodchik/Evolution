/** Movement (docs/03 §3.4) and feeding/attack (§3.5) with symmetric conflict resolution (D9). */
import { CellType, DIR_DX, DIR_DY, rotX, rotY } from './cells';
import { LOCUS } from './genome';
import { DeathCause, Diet, Organism } from './organism';
import type { Sim } from './sim';

/** body sector bit for a world direction relative to body rotation: F=1,R=2,B=4,L=8 */
const sectorBit = (worldDir: number, rot: number) => 1 << ((worldDir - rot + 4) & 3);

function flagellumActive(o: Organism): boolean {
  const g = o.genome.reg;
  const period = g[LOCUS.rhythmPeriod];
  return Math.sin(2 * Math.PI * (o.age / period + g[LOCUS.rhythmPhase])) > 0;
}

interface Proposal { members: Organism[]; targets: number[][]; nx: number[]; ny: number[]; nrot: number[]; selfs: Set<number> }

/** Thrust from flagella (body frame → world), paying the movement energy. Returns [fx, fy, torque]. */
function thrust(sim: Sim, o: Organism): [number, number, number] {
  const b = sim.cfg.balance;
  let fx = 0, fy = 0, tq = 0, cost = 0;
  const steer = !Number.isNaN(o.ctlMove);
  const rhythm = !steer && flagellumActive(o);
  if (steer || rhythm) {
    for (const c of o.cells) {
      if (c.type !== CellType.Flagellum || c.defect) continue;
      const bfx = DIR_DX[c.dir], bfy = DIR_DY[c.dir];
      const torque = c.dx * bfy - c.dy * bfx;
      let a = 1;
      if (steer) {
        a = o.ctlMove * -bfy + o.ctlTurn * Math.sign(torque);
        a = a < 0 ? 0 : a > 1 ? 1 : a;
        if (a === 0) continue;
      }
      const k = (c.dir + o.rot) & 3;
      fx += DIR_DX[k] * a; fy += DIR_DY[k] * a;
      tq += torque * a;
      cost += a * a;
    }
  }
  if (cost > 0) {
    const e = Math.min(o.energy, Math.ceil(b.kMove * o.bodyMatter * cost));
    o.energy -= sim.ledger.dissipate(e, 'move');
  }
  return [fx, fy, tq];
}

/** Advance velocity/accumulators of a body (organism or colony leader); returns the discrete step. */
function integrate(o: Organism, fx: number, fy: number, tq: number, mass: number, canTurn: boolean, b: Sim['cfg']['balance']): [number, number, number] | null {
  o.vx = clamp1(o.vx * b.friction + (fx * b.thrustForce) / mass);
  o.vy = clamp1(o.vy * b.friction + (fy * b.thrustForce) / mass);
  o.vr = canTurn ? clamp1(o.vr * b.friction + (tq * b.thrustForce) / (mass * 2)) : 0;
  if (Math.abs(o.vx) < 1e-3 && Math.abs(o.vy) < 1e-3 && Math.abs(o.vr) < 1e-3) { o.vx = o.vy = o.vr = 0; }
  o.px += o.vx; o.py += o.vy; o.pr += o.vr;
  if (!canTurn) o.pr = 0;
  if (Math.abs(o.pr) >= 1) { const s = Math.sign(o.pr); o.pr -= s; return [0, 0, s]; }
  if (Math.abs(o.px) >= 1 || Math.abs(o.py) >= 1) {
    if (Math.abs(o.px) >= Math.abs(o.py)) { const s = Math.sign(o.px); o.px -= s; return [s, 0, 0]; }
    const s = Math.sign(o.py); o.py -= s; return [0, s, 0];
  }
  return null;
}

/**
 * Movement of single organisms and of colonies (rigid bodies, translation only).
 * `groups` maps member id → sorted member list (from colony.colonies).
 */
export function moveAll(sim: Sim, order: Organism[], groups: Map<number, Organism[]> = new Map()): void {
  const w = sim.world, b = sim.cfg.balance;
  for (const o of order) {
    if (!o.alive) continue;
    if (o.flagella === 0) { o.fx = o.fy = o.tq = 0; continue; }
    const f = thrust(sim, o); o.fx = f[0]; o.fy = f[1]; o.tq = f[2];
  }
  const proposals: Proposal[] = [];
  const done = new Set<Organism[]>();
  for (const o of order) {
    if (!o.alive) continue;
    const grp = groups.size ? groups.get(o.id) : undefined;
    // a lone body with no working flagella and no velocity cannot move (exact shortcut)
    if (!grp && o.flagella === 0 && o.vx === 0 && o.vy === 0 && o.vr === 0) continue;
    if (grp && done.has(grp)) continue;
    const members = grp ?? [o];
    if (grp) done.add(grp);
    const lead = members[0];
    let fx = 0, fy = 0, tq = 0, mass = 0;
    for (const m of members) { fx += m.fx; fy += m.fy; tq += m.tq; mass += m.bodyMatter; }
    const stepD = integrate(lead, fx, fy, tq, Math.max(1, mass), members.length === 1, b);
    for (const m of members) if (m !== lead) { m.vx = lead.vx; m.vy = lead.vy; m.vr = 0; m.px = lead.px; m.py = lead.py; m.pr = 0; }
    if (!stepD) continue;
    const [sx, sy, sr] = stepD;
    const worldDir = sx > 0 ? 1 : sx < 0 ? 3 : sy > 0 ? 2 : sy < 0 ? 0 : -1;
    const selfs = new Set(members.map((m) => m.slot + 1));
    const p: Proposal = { members, targets: [], nx: [], ny: [], nrot: [], selfs };
    let blocked = false;
    for (const m of members) {
      const nx = m.x + sx, ny = m.y + sy, nrot = (m.rot + sr + 4) & 3;
      const targets: number[] = [];
      for (const c of m.cells) {
        const t = w.idx(nx + rotX(c.dx, c.dy, nrot), ny + rotY(c.dx, c.dy, nrot));
        const v = w.occ[t];
        if (v !== 0 && !selfs.has(v)) {
          blocked = true;
          if (v > 0) {
            const other = sim.orgs[v - 1];
            if (other && worldDir >= 0) { m.touch |= sectorBit(worldDir, m.rot); other.touch |= sectorBit((worldDir + 2) & 3, other.rot); }
          }
        }
        targets.push(t);
      }
      p.targets.push(targets); p.nx.push(nx); p.ny.push(ny); p.nrot.push(nrot);
    }
    if (blocked) { for (const m of members) stop(m); continue; }
    proposals.push(p);
  }
  if (!proposals.length) return;
  // count claims on cells not currently owned by the claimant body
  const claims = new Map<number, number>();
  for (const p of proposals) for (const ts of p.targets) for (const t of ts) if (!p.selfs.has(w.occ[t])) claims.set(t, (claims.get(t) ?? 0) + 1);
  const accepted: Proposal[] = [];
  for (const p of proposals) {
    let ok = true;
    for (const ts of p.targets) { for (const t of ts) if (!p.selfs.has(w.occ[t]) && claims.get(t)! > 1) { ok = false; break; } if (!ok) break; }
    if (ok) accepted.push(p); else for (const m of p.members) stop(m);
  }
  for (const p of accepted) for (const m of p.members) for (const c of m.cells) {
    if (w.occ[c.wi!] === m.slot + 1) w.occ[c.wi!] = 0;
    if (c.type === CellType.Photo) sim.crownAdd(c.wi!, -1);
  }
  for (const p of accepted) {
    p.members.forEach((o, i) => {
      o.x = ((p.nx[i] % w.W) + w.W) % w.W; o.y = ((p.ny[i] % w.H) + w.H) % w.H; o.rot = p.nrot[i];
      o.cells.forEach((c, j) => { c.wi = p.targets[i][j]; w.occ[c.wi] = o.slot + 1; if (c.type === CellType.Photo) sim.crownAdd(c.wi, 1); });
    });
  }
}

function stop(o: Organism) { o.vx = o.vy = o.vr = 0; o.px = o.py = o.pr = 0; }
function clamp1(v: number) { return v > 1 ? 1 : v < -1 ? -1 : v; }

// ------------------------------------------------------------------ feeding & attack

interface Claim { o: Organism; spike: boolean; boost: number }

const PLANT_TYPES = new Set<number>([CellType.Photo, CellType.Root, CellType.Store, CellType.Nucleus]);

function shield(victim: Organism, ci: number, b: Sim['cfg']['balance']): number {
  const c = victim.cells[ci];
  if (c.type === CellType.Armor) return b.armorSelf;
  for (const n of victim.cells) {
    if (n.type === CellType.Armor && Math.abs(n.dx - c.dx) + Math.abs(n.dy - c.dy) === 1) return b.armorShield;
  }
  return 1;
}

export function feedAll(sim: Sim, order: Organism[]): void {
  const w = sim.world, b = sim.cfg.balance;
  // 1. collect claims per target cell (mouths and spikes)
  const claims = new Map<number, Claim[]>();
  for (const o of order) {
    if (!o.alive || o.biters === 0) continue;
    const gated = o.gMouthGated >= 0.5;
    const mouthOn = gated ? !!o.brain && o.brain.connected[2] === 1 && o.eatOut > 0 : true;
    const attack = o.attackOut > 0;
    for (const c of o.cells) {
      if (c.defect) continue;
      const isMouth = c.type === CellType.Mouth && mouthOn;
      const isSpike = c.type === CellType.Spike;
      if (!isMouth && !isSpike) continue;
      const k = (c.dir + o.rot) & 3;
      const t = w.idx(o.wx(c.dx, c.dy) + DIR_DX[k], o.wy(c.dx, c.dy) + DIR_DY[k]);
      const v = w.occ[t];
      if (v === o.slot + 1 || v === -1) continue;
      if (isSpike && v <= 0) continue;
      if (isMouth && v === 0 && w.meat[t] === 0 && w.detritus[t] === 0) continue;
      let list = claims.get(t);
      if (!list) { list = []; claims.set(t, list); }
      if (isSpike && attack) {
        // boosted spike costs its upkeep again
        const extra = Math.min(o.energy, 20);
        o.energy -= sim.ledger.dissipate(extra, 'other');
      }
      list.push({ o, spike: isSpike, boost: isSpike && attack ? 1.5 : 1 });
    }
  }
  // 2. resolve each target symmetrically: resources split equally among claimants
  const keys = Array.from(claims.keys()).sort((a, c) => a - c);
  for (const t of keys) {
    const list = claims.get(t)!;
    const v = w.occ[t];
    if (v > 0) {
      const victim = sim.orgs[v - 1];
      if (!victim || !victim.alive) continue;
      const ci = victim.cells.findIndex((c) => c.wi === t);
      if (ci < 0) continue;
      const cell = victim.cells[ci];
      const mult = shield(victim, ci, b);
      // total requested damage, split so that the sum ≤ cell.hp
      let req = 0;
      for (const cl of list) req += Math.round((cl.spike ? b.spikeDamage * cl.boost : b.biteSize) * mult);
      const total = Math.min(cell.hp, req);
      if (total <= 0) continue;
      const share = Math.floor(total / list.length);
      const eFrac = victim.bodyMatter > 0 ? victim.energy / victim.bodyMatter : 0;
      const isPlant = PLANT_TYPES.has(cell.type) && victim.d0 >= victim.d2 + victim.d3;
      let taken = 0;
      for (const cl of list) {
        if (share <= 0) break;
        const m = share;
        taken += m;
        const e = Math.min(victim.energy, Math.floor(m * eFrac));
        victim.energy -= e;
        if (cl.spike) {
          // spike: matter and energy fall out as meat
          w.meat[t] += m; w.meatEnergy[t] += e;
        } else {
          const gain = Math.floor(e * b.eatEfficiency);
          sim.ledger.dissipate(e - gain, 'transfer');
          cl.o.energy += gain;
          cl.o.matter += m;
          cl.o.eat(isPlant ? Diet.LivePlant : Diet.LiveAnimal, gain);
          if (cl.o.energy > cl.o.capacity) cl.o.energy -= sim.ledger.dissipate(cl.o.energy - cl.o.capacity, 'overflow');
        }
      }
      // remainder (rounding) stays in the cell
      cell.hp -= taken;
      victim.hurt += taken;
      if (cell.hp <= 0) {
        if (cell.type === CellType.Nucleus) {
          cell.hp = 0;
          sim.kill(victim, DeathCause.Eaten);
        } else {
          sim.removeCell(victim, ci, false);
          if (!victim.cells.length) sim.kill(victim, DeathCause.Eaten);
        }
      } else victim.recompute();
    } else {
      // dead matter: only mouths
      const mouths = list.filter((cl) => !cl.spike);
      if (!mouths.length) continue;
      const fromMeat = w.meat[t] > 0;
      const pool = fromMeat ? w.meat : w.detritus;
      const epool = fromMeat ? w.meatEnergy : w.detritusEnergy;
      const avail = pool[t];
      const each = Math.min(b.biteSize, Math.floor(avail / mouths.length));
      if (each <= 0) {
        // too little to split: nobody gets it (symmetric); it will decay
        continue;
      }
      for (const cl of mouths) {
        const m = each;
        const e = Math.floor((epool[t] * m) / Math.max(1, pool[t]));
        pool[t] -= m; epool[t] -= e;
        const gain = Math.floor(e * b.eatEfficiency);
        sim.ledger.dissipate(e - gain, 'transfer');
        cl.o.energy += gain; cl.o.matter += m;
        cl.o.eat(fromMeat ? Diet.Meat : Diet.Detritus, gain + 1);
        if (cl.o.energy > cl.o.capacity) cl.o.energy -= sim.ledger.dissipate(cl.o.energy - cl.o.capacity, 'overflow');
      }
    }
  }
}

