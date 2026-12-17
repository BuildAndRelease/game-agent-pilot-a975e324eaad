import { describe, expect, it } from "vitest";
import {
  ENEMIES,
  MAX_TOWER_LEVEL,
  PATH,
  ROAD_HALF_WIDTH,
  START_GOLD,
  START_LIVES,
  TOTAL_WAVES,
  TOWERS,
  TOWER_SPOTS,
  TOWER_TYPES,
  WAVES,
  pointAtDistance,
  towerStats,
} from "../src/game/defense/config";
import {
  POISON_TICK_MS,
  buildCost,
  buildTower,
  createState,
  displayWave,
  isFinished,
  sellRefund,
  sellTower,
  startNextWave,
  step,
  towerAtSpot,
  upgradeCost,
  upgradeTower,
  type DefenseEvent,
  type DefenseState,
  type EnemyState,
} from "../src/game/defense/engine";
import { computeScore } from "../src/game/defense/score";

function distanceToPath(x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let d = 0; d <= PATH.total; d += 10) {
    const p = pointAtDistance(d);
    best = Math.min(best, Math.hypot(p.x - x, p.y - y));
  }
  return best;
}

/** Spend gold greedily on a build plan and upgrades, auto-starting each wave. */
function playPlan(
  plan: Array<{ spot: number; type: "archer" | "cannon" | "frost" | "poison" }>,
  upgradeFirst = false,
): DefenseState {
  const state = createState();
  let next = 0;
  let guard = 0;
  while (!isFinished(state) && guard < 60_000) {
    let changed = true;
    while (changed) {
      changed = false;
      if (
        !upgradeFirst &&
        next < plan.length &&
        state.gold >= buildCost(plan[next].type)
      ) {
        buildTower(state, plan[next].spot, plan[next].type);
        next += 1;
        changed = true;
        continue;
      }
      const affordable = state.towers
        .filter((t) => t.level < MAX_TOWER_LEVEL && state.gold >= (upgradeCost(t) ?? Infinity))
        .sort((a, b) => a.level - b.level || a.id - b.id);
      if (affordable.length) {
        upgradeTower(state, affordable[0].id);
        changed = true;
        continue;
      }
      if (
        upgradeFirst &&
        next < plan.length &&
        state.gold >= buildCost(plan[next].type)
      ) {
        buildTower(state, plan[next].spot, plan[next].type);
        next += 1;
        changed = true;
      }
    }
    if (state.phase === "preparing") startNextWave(state);
    step(state, 100);
    guard += 1;
  }
  return state;
}

/** Advance the simulation while auto-starting waves; returns the events seen. */
function runToEnd(state: DefenseState, maxMs = 2_000_000): DefenseEvent[] {
  const events: DefenseEvent[] = [];
  let elapsed = 0;
  while (!isFinished(state) && elapsed < maxMs) {
    if (state.phase === "preparing") {
      const started = startNextWave(state);
      events.push(...started.events);
    }
    events.push(...step(state, 100));
    elapsed += 100;
  }
  return events;
}

/** A frozen, harmless sentinel keeps the wave in "clearing" so tests can script enemies. */
function makeScriptedState(): DefenseState {
  const state = createState();
  state.gold = 1000;
  state.started = true;
  state.phase = "clearing";
  state.wave = 0;
  state.enemies.push({
    id: 9000,
    type: "grunt",
    hp: 999_999,
    maxHp: 999_999,
    dist: 0,
    speedMul: 0,
    slowFactor: 0,
    slowUntilMs: 0,
    poisonDps: 0,
    poisonUntilMs: 0,
    poisonNextTickMs: 0,
    poisonTowerId: 0,
    reward: 0,
    leakDamage: 0,
    radius: 24,
    isBoss: false,
  });
  return state;
}

function makeEnemy(overrides: Partial<EnemyState> = {}): EnemyState {
  return {
    id: 9100,
    type: "grunt",
    hp: 500,
    maxHp: 500,
    dist: 200,
    speedMul: 0,
    slowFactor: 0,
    slowUntilMs: 0,
    poisonDps: 0,
    poisonUntilMs: 0,
    poisonNextTickMs: 0,
    poisonTowerId: 0,
    reward: ENEMIES.grunt.reward,
    leakDamage: ENEMIES.grunt.leakDamage,
    radius: ENEMIES.grunt.radius,
    isBoss: false,
    ...overrides,
  };
}

function stepUntil(state: DefenseState, predicate: () => boolean, maxMs = 30_000): DefenseEvent[] {
  const events: DefenseEvent[] = [];
  for (let elapsed = 0; elapsed < maxMs && !predicate(); elapsed += 25) {
    events.push(...step(state, 25));
  }
  return events;
}

describe("defense config and map", () => {
  it("has a fixed 12-wave table with bosses on waves 6 and 12", () => {
    expect(WAVES).toHaveLength(TOTAL_WAVES);
    expect(WAVES.map((w) => w.wave)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const bossWaves = WAVES.filter((w) => w.groups.some((g) => g.type === "boss"));
    expect(bossWaves.map((w) => w.wave)).toEqual([6, 12]);
    expect(WAVES.every((w) => w.groups.length > 0)).toBe(true);
    // First wave is deliberately slower for onboarding.
    const firstSpeed = WAVES[0].groups[0].speedMul ?? 1;
    expect(firstSpeed).toBeLessThan(1);
    for (const type of ["grunt", "runner", "brute", "boss"] as const) {
      expect(ENEMIES[type]).toBeTruthy();
    }
  });

  it("provides four tower types with three levels each and rising stats", () => {
    expect(TOWER_TYPES).toHaveLength(4);
    expect(TOWER_TYPES).toContain("poison");
    for (const type of TOWER_TYPES) {
      for (const level of TOWERS[type].levels) {
        if (type === "poison") {
          expect(level.poisonDps).toBeGreaterThan(0);
          expect(level.poisonDurationMs).toBeGreaterThan(0);
        } else {
          expect(level.poisonDps).toBe(0);
          expect(level.poisonDurationMs).toBe(0);
        }
      }
    }
    const poison = TOWERS.poison.levels;
    expect(poison.map((l) => l.cost)).toEqual([70, 85, 130]);
    expect(poison.map((l) => l.damage)).toEqual([7, 11, 18]);
    expect(poison.map((l) => l.range)).toEqual([135, 152, 172]);
    expect(poison.map((l) => l.intervalMs)).toEqual([1400, 1350, 1300]);
    expect(poison.map((l) => l.poisonDps)).toEqual([10, 18, 30]);
    expect(poison.map((l) => l.poisonDurationMs)).toEqual([3000, 3500, 4000]);
    for (const type of TOWER_TYPES) {
      const config = TOWERS[type];
      expect(config.levels).toHaveLength(MAX_TOWER_LEVEL);
      for (let level = 2; level <= MAX_TOWER_LEVEL; level += 1) {
        const prev = config.levels[level - 2];
        const cur = config.levels[level - 1];
        expect(cur.damage).toBeGreaterThan(prev.damage);
        expect(cur.range).toBeGreaterThanOrEqual(prev.range);
        expect(cur.intervalMs).toBeLessThanOrEqual(prev.intervalMs);
        expect(cur.cost).toBeGreaterThan(0);
      }
    }
  });

  it("places 10 build pads clear of the road", () => {
    expect(TOWER_SPOTS.length).toBeGreaterThanOrEqual(8);
    expect(TOWER_SPOTS.length).toBeLessThanOrEqual(10);
    expect(TOWER_SPOTS.some((s) => s.recommended)).toBe(true);
    for (const spot of TOWER_SPOTS) {
      expect(distanceToPath(spot.x, spot.y)).toBeGreaterThan(ROAD_HALF_WIDTH + 24);
    }
  });
});

describe("economy actions", () => {
  it("charges build and upgrade costs and refunds 70% on sale", () => {
    const state = createState();
    expect(state.gold).toBe(START_GOLD);

    expect(buildTower(state, 0, "archer").ok).toBe(true);
    expect(state.gold).toBe(START_GOLD - 60);
    const tower = towerAtSpot(state, 0)!;
    expect(tower.level).toBe(1);
    expect(towerStats(tower.type, tower.level).range).toBe(150);

    // Same spot cannot be built twice.
    expect(buildTower(state, 0, "cannon")).toEqual({
      ok: false,
      reason: "occupied",
      events: [],
    });

    expect(upgradeCost(tower)).toBe(70);
    expect(upgradeTower(state, tower.id).ok).toBe(true);
    expect(tower.level).toBe(2);
    expect(state.gold).toBe(START_GOLD - 60 - 70);
    expect(towerStats(tower.type, tower.level).range).toBe(170);

    expect(upgradeCost(tower)).toBe(110);
    // Level 3 needs more gold than is left after the first two purchases.
    expect(upgradeTower(state, tower.id)).toEqual({
      ok: false,
      reason: "no_gold",
      events: [],
    });
    state.gold = 300;
    expect(upgradeTower(state, tower.id).ok).toBe(true);
    expect(tower.level).toBe(3);
    expect(state.gold).toBe(190);
    expect(towerStats(tower.type, tower.level).range).toBe(190);

    expect(upgradeCost(tower)).toBeNull();
    expect(upgradeTower(state, tower.id)).toEqual({
      ok: false,
      reason: "max_level",
      events: [],
    });

    const invested = 60 + 70 + 110;
    expect(tower.invested).toBe(invested);
    expect(sellRefund(tower)).toBe(Math.floor(invested * 0.7));
    const goldBeforeSell = state.gold;
    expect(goldBeforeSell).toBe(190);
    expect(sellTower(state, tower.id).ok).toBe(true);
    expect(state.gold).toBe(goldBeforeSell + Math.floor(invested * 0.7));
    expect(state.gold).toBe(190 + 168);
    expect(towerAtSpot(state, 0)).toBeUndefined();
    expect(sellTower(state, tower.id).ok).toBe(false);
  });

  it("rejects builds when gold is insufficient", () => {
    const state = createState();
    state.gold = 59;
    expect(buildTower(state, 1, "archer")).toEqual({
      ok: false,
      reason: "no_gold",
      events: [],
    });
    expect(state.towers).toHaveLength(0);
    state.gold = 100;
    expect(buildTower(state, 1, "cannon").ok).toBe(true);
    expect(state.gold).toBe(0);
    expect(upgradeTower(state, state.towers[0].id)).toEqual({
      ok: false,
      reason: "no_gold",
      events: [],
    });
  });

  it("rejects invalid spots", () => {
    const state = createState();
    expect(buildTower(state, 99, "archer").ok).toBe(false);
    expect(buildTower(state, -1, "archer").ok).toBe(false);
  });
});

describe("wave simulation", () => {
  it("spawns wave 1 enemies on schedule and leaks reduce lives", () => {
    const state = createState();
    expect(displayWave(state)).toBe(0);
    const started = startNextWave(state);
    expect(started.ok).toBe(true);
    expect(state.phase).toBe("spawning");
    expect(displayWave(state)).toBe(1);
    expect(step(state, 1000).some((event) => event.type === "bossSpawn")).toBe(false);
    expect(state.enemies).toHaveLength(1);
    step(state, 1500);
    expect(state.enemies.length).toBeGreaterThanOrEqual(2);

    // No towers: every enemy leaks and the run is lost.
    const events = runToEnd(state, 600_000);
    expect(state.phase).toBe("lost");
    expect(state.lives).toBe(0);
    expect(events.filter((e) => e.type === "leak").length).toBeGreaterThan(0);
    const finish = events.filter((e) => e.type === "finish");
    expect(finish).toHaveLength(1);
    expect(state.result).toBeTruthy();
    expect(state.result!.won).toBe(false);
    expect(state.result!.lives).toBe(0);
    expect(state.result!.totalScore).toBe(computeScore({
      wavesCleared: state.result!.wavesCleared,
      lives: 0,
      gold: state.result!.gold,
    }).total);
    // Simulation freezes after finishing.
    const elapsed = state.elapsedMs;
    expect(step(state, 5000)).toEqual([]);
    expect(state.elapsedMs).toBe(elapsed);
  });

  it("keeps positions identical for 1x and 2x speed for the same game time", () => {
    const slow = createState();
    const fast = createState();
    startNextWave(slow);
    startNextWave(fast);
    // 1x: 50 ms frames for 4 s of game time. 2x: 100 ms frames for 2 s real time = same game time.
    for (let i = 0; i < 80; i += 1) step(slow, 50);
    for (let i = 0; i < 40; i += 1) step(fast, 50 * 2);
    expect(slow.elapsedMs).toBe(fast.elapsedMs);
    expect(slow.enemies.length).toBe(fast.enemies.length);
    for (let i = 0; i < slow.enemies.length; i += 1) {
      expect(slow.enemies[i].dist).toBeCloseTo(fast.enemies[i].dist, 6);
      expect(slow.enemies[i].hp).toBe(fast.enemies[i].hp);
    }
    expect(slow.lives).toBe(fast.lives);
  });

  it("does not advance when no time is stepped (pause-safe)", () => {
    const state = createState();
    startNextWave(state);
    step(state, 1000);
    const before = JSON.stringify(state);
    // Paused frames pass dt = 0.
    step(state, 0);
    step(state, 0);
    expect(JSON.stringify(state)).toBe(before);
  });

  it("towers fire, damage and kill enemies, granting reward gold", () => {
    const state = createState();
    state.gold = 10_000;
    expect(buildTower(state, 0, "archer").ok).toBe(true);
    expect(buildTower(state, 1, "cannon").ok).toBe(true);
    expect(buildTower(state, 5, "frost").ok).toBe(true);
    startNextWave(state);
    const goldBefore = state.gold;
    const events: DefenseEvent[] = [];
    for (let i = 0; i < 150; i += 1) events.push(...step(state, 100));
    const shot = events.find((e) => e.type === "shot");
    expect(shot).toBeTruthy();
    const kill = events.find((e) => e.type === "kill");
    expect(kill).toBeTruthy();
    if (kill && kill.type === "kill") {
      expect(kill.reward).toBeGreaterThan(0);
    }
    expect(state.kills).toBeGreaterThan(0);
    expect(state.gold).toBeGreaterThanOrEqual(goldBefore + 8);
  });

  it("applies frost slow so enemies move slower while slowed", () => {
    const state = createState();
    state.gold = 10_000;
    buildTower(state, 0, "frost");
    buildTower(state, 1, "frost");
    buildTower(state, 2, "frost");
    startNextWave(state);
    let sawSlow = false;
    for (let i = 0; i < 120; i += 1) {
      const events = step(state, 100);
      if (events.some((e) => e.type === "slow")) {
        sawSlow = true;
        break;
      }
    }
    expect(sawSlow).toBe(true);
    const slowed = state.enemies.find((e) => state.elapsedMs < e.slowUntilMs);
    expect(slowed).toBeTruthy();
    expect(slowed!.slowFactor).toBeGreaterThan(0);
  });

  it("auto-starts the next wave after the inter-wave countdown and starts bosses", () => {
    const state = createState();
    // Overwhelming firepower so waves clear quickly and no lives are lost.
    state.gold = 1_000_000;
    for (const spot of TOWER_SPOTS) {
      buildTower(state, spot.index, "cannon");
    }
    for (const tower of state.towers) {
      upgradeTower(state, tower.id);
      upgradeTower(state, tower.id);
    }
    expect(state.towers.every((t) => t.level === 3)).toBe(true);

    const events = runToEnd(state);
    expect(state.phase).toBe("won");
    expect(state.result?.won).toBe(true);
    expect(state.wavesCleared).toBe(TOTAL_WAVES);
    const bossSpawns = events.filter((e) => e.type === "bossSpawn");
    expect(bossSpawns.length).toBeGreaterThanOrEqual(2);
    const waveStarts = events.filter((e) => e.type === "waveStart");
    expect(waveStarts.map((e) => (e.type === "waveStart" ? e.wave : 0))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(state.result!.durationMS).toBe(state.elapsedMs);
    expect(state.result!.totalScore).toBeGreaterThan(1200);
    expect(state.result!.score.waveScore).toBe(1200);
  });

  it("allows the next wave to be called early during the countdown", () => {
    const state = createState();
    state.gold = 1_000_000;
    for (const spot of TOWER_SPOTS) {
      buildTower(state, spot.index, "cannon");
      upgradeTower(state, state.towers[state.towers.length - 1].id);
      upgradeTower(state, state.towers[state.towers.length - 1].id);
    }
    startNextWave(state);
    // Advance until wave 1 has been cleared and the countdown is running.
    let guard = 0;
    while (!(state.wave === 1 && state.phase === "preparing" && state.countdownMs !== null) && guard < 1000) {
      step(state, 100);
      guard += 1;
    }
    expect(state.wave).toBe(1);
    expect(state.countdownMs).toBeGreaterThan(0);
    expect(displayWave(state)).toBe(2);
    const early = startNextWave(state);
    expect(early.ok).toBe(true);
    expect(state.phase).toBe("spawning");
    expect(state.wave).toBe(1);
    // Calling again while a wave is in progress is rejected.
    expect(startNextWave(state).ok).toBe(false);
  });
});

describe("poison tower", () => {
  it("costs 70/85/130 and refunds 70% of total investment on sale", () => {
    const state = createState();
    expect(buildTower(state, 4, "poison").ok).toBe(true);
    expect(state.gold).toBe(START_GOLD - 70);
    const tower = towerAtSpot(state, 4)!;
    expect(towerStats("poison", 1)).toMatchObject({ damage: 7, range: 135, poisonDps: 10, poisonDurationMs: 3000 });
    expect(upgradeCost(tower)).toBe(85);
    expect(upgradeTower(state, tower.id).ok).toBe(true);
    expect(towerStats("poison", 2)).toMatchObject({ damage: 11, range: 152, poisonDps: 18, poisonDurationMs: 3500 });
    expect(upgradeCost(tower)).toBe(130);
    state.gold = 130;
    expect(upgradeTower(state, tower.id).ok).toBe(true);
    expect(towerStats("poison", 3)).toMatchObject({ damage: 18, range: 172, poisonDps: 30, poisonDurationMs: 4000 });
    expect(upgradeCost(tower)).toBeNull();
    expect(tower.invested).toBe(285);
    expect(sellRefund(tower)).toBe(Math.floor(285 * 0.7));
    const goldBefore = state.gold;
    expect(sellTower(state, tower.id).ok).toBe(true);
    expect(state.gold).toBe(goldBefore + 199);
  });

  it("ticks every 500 ms for poisonDps * poisonDurationMs total damage", () => {
    const state = makeScriptedState();
    buildTower(state, 0, "poison");
    const tower = towerAtSpot(state, 0)!;
    const enemy = makeEnemy({ id: 9101, hp: 500, dist: 200, speedMul: 0 });
    state.enemies.push(enemy);

    // One shot hits directly (7) and applies the level-1 poison (10 dps for 3 s).
    const first = step(state, 25);
    expect(first.some((e) => e.type === "shot" && e.towerType === "poison")).toBe(true);
    expect(first.some((e) => e.type === "hit")).toBe(true);
    expect(enemy.hp).toBe(500 - 7);
    expect(enemy.poisonDps).toBe(10);
    expect(enemy.poisonTowerId).toBe(tower.id);

    // Selling the tower afterwards does not remove the poison already applied.
    sellTower(state, tower.id);

    const events: DefenseEvent[] = [];
    const tickTimes: number[] = [];
    for (let i = 0; i < 130; i += 1) {
      for (const event of step(state, 25)) {
        if (event.type === "poison") {
          events.push(event);
          tickTimes.push(Math.round(state.elapsedMs));
        }
      }
    }
    const poisonEvents = events.filter((e) => e.type === "poison");
    expect(poisonEvents).toHaveLength(6);
    for (const event of poisonEvents) {
      if (event.type === "poison") {
        expect(event.damage).toBe(5);
        expect(event.towerId).toBe(tower.id);
        expect(event.killed).toBe(false);
      }
    }
    // 6 ticks * 5 = 30 = 10 dps * 3 s on top of the 7 direct damage.
    expect(500 - enemy.hp).toBe(7 + 30);
    expect(enemy.poisonDps).toBe(0);
    // First tick lands 500 ms after the hit (elapsed 25); every tick is 500 ms apart.
    expect(tickTimes[0]).toBe(25 + POISON_TICK_MS);
    for (let i = 1; i < tickTimes.length; i += 1) {
      expect(tickTimes[i] - tickTimes[i - 1]).toBe(POISON_TICK_MS);
    }
    // The final tick lands exactly on the expiry moment.
    expect(tickTimes[tickTimes.length - 1]).toBe(25 + 3000);
  });

  it("does not stack: weaker hits are ignored, stronger or expired hits refresh", () => {
    const state = makeScriptedState();
    buildTower(state, 0, "poison");
    const tower = towerAtSpot(state, 0)!;
    upgradeTower(state, tower.id); // level 2: 18 dps for 3.5 s
    const enemy = makeEnemy({ id: 9102, hp: 5000, dist: 200, speedMul: 0 });
    state.enemies.push(enemy);

    step(state, 25);
    expect(enemy.poisonDps).toBe(18);
    const untilAfterFirst = enemy.poisonUntilMs;
    const nextTickAfterFirst = enemy.poisonNextTickMs;
    expect(enemy.poisonUntilMs - state.elapsedMs).toBeCloseTo(3500, 6);
    expect(enemy.poisonNextTickMs - state.elapsedMs).toBeCloseTo(500, 6);

    // A same-level re-hit refreshes duration but never stacks the dps.
    // Level-2 interval is 1350 ms, so the second shot lands at elapsed 25 + 1350.
    step(state, 1000);
    expect(state.elapsedMs).toBeCloseTo(1025, 6);
    expect(enemy.poisonUntilMs).toBeCloseTo(untilAfterFirst, 6);
    step(state, 350);
    expect(state.elapsedMs).toBeCloseTo(1375, 6);
    expect(enemy.poisonDps).toBe(18);
    expect(enemy.poisonUntilMs).toBeGreaterThan(untilAfterFirst);
    expect(enemy.poisonUntilMs - state.elapsedMs).toBeCloseTo(3500, 6);
    expect(enemy.poisonNextTickMs - state.elapsedMs).toBeCloseTo(500, 6);
    expect(enemy.poisonNextTickMs).toBeGreaterThan(nextTickAfterFirst);

    // A weaker poison (level 1, 10 dps) must not overwrite an active 30 dps poison.
    const weakState = makeScriptedState();
    buildTower(weakState, 0, "poison");
    const weakTower = towerAtSpot(weakState, 0)!;
    const target = makeEnemy({ id: 9103, hp: 5000, dist: 200, speedMul: 0 });
    target.poisonDps = 30;
    target.poisonUntilMs = 5000;
    target.poisonNextTickMs = 1000;
    target.poisonTowerId = 777;
    weakState.enemies.push(target);
    step(weakState, 25);
    expect(target.hp).toBeLessThan(5000); // it was still hit by the dart
    expect(target.poisonDps).toBe(30);
    expect(target.poisonUntilMs).toBe(5000);
    expect(target.poisonNextTickMs).toBe(1000);
    expect(target.poisonTowerId).toBe(777);

    // Once that poison has expired, the weaker tower replaces it.
    target.poisonUntilMs = 0;
    target.poisonNextTickMs = 0;
    weakTower.cooldownMs = 0;
    step(weakState, 25);
    expect(target.poisonDps).toBe(10);
    expect(target.poisonTowerId).toBe(weakTower.id);
    expect(target.poisonUntilMs - weakState.elapsedMs).toBeCloseTo(3000, 6);
  });

  it("credits poison kills, gold and damage to the tower that applied the poison", () => {
    const state = makeScriptedState();
    buildTower(state, 0, "poison");
    const tower = towerAtSpot(state, 0)!;
    const enemy = makeEnemy({ id: 9104, hp: 10, dist: 200, speedMul: 0 });
    state.enemies.push(enemy);
    const goldBefore = state.gold;

    const events: DefenseEvent[] = [];
    for (let i = 0; i < 40 && enemy.hp > 0 && state.enemies.includes(enemy); i += 1) {
      events.push(...step(state, 25));
    }
    const poisonKills = events.filter((e) => e.type === "poison" && e.killed);
    const kills = events.filter((e) => e.type === "kill");
    expect(poisonKills).toHaveLength(1);
    expect(kills).toHaveLength(1);
    if (kills[0].type === "kill") {
      expect(kills[0].reward).toBe(ENEMIES.grunt.reward);
    }
    expect(tower.kills).toBe(1);
    expect(state.kills).toBe(1);
    expect(tower.damageDealt).toBe(10);
    expect(state.gold).toBe(goldBefore + ENEMIES.grunt.reward);
    expect(state.enemies.includes(enemy)).toBe(false);
  });

  it("resolves poison before movement so kills and leaks are never double-counted", () => {
    // A: lethal tick lands on the substep the enemy would otherwise walk out.
    const killState = makeScriptedState();
    buildTower(killState, 0, "poison");
    const tower = towerAtSpot(killState, 0)!;
    const atExit = makeEnemy({
      id: 9105,
      hp: 4,
      dist: PATH.total,
      speedMul: 1,
      poisonDps: 10,
      poisonUntilMs: 5000,
      poisonNextTickMs: 25,
      poisonTowerId: tower.id,
    });
    killState.enemies.push(atExit);
    const livesBefore = killState.lives;
    const goldBefore = killState.gold;
    const killEvents = step(killState, 25);
    expect(killEvents.some((e) => e.type === "leak")).toBe(false);
    expect(killEvents.some((e) => e.type === "poison" && e.killed)).toBe(true);
    expect(killEvents.some((e) => e.type === "kill")).toBe(true);
    expect(killState.lives).toBe(livesBefore);
    expect(killState.kills).toBe(1);
    expect(tower.kills).toBe(1);
    expect(killState.gold).toBe(goldBefore + ENEMIES.grunt.reward);
    expect(killState.enemies.includes(atExit)).toBe(false);

    // B: a non-lethal tick far from expiry lets the enemy leak; no poison kill.
    const leakState = makeScriptedState();
    buildTower(leakState, 0, "poison");
    const leaked = makeEnemy({
      id: 9106,
      hp: 100,
      dist: PATH.total,
      speedMul: 1,
      poisonDps: 10,
      poisonUntilMs: 5000,
      poisonNextTickMs: 4000,
      poisonTowerId: towerAtSpot(leakState, 0)!.id,
    });
    leakState.enemies.push(leaked);
    const leakEvents = step(leakState, 25);
    expect(leakEvents.filter((e) => e.type === "leak")).toHaveLength(1);
    expect(leakEvents.some((e) => e.type === "kill" || e.type === "poison")).toBe(false);
    expect(leakState.lives).toBe(START_LIVES - ENEMIES.grunt.leakDamage);
    expect(leakState.kills).toBe(0);
    expect(leakState.enemies.includes(leaked)).toBe(false);
  });

  it("keeps 1x, 2x and paused runs identical while poison is ticking", () => {
    const setup = () => {
      const state = createState();
      state.gold = 5000;
      buildTower(state, 0, "poison");
      buildTower(state, 5, "poison");
      buildTower(state, 9, "frost");
      buildTower(state, 6, "archer");
      upgradeTower(state, state.towers[0].id);
      startNextWave(state);
      return state;
    };
    const snapshot = (state: DefenseState) => ({
      elapsedMs: state.elapsedMs,
      lives: state.lives,
      gold: state.gold,
      kills: state.kills,
      enemies: state.enemies.map((e) => ({
        id: e.id,
        hp: e.hp,
        dist: e.dist,
        poisonDps: e.poisonDps,
        poisonUntilMs: e.poisonUntilMs,
        poisonNextTickMs: e.poisonNextTickMs,
        poisonTowerId: e.poisonTowerId,
        slowFactor: e.slowFactor,
        slowUntilMs: e.slowUntilMs,
      })),
    });

    const slow = setup();
    const fast = setup();
    const paused = setup();
    // 1x: two 50 ms frames per tick; 2x: one 100 ms frame per tick.
    // Paused: zero-length frames mixed into the same game time.
    let poisonEvents = 0;
    for (let i = 0; i < 60; i += 1) {
      poisonEvents += step(slow, 50).filter((e) => e.type === "poison").length;
      if (i === 20) {
        const before = JSON.stringify(snapshot(paused));
        step(paused, 0);
        step(paused, 0);
        expect(JSON.stringify(snapshot(paused))).toBe(before);
      }
      poisonEvents += step(paused, 50).filter((e) => e.type === "poison").length;
      poisonEvents += step(slow, 50).filter((e) => e.type === "poison").length;
      poisonEvents += step(paused, 50).filter((e) => e.type === "poison").length;
      poisonEvents += step(fast, 100).filter((e) => e.type === "poison").length;
    }
    expect(poisonEvents).toBeGreaterThan(0);
    expect(snapshot(slow)).toEqual(snapshot(fast));
    expect(snapshot(slow)).toEqual(snapshot(paused));
    expect(slow.enemies.some((e) => e.poisonDps > 0)).toBe(true);
  });
});

describe("scoring", () => {
  it("adds wave, life and gold components", () => {
    expect(computeScore({ wavesCleared: 12, lives: 20, gold: 300 })).toEqual({
      waveScore: 1200,
      lifeScore: 400,
      goldScore: 600,
      total: 2200,
    });
    expect(computeScore({ wavesCleared: 3, lives: 0, gold: 12 }).total).toBe(324);
    expect(computeScore({ wavesCleared: 99, lives: -5, gold: -10 })).toEqual({
      waveScore: 1200,
      lifeScore: 0,
      goldScore: 0,
      total: 1200,
    });
  });

  it("reaches a positive score for a partial run and a higher score for victory", () => {
    const state = createState();
    state.gold = 10_000;
    buildTower(state, 5, "archer");
    runToEnd(state, 600_000);
    expect(state.result).not.toBeNull();
    expect(state.result!.totalScore).toBeGreaterThan(0);
    expect(state.result!.score.waveScore).toBe(state.result!.wavesCleared * 100);
  });
});

describe("balance sanity", () => {
  it("a reasonable starter defense clears at least the first two waves", () => {
    const state = createState();
    // Suggested opening: archer on a recommended pad, then a second archer + frost.
    expect(buildTower(state, 0, "archer").ok).toBe(true);
    expect(buildTower(state, 5, "archer").ok).toBe(true);
    expect(buildTower(state, 9, "frost").ok).toBe(true);
    startNextWave(state);
    let guard = 0;
    while (state.wavesCleared < 2 && !isFinished(state) && guard < 4000) {
      if (state.phase === "preparing") startNextWave(state);
      step(state, 100);
      guard += 1;
    }
    expect(state.wavesCleared).toBeGreaterThanOrEqual(2);
    expect(state.lives).toBeGreaterThan(10);
  });

  it("rewards a focused four-tower defense with a win while a lazy two-archer build falls", () => {
    const focused = playPlan(
      [
        { spot: 5, type: "archer" },
        { spot: 0, type: "archer" },
        { spot: 9, type: "frost" },
        { spot: 6, type: "cannon" },
      ],
      true,
    );
    expect(focused.phase).toBe("won");
    expect(focused.wavesCleared).toBe(TOTAL_WAVES);
    expect(focused.lives).toBeGreaterThan(0);

    const lazy = playPlan([
      { spot: 5, type: "archer" },
      { spot: 0, type: "archer" },
    ]);
    expect(lazy.phase).toBe("lost");
    expect(lazy.wavesCleared).toBeLessThan(TOTAL_WAVES);
  });

  it("a mixed poison build still wins while poison-only stacking falls short", () => {
    const mixed = playPlan(
      [
        { spot: 5, type: "archer" },
        { spot: 0, type: "archer" },
        { spot: 9, type: "frost" },
        { spot: 6, type: "poison" },
      ],
      true,
    );
    expect(mixed.phase).toBe("won");
    expect(mixed.lives).toBeGreaterThan(0);

    const poisonOnly = playPlan(
      [
        { spot: 5, type: "poison" },
        { spot: 0, type: "poison" },
        { spot: 9, type: "poison" },
        { spot: 6, type: "poison" },
      ],
      true,
    );
    expect(poisonOnly.phase).toBe("lost");
    expect(poisonOnly.wavesCleared).toBeLessThan(TOTAL_WAVES);
  });

  it("builds each tower type at its listed level-1 cost", () => {
    for (const type of TOWER_TYPES) {
      const state = createState();
      state.gold = 500;
      const cost = buildCost(type);
      expect(cost).toBe(TOWERS[type].levels[0].cost);
      expect(buildTower(state, 3, type).ok).toBe(true);
      expect(state.gold).toBe(500 - cost);
    }
  });
});
