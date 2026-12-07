/**
 * All balance constants in one place (NF-7). Units: energy eu (int), matter mu (int).
 * See docs/07-energy-matter.md.
 */
export interface Balance {
  /** energy per tick a photo cell gets at full light with no competition */
  photoMax: number;
  /** fraction of a photo cell's light share taken from its own cell (rest from 8 neighbours) */
  crownCenter: number;
  /** matter uptake per tick: photo cell (own cell) */
  photoUptake: number;
  /** matter uptake per tick: root cell (own + 4 neighbours) */
  rootUptake: number;
  /** genome copy cost per gene (eu) */
  copyCostPerGene: number;
  /** extra fidelity cost factor: copy × (1 + fidelityCost / mutationRate) */
  fidelityCost: number;
  /** minimal energy a zygote must receive (eu) */
  minZygoteEnergy: number;
  /** damage per eu of upkeep */
  agingRate: number;
  /** damage at which mortality per tick ~ 1 */
  damageScale: number;
  /** background mortality per tick */
  baseMortality: number;
  /** damage removed per eu spent on repair */
  repairEfficiency: number;
  /** fraction of upkeep that repairInvestment=1 spends on repair */
  repairBudget: number;
  /** decay of dead matter to soil, per decay step, numerator over 2^16 */
  decayMatter: number;
  /** dissipation of dead-matter energy per decay step, numerator over 2^16 */
  decayEnergyMeat: number;
  decayEnergyDetritus: number;
  /** decay step interval (ticks) */
  decayInterval: number;
  /** nutrient diffusion interval (ticks) and coefficient numerator over 2^16 */
  nutrientDiffInterval: number;
  nutrientDiff: number;
  /** growth step interval (ticks) */
  growthInterval: number;
  /** max cells per organism (engineering limit, D12) */
  maxCells: number;
  /** autolysis returns this fraction of build energy */
  autolysisReturn: number;
  /** search radius for offspring placement */
  birthRadius: number;
}

export const DEFAULT_BALANCE: Balance = {
  photoMax: 100,
  crownCenter: 0.5,
  photoUptake: 1,
  rootUptake: 4,
  copyCostPerGene: 2,
  fidelityCost: 0.2,
  minZygoteEnergy: 150,
  agingRate: 1,
  damageScale: 60000,
  baseMortality: 0.00005,
  repairEfficiency: 4,
  repairBudget: 0.2,
  decayMatter: 160, // ~0.25% per step
  decayEnergyMeat: 330,
  decayEnergyDetritus: 660,
  decayInterval: 8,
  nutrientDiffInterval: 16,
  nutrientDiff: 6000, // ~9% of gradient per step
  growthInterval: 4,
  maxCells: 64,
  autolysisReturn: 0.5,
  birthRadius: 3,
};
