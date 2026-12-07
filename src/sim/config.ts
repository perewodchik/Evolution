import { CellType } from './cells';
import { Balance, DEFAULT_BALANCE } from './balance';

export interface WorldConfig {
  seed: number;
  width: number;
  height: number;
  /** light range as fraction of max (0..1) */
  lightMin: number;
  lightMax: number;
  /** spatial scale of light noise (cells) */
  lightScale: number;
  /** season period (ticks) and amplitude (0..1) */
  seasonLength: number;
  seasonAmp: number;
  /** light map drift: cells per season, recomputed every lightUpdateInterval ticks */
  lightDrift: number;
  lightUpdateInterval: number;
  /** average initial soil nutrient per cell (mu) — defines M_total */
  nutrientPerCell: number;
  /** uniform light and soil (tests) */
  flat: boolean;
  /** fraction of cells that are walls */
  wallFraction: number;
  /** fractions of dark (light ×0.1) and shallow (light ×1.2, poor soil) terrain */
  darkFraction: number;
  shallowFraction: number;
  /** initial organisms */
  initialOrganisms: number;
  initialEnergy: number;
  /** reseed when everything died */
  reseed: boolean;
  /** cell types mutations may produce (unimplemented ones are excluded until their stage) */
  enabledCellTypes: CellType[];
  /** attachment into colonies is physically possible (docs/03 §3.7) */
  colonies: boolean;
  /** brains may evolve (stage 3+) */
  neural: boolean;
  /** parasites with key/lock matching */
  parasites: boolean;
  /** gene exchange mechanism available */
  exchange: boolean;
  balance: Balance;
}

export function defaultConfig(overrides: Partial<WorldConfig> = {}): WorldConfig {
  return {
    seed: 1,
    width: 256,
    height: 256,
    lightMin: 0.15,
    lightMax: 1.0,
    lightScale: 48,
    seasonLength: 20000,
    seasonAmp: 0.25,
    lightDrift: 8,
    lightUpdateInterval: 64,
    nutrientPerCell: 16,
    flat: false,
    wallFraction: 0.03,
    darkFraction: 0.12,
    shallowFraction: 0.08,
    initialOrganisms: 200,
    initialEnergy: 600,
    reseed: true,
    colonies: true,
    enabledCellTypes: [CellType.Photo, CellType.Root, CellType.Store, CellType.Mouth, CellType.Flagellum, CellType.Spike, CellType.Armor, CellType.Eye, CellType.Nose, CellType.Signal, CellType.Adhesion],
    neural: true,
    parasites: true,
    exchange: true,
    balance: { ...DEFAULT_BALANCE },
    ...overrides,
  };
}
