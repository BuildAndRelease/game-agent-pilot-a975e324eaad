// Pure data tables for the fixed-route tower defense game.
// No Phaser / DOM dependency: safe to import from unit tests.

export const STAGE = { width: 1600, height: 900 } as const;

export const ROAD_HALF_WIDTH = 42;
export const START_GOLD = 220;
export const START_LIVES = 20;
export const TOTAL_WAVES = 12;
export const INTER_WAVE_MS = 6_000;
export const SELL_REFUND_RATE = 0.7;
export const MAX_TOWER_LEVEL = 3;

/** S-shaped fixed route: entrance top-left, exit bottom-right. */
export const PATH_POINTS: ReadonlyArray<readonly [number, number]> = [
  [0, 170],
  [1320, 170],
  [1320, 350],
  [280, 350],
  [280, 560],
  [1420, 560],
  [1420, 745],
  [1600, 745],
];

export interface PathMetrics {
  points: ReadonlyArray<readonly [number, number]>;
  lengths: number[];
  cumulative: number[];
  total: number;
}

function buildPathMetrics(
  points: ReadonlyArray<readonly [number, number]>,
): PathMetrics {
  const lengths: number[] = [];
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const len = Math.hypot(x1 - x0, y1 - y0);
    lengths.push(len);
    cumulative.push(cumulative[i - 1] + len);
  }
  return { points, lengths, cumulative, total: cumulative[cumulative.length - 1] };
}

export const PATH = buildPathMetrics(PATH_POINTS);

export interface TowerSpot {
  index: number;
  x: number;
  y: number;
  /** Spots highlighted in the opening guidance. */
  recommended: boolean;
}

/** Ten fixed building pads, all clear of the road. */
export const TOWER_SPOTS: ReadonlyArray<TowerSpot> = [
  { index: 0, x: 260, y: 262, recommended: true },
  { index: 1, x: 600, y: 262, recommended: false },
  { index: 2, x: 950, y: 262, recommended: false },
  { index: 3, x: 1170, y: 262, recommended: false },
  { index: 4, x: 110, y: 458, recommended: false },
  { index: 5, x: 540, y: 458, recommended: true },
  { index: 6, x: 850, y: 458, recommended: false },
  { index: 7, x: 1160, y: 458, recommended: false },
  { index: 8, x: 460, y: 652, recommended: false },
  { index: 9, x: 820, y: 652, recommended: true },
];

export type TowerType = "archer" | "cannon" | "frost" | "poison";
export const TOWER_TYPES: readonly TowerType[] = ["archer", "cannon", "frost", "poison"];

export interface TowerLevelStats {
  /** Gold spent to reach this level (build cost for level 1, upgrade cost after). */
  cost: number;
  damage: number;
  range: number;
  intervalMs: number;
  /** Radius of area damage around the primary target (0 = single target). */
  splashRadius: number;
  /** Slow strength 0..1 applied to hit enemies (0 = none). */
  slowFactor: number;
  slowDurationMs: number;
  /** Poison damage per second applied on hit (0 = none). */
  poisonDps: number;
  poisonDurationMs: number;
}

export interface TowerConfig {
  type: TowerType;
  name: string;
  tagline: string;
  color: number;
  accent: number;
  levels: readonly [TowerLevelStats, TowerLevelStats, TowerLevelStats];
}

export const TOWERS: Record<TowerType, TowerConfig> = {
  archer: {
    type: "archer",
    name: "箭塔",
    tagline: "单体 · 高攻速",
    color: 0x4caf6d,
    accent: 0xc8f0a8,
    levels: [
      {
        cost: 60,
        damage: 12,
        range: 150,
        intervalMs: 700,
        splashRadius: 0,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
      {
        cost: 70,
        damage: 22,
        range: 170,
        intervalMs: 620,
        splashRadius: 0,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
      {
        cost: 110,
        damage: 38,
        range: 190,
        intervalMs: 550,
        splashRadius: 0,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
    ],
  },
  cannon: {
    type: "cannon",
    name: "炮塔",
    tagline: "范围溅射 · 攻速慢",
    color: 0xe08a3c,
    accent: 0xffd9a0,
    levels: [
      {
        cost: 100,
        damage: 34,
        range: 145,
        intervalMs: 2000,
        splashRadius: 80,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
      {
        cost: 115,
        damage: 60,
        range: 165,
        intervalMs: 1800,
        splashRadius: 95,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
      {
        cost: 170,
        damage: 100,
        range: 185,
        intervalMs: 1600,
        splashRadius: 115,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
    ],
  },
  frost: {
    type: "frost",
    name: "冰塔",
    tagline: "减速控场 · 低伤害",
    color: 0x4d9de0,
    accent: 0xbfe6ff,
    levels: [
      {
        cost: 80,
        damage: 6,
        range: 125,
        intervalMs: 1200,
        splashRadius: 60,
        slowFactor: 0.3,
        slowDurationMs: 2000,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
      {
        cost: 85,
        damage: 10,
        range: 145,
        intervalMs: 1150,
        splashRadius: 70,
        slowFactor: 0.4,
        slowDurationMs: 2200,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
      {
        cost: 130,
        damage: 16,
        range: 165,
        intervalMs: 1100,
        splashRadius: 82,
        slowFactor: 0.5,
        slowDurationMs: 2500,
        poisonDps: 0,
        poisonDurationMs: 0,
      },
    ],
  },
  poison: {
    type: "poison",
    name: "毒素塔",
    tagline: "持续伤害 · 克重甲",
    color: 0x7bc043,
    accent: 0xd7ff8a,
    levels: [
      {
        cost: 70,
        damage: 7,
        range: 135,
        intervalMs: 1400,
        splashRadius: 0,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 10,
        poisonDurationMs: 3000,
      },
      {
        cost: 85,
        damage: 11,
        range: 152,
        intervalMs: 1350,
        splashRadius: 0,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 18,
        poisonDurationMs: 3500,
      },
      {
        cost: 130,
        damage: 18,
        range: 172,
        intervalMs: 1300,
        splashRadius: 0,
        slowFactor: 0,
        slowDurationMs: 0,
        poisonDps: 30,
        poisonDurationMs: 4000,
      },
    ],
  },
};


export type EnemyType = "grunt" | "runner" | "brute" | "boss";

export interface EnemyConfig {
  type: EnemyType;
  name: string;
  hp: number;
  /** World units per second. */
  speed: number;
  reward: number;
  leakDamage: number;
  radius: number;
  color: number;
  accent: number;
}

export const ENEMIES: Record<EnemyType, EnemyConfig> = {
  grunt: {
    type: "grunt",
    name: "小怪",
    hp: 70,
    speed: 85,
    reward: 6,
    leakDamage: 1,
    radius: 24,
    color: 0xc0563f,
    accent: 0xffc2a8,
  },
  runner: {
    type: "runner",
    name: "快速怪",
    hp: 48,
    speed: 140,
    reward: 7,
    leakDamage: 1,
    radius: 20,
    color: 0xe0b43c,
    accent: 0xfff0b8,
  },
  brute: {
    type: "brute",
    name: "重甲怪",
    hp: 260,
    speed: 60,
    reward: 14,
    leakDamage: 2,
    radius: 32,
    color: 0x7a6aa8,
    accent: 0xd7ccff,
  },
  boss: {
    type: "boss",
    name: "首领",
    hp: 1200,
    speed: 48,
    reward: 60,
    leakDamage: 10,
    radius: 46,
    color: 0xa8324f,
    accent: 0xffd166,
  },
};

export interface WaveGroup {
  type: EnemyType;
  count: number;
  /** Milliseconds between two enemies of this group. */
  intervalMs: number;
  /** Milliseconds after wave start before the first enemy of this group. */
  delayMs: number;
  hpMul?: number;
  speedMul?: number;
}

export interface WaveConfig {
  wave: number;
  isBoss: boolean;
  groups: WaveGroup[];
  /** Gold granted when every enemy of the wave has been defeated or leaked. */
  clearBonus: number;
}

export const WAVES: readonly WaveConfig[] = [
  {
    wave: 1,
    isBoss: false,
    clearBonus: 19,
    groups: [
      { type: "grunt", count: 8, intervalMs: 1100, delayMs: 0, speedMul: 0.75 },
    ],
  },
  {
    wave: 2,
    isBoss: false,
    clearBonus: 23,
    groups: [
      { type: "grunt", count: 12, intervalMs: 800, delayMs: 0, hpMul: 1.2, speedMul: 0.9 },
    ],
  },
  {
    wave: 3,
    isBoss: false,
    clearBonus: 27,
    groups: [
      { type: "grunt", count: 8, intervalMs: 750, delayMs: 0, hpMul: 1.5 },
      { type: "runner", count: 6, intervalMs: 650, delayMs: 3000, hpMul: 1.5 },
    ],
  },
  {
    wave: 4,
    isBoss: false,
    clearBonus: 31,
    groups: [
      { type: "runner", count: 10, intervalMs: 550, delayMs: 0, hpMul: 1.8 },
      { type: "grunt", count: 6, intervalMs: 800, delayMs: 2000, hpMul: 1.8 },
    ],
  },
  {
    wave: 5,
    isBoss: false,
    clearBonus: 35,
    groups: [
      { type: "brute", count: 5, intervalMs: 1600, delayMs: 0, hpMul: 1.15 },
      { type: "grunt", count: 10, intervalMs: 650, delayMs: 1200, hpMul: 1.15 },
    ],
  },
  {
    wave: 6,
    isBoss: true,
    clearBonus: 45,
    groups: [
      { type: "boss", count: 1, intervalMs: 0, delayMs: 800, hpMul: 1.9 },
      { type: "grunt", count: 8, intervalMs: 800, delayMs: 2500, hpMul: 1.2 },
    ],
  },
  {
    wave: 7,
    isBoss: false,
    clearBonus: 45,
    groups: [
      { type: "runner", count: 14, intervalMs: 450, delayMs: 0, hpMul: 1.75 },
      { type: "grunt", count: 8, intervalMs: 700, delayMs: 2000, hpMul: 1.9 },
    ],
  },
  {
    wave: 8,
    isBoss: false,
    clearBonus: 49,
    groups: [
      { type: "brute", count: 7, intervalMs: 1400, delayMs: 0, hpMul: 1.8 },
      { type: "runner", count: 10, intervalMs: 500, delayMs: 1500, hpMul: 1.8 },
    ],
  },
  {
    wave: 9,
    isBoss: false,
    clearBonus: 53,
    groups: [
      { type: "grunt", count: 12, intervalMs: 500, delayMs: 0, hpMul: 1.8 },
      { type: "brute", count: 6, intervalMs: 1200, delayMs: 1500, hpMul: 1.8 },
      { type: "runner", count: 10, intervalMs: 450, delayMs: 4000, hpMul: 1.8 },
    ],
  },
  {
    wave: 10,
    isBoss: false,
    clearBonus: 57,
    groups: [
      { type: "brute", count: 9, intervalMs: 1100, delayMs: 0, hpMul: 1.9 },
      { type: "runner", count: 14, intervalMs: 420, delayMs: 2500, hpMul: 1.9 },
    ],
  },
  {
    wave: 11,
    isBoss: false,
    clearBonus: 61,
    groups: [
      { type: "grunt", count: 16, intervalMs: 420, delayMs: 0, hpMul: 1.85 },
      { type: "brute", count: 8, intervalMs: 1000, delayMs: 2000, hpMul: 1.85 },
      { type: "runner", count: 12, intervalMs: 400, delayMs: 4000, hpMul: 1.85 },
    ],
  },
  {
    wave: 12,
    isBoss: true,
    clearBonus: 70,
    groups: [
      { type: "boss", count: 1, intervalMs: 0, delayMs: 600, hpMul: 3.8 },
      { type: "brute", count: 6, intervalMs: 1300, delayMs: 1500, hpMul: 2.2 },
      { type: "runner", count: 12, intervalMs: 450, delayMs: 3000, hpMul: 2.2 },
    ],
  },
];

export function towerStats(type: TowerType, level: number): TowerLevelStats {
  const config = TOWERS[type];
  const index = Math.min(MAX_TOWER_LEVEL, Math.max(1, level)) - 1;
  return config.levels[index];
}

export function enemyMaxHp(type: EnemyType, hpMul = 1): number {
  return Math.round(ENEMIES[type].hp * hpMul);
}

/** Position along the fixed path at the given distance from the entrance. */
export function pointAtDistance(distance: number): {
  x: number;
  y: number;
  angle: number;
} {
  const clamped = Math.min(PATH.total, Math.max(0, distance));
  for (let i = 0; i < PATH.lengths.length; i += 1) {
    const start = PATH.cumulative[i];
    const end = PATH.cumulative[i + 1];
    if (clamped <= end || i === PATH.lengths.length - 1) {
      const [x0, y0] = PATH.points[i];
      const [x1, y1] = PATH.points[i + 1];
      const len = PATH.lengths[i] || 1;
      const t = Math.min(1, Math.max(0, (clamped - start) / len));
      return {
        x: x0 + (x1 - x0) * t,
        y: y0 + (y1 - y0) * t,
        angle: Math.atan2(y1 - y0, x1 - x0),
      };
    }
  }
  const [x, y] = PATH.points[PATH.points.length - 1];
  return { x, y, angle: 0 };
}
