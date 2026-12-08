/**
 * Batch experiments (docs/12 §12.4): several seeds × two variants, in parallel processes, no rendering.
 *   npm run experiment -- --name sex --seeds 4 --ticks 100000 --size 96
 * Writes experiments/<name>-<date>.md with a comparison table.
 */
import { spawn } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { cpus } from 'os';
import { defaultConfig, WorldConfig } from '../src/sim/config';
import { Sim } from '../src/sim/sim';

type Variant = { label: string; patch: (c: WorldConfig) => void };
export const EXPERIMENTS: Record<string, { question: string; variants: [Variant, Variant] }> = {
  sex: { question: 'Даёт ли механизм обмена генами преимущество в этом мире?', variants: [
    { label: 'обмен генами вкл', patch: () => {} }, { label: 'обмен генами выкл', patch: (c) => { c.exchange = false; } }] },
  parasites: { question: 'Возникает ли пол без паразитов (Красной королевы)?', variants: [
    { label: 'паразиты вкл', patch: () => {} }, { label: 'паразиты выкл', patch: (c) => { c.parasites = false; } }] },
  islands: { question: 'Ускоряет ли изоляция видообразование?', variants: [
    { label: 'континент', patch: (c) => { c.wallFraction = 0; } }, { label: 'архипелаг', patch: (c) => { c.wallFraction = 0; c.islands = 0.03; } }] },
  colonies: { question: 'Что выгоднее: колония (прикрепление и обмен энергией) или одиночная жизнь?', variants: [
    { label: 'колонии возможны', patch: () => {} }, { label: 'без колоний', patch: (c) => { c.colonies = false; } }] },
  seasons: { question: 'Влияет ли изменчивость среды на пластичность и частоту мутаций?', variants: [
    { label: 'без сезонов', patch: (c) => { c.seasonAmp = 0; c.lightDrift = 0; } }, { label: 'сильные сезоны', patch: (c) => { c.seasonAmp = 0.6; c.lightDrift = 20; } }] },
};

function runOne(name: string, vi: number, seed: number, ticks: number, size: number) {
  const cfg = defaultConfig({ seed, width: size, height: size });
  EXPERIMENTS[name].variants[vi].patch(cfg);
  const sim = new Sim(cfg);
  let firstHet = -1;
  for (let t = 0; t < ticks; t++) {
    sim.step();
    if (firstHet < 0 && t % 500 === 0 && [...sim.seenRoles].some((r) => r >= 1 && r <= 5)) firstHet = t;
  }
  const S = sim.stats2.series;
  const tail = (k: keyof typeof S) => { const a = S[k]; const from = Math.floor(a.length * 0.8); const sl = a.slice(from); return sl.reduce((x, y) => x + y, 0) / Math.max(1, sl.length); };
  const max = (k: keyof typeof S) => Math.max(0, ...S[k]);
  const r = {
    population: tail('population'), species: tail('species'), speciesTotal: sim.species.map.size, shannon: tail('shannon'),
    maxCells: max('maxCells'), meanCells: tail('meanCells'), meanSynapses: tail('meanSynapses'), brains: tail('brains'),
    heterotrophs: tail('role1') + tail('role2') + tail('role3') + tail('role4') + tail('role5'), firstHeterotroph: firstHet,
    mutationRate: tail('mutationRate'), recombRate: tail('recombRate'), recombFraction: tail('recombFraction'), learnRate: tail('learnRate'),
    infected: tail('infected'), colonial: tail('colonial'), novelty: tail('novelty'), persistentGenes: tail('persistentGenes'), reseeds: sim.reseeds,
  };
  process.stdout.write(JSON.stringify(r) + '\n');
}

async function main() {
  const args = process.argv.slice(2);
  const get = (k: string, d: string) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
  if (args[0] === '--run') { runOne(args[1], Number(args[2]), Number(args[3]), Number(args[4]), Number(args[5])); return; }
  const name = get('name', 'sex'), seeds = Number(get('seeds', '3')), ticks = Number(get('ticks', '50000')), size = Number(get('size', '96'));
  const exp = EXPERIMENTS[name];
  if (!exp) throw new Error(`unknown experiment ${name}; known: ${Object.keys(EXPERIMENTS).join(', ')}`);
  const jobs: [number, number][] = [];
  for (let s = 1; s <= seeds; s++) for (let v = 0; v < 2; v++) jobs.push([v, s]);
  const results: Record<number, Record<string, number>[]> = { 0: [], 1: [] };
  const par = Math.max(1, cpus().length - 1);
  let next = 0;
  await new Promise<void>((done) => {
    let running = 0;
    const launch = () => {
      if (next >= jobs.length && running === 0) return done();
      while (running < par && next < jobs.length) {
        const [v, s] = jobs[next++];
        running++;
        const p = spawn(process.execPath, ['--import', 'tsx', 'scripts/experiment.ts', '--run', name, String(v), String(s), String(ticks), String(size)], { stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.on('close', () => { running--; try { results[v].push(JSON.parse(out.trim())); } catch { /* failed run */ } console.log(`done: ${exp.variants[v].label}, seed ${s}`); launch(); });
      }
    };
    launch();
  });
  const keys = Object.keys(results[0][0] ?? {});
  const mean = (v: number, k: string) => results[v].reduce((a, r) => a + r[k], 0) / Math.max(1, results[v].length);
  const sd = (v: number, k: string) => { const m = mean(v, k); return Math.sqrt(results[v].reduce((a, r) => a + (r[k] - m) ** 2, 0) / Math.max(1, results[v].length - 1)); };
  const f = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(2) : x.toFixed(4));
  const md = `# Эксперимент «${name}»\n\n${exp.question}\n\n${seeds} seed × ${ticks} тиков, мир ${size}², значения — среднее по последним 20% прогона (± ст. откл.).\n\n` +
    `| метрика | ${exp.variants[0].label} | ${exp.variants[1].label} |\n|---|---|---|\n` +
    keys.map((k) => `| ${k} | ${f(mean(0, k))} ± ${f(sd(0, k))} | ${f(mean(1, k))} ± ${f(sd(1, k))} |`).join('\n') + '\n';
  mkdirSync('experiments', { recursive: true });
  const file = `experiments/${name}-${ticks}.md`;
  writeFileSync(file, md);
  console.log(md);
  console.log('written', file);
}
main();
