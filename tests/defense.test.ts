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
  plan: Array<{ spot: number; type: "archer" | "cannon" | "frost" }>,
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

  it("provides three tower types with three levels each and rising stats", () => {
    expect(TOWER_TYPES).toHaveLength(3);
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
