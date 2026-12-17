// Deterministic, renderer-agnostic game simulation for the tower defense game.
// The Phaser scene feeds real frame time into `step()` and renders the events.

import {
  ENEMIES,
  INTER_WAVE_MS,
  MAX_TOWER_LEVEL,
  PATH,
  SELL_REFUND_RATE,
  START_GOLD,
  START_LIVES,
  TOTAL_WAVES,
  TOWERS,
  TOWER_SPOTS,
  WAVES,
  enemyMaxHp,
  pointAtDistance,
  towerStats,
  type EnemyType,
  type TowerType,
} from "./config";
import { computeScore, type ScoreBreakdown } from "./score";

const SUBSTEP_MS = 25;
/** Poison damage is settled in fixed ticks, independent of frame rate. */
export const POISON_TICK_MS = 500;
const TIME_EPS = 1e-6;

export type DefensePhase = "preparing" | "spawning" | "clearing" | "won" | "lost";

export interface EnemyState {
  id: number;
  type: EnemyType;
  hp: number;
  maxHp: number;
  dist: number;
  speedMul: number;
  slowFactor: number;
  slowUntilMs: number;
  /** Active poison damage per second (0 = not poisoned). */
  poisonDps: number;
  poisonUntilMs: number;
  poisonNextTickMs: number;
  /** Id of the tower that applied the current poison (0 = none). */
  poisonTowerId: number;
  reward: number;
  leakDamage: number;
  radius: number;
  isBoss: boolean;
}

export interface TowerState {
  id: number;
  type: TowerType;
  spotIndex: number;
  x: number;
  y: number;
  level: number;
  cooldownMs: number;
  invested: number;
  damageDealt: number;
  kills: number;
}

interface SpawnItem {
  timeMs: number;
  type: EnemyType;
  hpMul: number;
  speedMul: number;
}

export interface RunResult {
  won: boolean;
  wavesCleared: number;
  lives: number;
  gold: number;
  kills: number;
  durationMS: number;
  score: ScoreBreakdown;
  totalScore: number;
}

export interface DefenseState {
  phase: DefensePhase;
  /** True once the first wave has been started. */
  started: boolean;
  /** 0-based index of the current or next wave. */
  wave: number;
  wavesCleared: number;
  /** Countdown before the next wave auto-starts; null means waiting for the player. */
  countdownMs: number | null;
  elapsedMs: number;
  gold: number;
  lives: number;
  kills: number;
  enemies: EnemyState[];
  towers: TowerState[];
  nextId: number;
  spawnQueue: SpawnItem[];
  spawnIndex: number;
  waveElapsedMs: number;
  countdownLastSecond?: number;
  result: RunResult | null;
}

export type DefenseEvent =
  | { type: "waveStart"; wave: number; isBoss: boolean }
  | { type: "bossSpawn"; enemyId: number; wave: number }
  | { type: "shot"; towerId: number; towerType: TowerType; level: number; fromX: number; fromY: number; targetX: number; targetY: number; splashRadius: number }
  | { type: "hit"; enemyId: number; x: number; y: number; damage: number; towerId: number }
  | { type: "slow"; enemyId: number; x: number; y: number; radius: number }
  | { type: "poison"; enemyId: number; x: number; y: number; damage: number; towerId: number; killed: boolean }
  | { type: "kill"; enemyId: number; enemyType: EnemyType; x: number; y: number; reward: number; gold: number; isBoss: boolean }
  | { type: "leak"; enemyId: number; enemyType: EnemyType; damage: number; lives: number }
  | { type: "waveClear"; wave: number; bonus: number; gold: number }
  | { type: "finish"; won: boolean; result: RunResult }
  | { type: "countdownTick"; seconds: number };

export type ActionFailure = "finished" | "not_preparing" | "invalid_spot" | "occupied" | "no_gold" | "max_level" | "not_found";

export type ActionResult =
  | { ok: true; events: DefenseEvent[] }
  | { ok: false; reason: ActionFailure; events: DefenseEvent[] };

export function createState(): DefenseState {
  return {
    phase: "preparing",
    started: false,
    wave: 0,
    wavesCleared: 0,
    countdownMs: null,
    elapsedMs: 0,
    gold: START_GOLD,
    lives: START_LIVES,
    kills: 0,
    enemies: [],
    towers: [],
    nextId: 1,
    spawnQueue: [],
    spawnIndex: 0,
    waveElapsedMs: 0,
    result: null,
  };
}

export function isFinished(state: DefenseState): boolean {
  return state.phase === "won" || state.phase === "lost";
}

export function towerAtSpot(state: DefenseState, spotIndex: number): TowerState | undefined {
  return state.towers.find((tower) => tower.spotIndex === spotIndex);
}

export function buildCost(type: TowerType): number {
  return TOWERS[type].levels[0].cost;
}

export function upgradeCost(tower: TowerState): number | null {
  if (tower.level >= MAX_TOWER_LEVEL) return null;
  return TOWERS[tower.type].levels[tower.level].cost;
}

export function sellRefund(tower: TowerState): number {
  return Math.floor(tower.invested * SELL_REFUND_RATE);
}

function buildSpawnQueue(waveIndex: number): SpawnItem[] {
  const wave = WAVES[waveIndex];
  const queue: SpawnItem[] = [];
  for (const group of wave.groups) {
    for (let i = 0; i < group.count; i += 1) {
      queue.push({
        timeMs: group.delayMs + i * group.intervalMs,
        type: group.type,
        hpMul: group.hpMul ?? 1,
        speedMul: group.speedMul ?? 1,
      });
    }
  }
  queue.sort((a, b) => a.timeMs - b.timeMs);
  return queue;
}

function beginWave(state: DefenseState, events: DefenseEvent[]) {
  const config = WAVES[state.wave];
  state.phase = "spawning";
  state.started = true;
  state.countdownMs = null;
  state.countdownLastSecond = undefined;
  state.spawnQueue = buildSpawnQueue(state.wave);
  state.spawnIndex = 0;
  state.waveElapsedMs = 0;
  events.push({ type: "waveStart", wave: config.wave, isBoss: config.isBoss });
}

/** Manually start the next wave (first wave or early call during countdown). */
export function startNextWave(state: DefenseState): ActionResult {
  const events: DefenseEvent[] = [];
  if (isFinished(state)) return { ok: false, reason: "finished", events };
  if (state.phase !== "preparing" || state.wave >= TOTAL_WAVES) {
    return { ok: false, reason: "not_preparing", events };
  }
  beginWave(state, events);
  return { ok: true, events };
}

export function buildTower(state: DefenseState, spotIndex: number, type: TowerType): ActionResult {
  const events: DefenseEvent[] = [];
  if (isFinished(state)) return { ok: false, reason: "finished", events };
  const spot = TOWER_SPOTS[spotIndex];
  if (!spot) return { ok: false, reason: "invalid_spot", events };
  if (towerAtSpot(state, spotIndex)) return { ok: false, reason: "occupied", events };
  const config = TOWERS[type];
  if (!config) return { ok: false, reason: "invalid_spot", events };
  const cost = config.levels[0].cost;
  if (state.gold < cost) return { ok: false, reason: "no_gold", events };
  state.gold -= cost;
  state.towers.push({
    id: state.nextId++,
    type,
    spotIndex,
    x: spot.x,
    y: spot.y,
    level: 1,
    cooldownMs: 0,
    invested: cost,
    damageDealt: 0,
    kills: 0,
  });
  return { ok: true, events };
}

export function upgradeTower(state: DefenseState, towerId: number): ActionResult {
  const events: DefenseEvent[] = [];
  if (isFinished(state)) return { ok: false, reason: "finished", events };
  const tower = state.towers.find((item) => item.id === towerId);
  if (!tower) return { ok: false, reason: "not_found", events };
  if (tower.level >= MAX_TOWER_LEVEL) return { ok: false, reason: "max_level", events };
  const cost = TOWERS[tower.type].levels[tower.level].cost;
  if (state.gold < cost) return { ok: false, reason: "no_gold", events };
  state.gold -= cost;
  tower.invested += cost;
  tower.level += 1;
  return { ok: true, events };
}

export function sellTower(state: DefenseState, towerId: number): ActionResult {
  const events: DefenseEvent[] = [];
  if (isFinished(state)) return { ok: false, reason: "finished", events };
  const index = state.towers.findIndex((item) => item.id === towerId);
  if (index < 0) return { ok: false, reason: "not_found", events };
  const tower = state.towers[index];
  state.gold += sellRefund(tower);
  state.towers.splice(index, 1);
  return { ok: true, events };
}

function finish(state: DefenseState, won: boolean, events: DefenseEvent[]) {
  if (isFinished(state)) return;
  state.phase = won ? "won" : "lost";
  state.countdownMs = null;
  const score = computeScore({
    wavesCleared: state.wavesCleared,
    lives: state.lives,
    gold: state.gold,
  });
  const result: RunResult = {
    won,
    wavesCleared: state.wavesCleared,
    lives: state.lives,
    gold: state.gold,
    kills: state.kills,
    durationMS: Math.max(0, Math.round(state.elapsedMs)),
    score,
    totalScore: score.total,
  };
  state.result = result;
  events.push({ type: "finish", won, result });
}

function spawnDueEnemies(state: DefenseState, events: DefenseEvent[]) {
  while (
    state.spawnIndex < state.spawnQueue.length &&
    state.spawnQueue[state.spawnIndex].timeMs <= state.waveElapsedMs
  ) {
    const item = state.spawnQueue[state.spawnIndex];
    state.spawnIndex += 1;
    const config = ENEMIES[item.type];
    const maxHp = enemyMaxHp(item.type, item.hpMul);
    const id = state.nextId++;
    state.enemies.push({
      id,
      type: item.type,
      hp: maxHp,
      maxHp,
      dist: 0,
      speedMul: item.speedMul,
      slowFactor: 0,
      slowUntilMs: 0,
      poisonDps: 0,
      poisonUntilMs: 0,
      poisonNextTickMs: 0,
      poisonTowerId: 0,
      reward: config.reward,
      leakDamage: config.leakDamage,
      radius: config.radius,
      isBoss: item.type === "boss",
    });
    if (item.type === "boss") {
      events.push({ type: "bossSpawn", enemyId: id, wave: state.wave + 1 });
    }
  }
}

function enemySpeed(state: DefenseState, enemy: EnemyState): number {
  const base = ENEMIES[enemy.type].speed * enemy.speedMul;
  const slowed = state.elapsedMs < enemy.slowUntilMs ? 1 - enemy.slowFactor : 0;
  return base * (1 - slowed);
}

function applyDamage(
  state: DefenseState,
  enemy: EnemyState,
  damage: number,
  tower: TowerState | null,
  events: DefenseEvent[],
  source: "hit" | "poison" = "hit",
  sourceTowerId = 0,
) {
  if (enemy.hp <= 0) return;
  const dealt = Math.min(enemy.hp, damage);
  enemy.hp -= damage;
  if (tower) tower.damageDealt += dealt;
  const pos = pointAtDistance(enemy.dist);
  const killed = enemy.hp <= 0;
  if (source === "poison") {
    events.push({
      type: "poison",
      enemyId: enemy.id,
      x: pos.x,
      y: pos.y,
      damage: dealt,
      towerId: tower?.id ?? sourceTowerId,
      killed,
    });
  } else {
    events.push({
      type: "hit",
      enemyId: enemy.id,
      x: pos.x,
      y: pos.y,
      damage: dealt,
      towerId: tower?.id ?? 0,
    });
  }
  if (killed) {
    enemy.poisonDps = 0;
    enemy.poisonUntilMs = 0;
    enemy.poisonTowerId = 0;
    if (tower) tower.kills += 1;
    state.kills += 1;
    state.gold += enemy.reward;
    events.push({
      type: "kill",
      enemyId: enemy.id,
      enemyType: enemy.type,
      x: pos.x,
      y: pos.y,
      reward: enemy.reward,
      gold: state.gold,
      isBoss: enemy.isBoss,
    });
  }
}

function applyPoison(
  state: DefenseState,
  enemy: EnemyState,
  stats: { poisonDps: number; poisonDurationMs: number },
  tower: TowerState,
) {
  if (stats.poisonDps <= 0 || enemy.hp <= 0) return;
  const active = enemy.poisonDps > 0 && state.elapsedMs < enemy.poisonUntilMs;
  // Like frost slow: only a stronger poison (or an expired one) refreshes;
  // weaker hits never stack or shorten the current poison.
  if (active && stats.poisonDps < enemy.poisonDps) return;
  enemy.poisonDps = stats.poisonDps;
  enemy.poisonUntilMs = state.elapsedMs + stats.poisonDurationMs;
  enemy.poisonNextTickMs = state.elapsedMs + POISON_TICK_MS;
  enemy.poisonTowerId = tower.id;
}

/**
 * Settle poison ticks. Runs before movement so an enemy that would reach the
 * exit this substep can still be finished off by poison (no leak then).
 */
function tickPoison(state: DefenseState, events: DefenseEvent[]) {
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0 || enemy.poisonDps <= 0) continue;
    const limit = Math.min(state.elapsedMs, enemy.poisonUntilMs);
    while (
      enemy.hp > 0 &&
      enemy.poisonDps > 0 &&
      enemy.poisonNextTickMs <= limit + TIME_EPS
    ) {
      const sourceTowerId = enemy.poisonTowerId;
      const tower = state.towers.find((item) => item.id === sourceTowerId) ?? null;
      const damage = (enemy.poisonDps * POISON_TICK_MS) / 1000;
      enemy.poisonNextTickMs += POISON_TICK_MS;
      const expires = enemy.poisonNextTickMs > enemy.poisonUntilMs + TIME_EPS;
      applyDamage(state, enemy, damage, tower, events, "poison", sourceTowerId);
      if (enemy.hp <= 0) break;
      if (expires) {
        enemy.poisonDps = 0;
        enemy.poisonUntilMs = 0;
        enemy.poisonNextTickMs = 0;
        enemy.poisonTowerId = 0;
      }
    }
    if (
      enemy.hp > 0 &&
      enemy.poisonDps > 0 &&
      state.elapsedMs >= enemy.poisonUntilMs - TIME_EPS
    ) {
      enemy.poisonDps = 0;
      enemy.poisonUntilMs = 0;
      enemy.poisonNextTickMs = 0;
      enemy.poisonTowerId = 0;
    }
  }
}

function fireTowers(state: DefenseState, subDt: number, events: DefenseEvent[]) {
  for (const tower of state.towers) {
    tower.cooldownMs = Math.max(0, tower.cooldownMs - subDt);
    if (tower.cooldownMs > 0) continue;
    const stats = towerStats(tower.type, tower.level);
    // Target the enemy furthest along the path that is inside range.
    let target: EnemyState | null = null;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      const pos = pointAtDistance(enemy.dist);
      const distance = Math.hypot(pos.x - tower.x, pos.y - tower.y);
      if (distance > stats.range + enemy.radius * 0.5) continue;
      if (!target || enemy.dist > target.dist) target = enemy;
    }
    if (!target) {
      tower.cooldownMs = 0;
      continue;
    }
    tower.cooldownMs = stats.intervalMs;
    const targetPos = pointAtDistance(target.dist);
    events.push({
      type: "shot",
      towerId: tower.id,
      towerType: tower.type,
      level: tower.level,
      fromX: tower.x,
      fromY: tower.y,
      targetX: targetPos.x,
      targetY: targetPos.y,
      splashRadius: stats.splashRadius,
    });

    const primaryId = target.id;
    const hitList: EnemyState[] = [];
    if (stats.splashRadius > 0) {
      for (const enemy of state.enemies) {
        if (enemy.hp <= 0) continue;
        const pos = pointAtDistance(enemy.dist);
        const d = Math.hypot(pos.x - targetPos.x, pos.y - targetPos.y);
        if (enemy.id === primaryId || d <= stats.splashRadius + enemy.radius * 0.5) {
          hitList.push(enemy);
        }
      }
    } else {
      hitList.push(target);
    }

    for (const enemy of hitList) {
      if (stats.slowFactor > 0) {
        const pos = pointAtDistance(enemy.dist);
        // Stronger slow refreshes; weaker slow does not overwrite a stronger one.
        if (state.elapsedMs >= enemy.slowUntilMs || stats.slowFactor >= enemy.slowFactor) {
          enemy.slowFactor = stats.slowFactor;
          enemy.slowUntilMs = state.elapsedMs + stats.slowDurationMs;
        }
        events.push({
          type: "slow",
          enemyId: enemy.id,
          x: pos.x,
          y: pos.y,
          radius: stats.splashRadius || 34,
        });
      }
      applyDamage(state, enemy, stats.damage, tower, events);
      if (enemy.hp > 0) applyPoison(state, enemy, stats, tower);
    }
  }
}

function moveEnemies(state: DefenseState, subDt: number, events: DefenseEvent[]) {
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0) continue;
    const speed = enemySpeed(state, enemy);
    enemy.dist += (speed * subDt) / 1000;
    if (enemy.dist >= PATH.total) {
      enemy.dist = PATH.total;
      enemy.hp = 0;
      state.lives = Math.max(0, state.lives - enemy.leakDamage);
      events.push({
        type: "leak",
        enemyId: enemy.id,
        enemyType: enemy.type,
        damage: enemy.leakDamage,
        lives: state.lives,
      });
    }
  }
  // Remove dead and leaked enemies while preserving order.
  state.enemies = state.enemies.filter((enemy) => enemy.hp > 0);
}

function runSubstep(state: DefenseState, subDt: number, events: DefenseEvent[]) {
  if (isFinished(state)) return;
  if (state.started) state.elapsedMs += subDt;

  if (state.phase === "preparing") {
    if (state.countdownMs !== null) {
      state.countdownMs -= subDt;
      const seconds = Math.max(0, Math.ceil(state.countdownMs / 1000));
      const lastTick = state.countdownLastSecond ?? -1;
      if (seconds !== lastTick) {
        state.countdownLastSecond = seconds;
        events.push({ type: "countdownTick", seconds });
      }
      if (state.countdownMs <= 0) beginWave(state, events);
    }
    return;
  }

  if (state.phase === "spawning") {
    state.waveElapsedMs += subDt;
    spawnDueEnemies(state, events);
    if (state.spawnIndex >= state.spawnQueue.length) {
      state.phase = "clearing";
    }
  }

  tickPoison(state, events);
  moveEnemies(state, subDt, events);
  fireTowers(state, subDt, events);
  // Cleanup after tower fire.
  state.enemies = state.enemies.filter((enemy) => enemy.hp > 0);

  if (state.lives <= 0) {
    finish(state, false, events);
    return;
  }

  if (state.phase === "clearing" && state.enemies.length === 0) {
    const config = WAVES[state.wave];
    state.wavesCleared += 1;
    state.gold += config.clearBonus;
    events.push({
      type: "waveClear",
      wave: config.wave,
      bonus: config.clearBonus,
      gold: state.gold,
    });
    if (state.wave + 1 >= TOTAL_WAVES) {
      finish(state, true, events);
      return;
    }
    state.wave += 1;
    state.phase = "preparing";
    state.countdownMs = INTER_WAVE_MS;
    state.countdownLastSecond = Math.ceil(INTER_WAVE_MS / 1000);
    state.spawnQueue = [];
    state.spawnIndex = 0;
    state.waveElapsedMs = 0;
  }
}

/**
 * Advance the simulation by `dtMs` of (already speed-scaled) game time.
 * Large deltas are split into fixed substeps so 1x and 2x runs stay consistent.
 */
export function step(state: DefenseState, dtMs: number): DefenseEvent[] {
  const events: DefenseEvent[] = [];
  if (isFinished(state)) return events;
  let remaining = Math.min(1000, Math.max(0, Number.isFinite(dtMs) ? dtMs : 0));
  while (remaining > 0 && !isFinished(state)) {
    const sub = Math.min(SUBSTEP_MS, remaining);
    remaining -= sub;
    runSubstep(state, sub, events);
  }
  return events;
}

/**
 * Force the current run to end immediately (used by automated tests that cannot
 * wait for a full 12-wave session). Clearing a victory credits all waves.
 */
export function finishRun(state: DefenseState, won: boolean): DefenseEvent[] {
  const events: DefenseEvent[] = [];
  if (isFinished(state)) return events;
  if (won) {
    state.wavesCleared = TOTAL_WAVES;
    state.lives = Math.max(1, state.lives);
  }
  state.enemies = [];
  state.spawnQueue = [];
  state.spawnIndex = 0;
  finish(state, won, events);
  return events;
}

/** 1-based wave number for HUD display (0 before the first wave starts). */
export function displayWave(state: DefenseState): number {
  if (!state.started) return 0;
  return Math.min(TOTAL_WAVES, state.wave + 1);
}
