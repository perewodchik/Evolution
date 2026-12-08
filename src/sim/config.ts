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
  /** a random catastrophe every N ticks (0 = only by hand), docs/02 §2.8 */
  catastropheInterval: number;
  /** island ridges: half-width of the wall band around a noise contour (0 = none; ~0.03 gives islands) */
  islands: number;
  /** multiplier of parasite spill-over and infection rates (1 = default) */
  parasiteRate: number;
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
    catastropheInterval: 0,
    islands: 0,
    parasiteRate: 1,
    enabledCellTypes: [CellType.Photo, CellType.Root, CellType.Store, CellType.Mouth, CellType.Flagellum, CellType.Spike, CellType.Armor, CellType.Eye, CellType.Nose, CellType.Signal, CellType.Adhesion],
    neural: true,
    parasites: true,
    exchange: true,
    balance: { ...DEFAULT_BALANCE },
    ...overrides,
  };
}

/** World presets (docs/12, CT-9): named starting conditions; size and seed are chosen separately. */
export const PRESETS: Record<string, { name: string; description: string; patch: Partial<WorldConfig> }> = {
  standard: { name: 'Стандартный', description: 'Мозаика света и почвы, немного стен, тёмные зоны и мелководье, умеренные сезоны', patch: {} },
  soup: { name: 'Первичный бульон', description: 'Много света и почвы, слабые паразиты — быстрые первые результаты', patch: { lightMin: 0.4, nutrientPerCell: 24, parasiteRate: 0.3 } },
  archipelago: { name: 'Архипелаг', description: 'Замкнутые бассейны с редкими узкими проходами: изоляция и видообразование', patch: { islands: 0.03 } },
  seasons: { name: 'Сезоны', description: 'Сильные сезоны и быстрый дрейф света: изменчивая среда', patch: { seasonAmp: 0.6, lightDrift: 20 } },
  harsh: { name: 'Жёсткий мир', description: 'Мало света, бедная почва, больше тёмных зон', patch: { lightMax: 0.6, nutrientPerCell: 10, darkFraction: 0.25 } },
  redqueen: { name: 'Красная королева', description: 'Сильные паразиты (×3): проверка, возникает ли пол как защита', patch: { parasiteRate: 3 } },
  flat: { name: 'Ровный мир', description: 'Однородный свет и почва без биомов и стен — контрольный вариант', patch: { flat: true, wallFraction: 0, seasonAmp: 0, lightDrift: 0 } },
  turbulent: { name: 'Катастрофы', description: 'Стандартный мир со случайной катастрофой каждые 25 тыс. тиков', patch: { catastropheInterval: 25000 } },
};
