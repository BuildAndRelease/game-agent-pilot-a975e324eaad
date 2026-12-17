import { describe, expect, it } from "vitest";
import {
  applyFinishedRun,
  averageRunSeconds,
  createEmptyProgress,
} from "../src/game/domain/progress";

describe("tower defense progress rules", () => {
  it("starts with a zero best score and no runs", () => {
    const empty = createEmptyProgress(Date.parse("2026-12-09T01:00:00Z"));
    expect(empty.leaderboard.value).toBe(0);
    expect(empty.leaderboard.eligible).toBe(true);
    expect(empty.state).toEqual({ completed_runs: 0, total_score: 0 });
    expect(empty.daily.period_date).toBe("2026-12-09");
  });

  it("keeps the highest score as leaderboard value and its clear time as secondary value", () => {
    const first = applyFinishedRun(
      createEmptyProgress(),
      { score: 1850, durationMS: 420_000, kills: 96, won: true },
      Date.parse("2026-12-09T01:00:00Z"),
    );
    expect(first.leaderboard).toEqual({
      eligible: true,
      value: 1850,
      secondary_value: 420_000,
      achieved_at: "2026-12-09T01:00:00.000Z",
    });
    expect(first.state).toEqual({ completed_runs: 1, total_score: 1850 });

    const lower = applyFinishedRun(
      first,
      { score: 900, durationMS: 180_000, kills: 30, won: false },
      Date.parse("2026-12-09T02:00:00Z"),
    );
    expect(lower.leaderboard.value).toBe(1850);
    expect(lower.leaderboard.secondary_value).toBe(420_000);
    expect(lower.leaderboard.achieved_at).toBe("2026-12-09T01:00:00.000Z");
    expect(lower.last_run).toEqual({
      completed: true,
      value: 900,
      secondary_value: 180_000,
      achieved_at: "2026-12-09T02:00:00.000Z",
    });
    expect(lower.state).toEqual({ completed_runs: 2, total_score: 2750 });
    expect(lower.stats).toEqual({
      finished_run_count: 2,
      finished_duration_ms: 600_000,
    });
    expect(averageRunSeconds(lower)).toBe(300);
  });

  it("uses a faster clear time when the best score is tied", () => {
    const first = applyFinishedRun(
      createEmptyProgress(),
      { score: 1850, durationMS: 420_000, kills: 96, won: true },
      Date.parse("2026-12-09T01:00:00Z"),
    );
    const faster = applyFinishedRun(
      first,
      { score: 1850, durationMS: 300_000, kills: 96, won: true },
      Date.parse("2026-12-09T02:00:00Z"),
    );
    expect(faster.leaderboard.value).toBe(1850);
    expect(faster.leaderboard.secondary_value).toBe(300_000);
    expect(faster.leaderboard.achieved_at).toBe("2026-12-09T02:00:00.000Z");

    const slower = applyFinishedRun(
      faster,
      { score: 1850, durationMS: 380_000, kills: 96, won: true },
      Date.parse("2026-12-09T03:00:00Z"),
    );
    expect(slower.leaderboard.secondary_value).toBe(300_000);
    expect(slower.leaderboard.achieved_at).toBe("2026-12-09T02:00:00.000Z");
    expect(slower.last_run.secondary_value).toBe(380_000);
  });

  it("tracks daily participation, play seconds and kills, resetting on the next Shanghai day", () => {
    const first = applyFinishedRun(
      createEmptyProgress(Date.parse("2026-12-08T01:00:00Z")),
      { score: 1200, durationMS: 12_500, kills: 42 },
      Date.parse("2026-12-08T01:00:00Z"),
    );
    expect(first.daily).toEqual({
      period_date: "2026-12-08",
      participated: true,
      completed_runs: 1,
      play_seconds: 13,
      primary_progress: 42,
    });
    const nextDay = applyFinishedRun(
      first,
      { score: 500, durationMS: 4_000, kills: 12 },
      Date.parse("2026-12-09T01:00:00Z"),
    );
    expect(nextDay.daily).toEqual({
      period_date: "2026-12-09",
      participated: true,
      completed_runs: 1,
      play_seconds: 4,
      primary_progress: 12,
    });
    expect(nextDay.leaderboard.value).toBe(1200);
  });

  it("does not mutate the previous snapshot", () => {
    const current = createEmptyProgress();
    const next = applyFinishedRun(current, { score: 700, durationMS: 60_000, kills: 20 });
    expect(current.state.completed_runs).toBe(0);
    expect(current.leaderboard.value).toBe(0);
    expect(next.state.completed_runs).toBe(1);
  });
});
