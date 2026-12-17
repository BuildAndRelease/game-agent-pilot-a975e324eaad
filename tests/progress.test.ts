import { describe, expect, it } from "vitest";
import {
  applyFinishedRun,
  averageRunSeconds,
  createEmptyProgress,
} from "../src/game/domain/progress";

describe("progress rules", () => {
  it("increments completed runs and keeps the best score monotonic", () => {
    const first = applyFinishedRun(createEmptyProgress(), 12_500);
    const second = applyFinishedRun(first, 8_000);
    expect(first.leaderboard.value).toBe(6);
    expect(second.leaderboard.value).toBe(6);
    expect(second.state.completed_runs).toBe(2);
    expect(second.state.total_stars).toBe(12);
    expect(second.stats.finished_run_count).toBe(2);
    expect(second.stats.finished_duration_ms).toBe(20_500);
    expect(second.last_run).toEqual({
      completed: true,
      value: 6,
      secondary_value: 8_000,
      achieved_at: expect.any(String),
    });
    expect(averageRunSeconds(second)).toBe(10.25);
  });

  it("records the latest completed run even when it does not beat the lifetime best", () => {
    const current = createEmptyProgress(Date.parse("2026-12-09T01:00:00Z"));
    current.leaderboard = {
      eligible: true,
      value: 1900,
      secondary_value: 50,
      achieved_at: "2026-12-08T01:00:00Z",
    };
    const next = applyFinishedRun(current, 8_000, Date.parse("2026-12-09T02:00:00Z"));
    expect(next.leaderboard.value).toBe(1900);
    expect(next.last_run).toEqual({
      completed: true,
      value: 6,
      secondary_value: 8_000,
      achieved_at: "2026-12-09T02:00:00.000Z",
    });
  });

  it("tracks daily activity and resets on the next Shanghai day", () => {
    const first = applyFinishedRun(createEmptyProgress(Date.parse("2026-12-08T01:00:00Z")), 12_500, Date.parse("2026-12-08T01:00:00Z"));
    expect(first.daily).toEqual({
      period_date: "2026-12-08",
      participated: true,
      completed_runs: 1,
      play_seconds: 13,
      primary_progress: 6,
    });
    const nextDay = applyFinishedRun(first, 4_000, Date.parse("2026-12-09T01:00:00Z"));
    expect(nextDay.daily).toEqual({
      period_date: "2026-12-09",
      participated: true,
      completed_runs: 1,
      play_seconds: 4,
      primary_progress: 6,
    });
  });

  it("does not mutate the previous snapshot", () => {
    const current = createEmptyProgress();
    const next = applyFinishedRun(current, 4_000);
    expect(current.state.completed_runs).toBe(0);
    expect(next.state.completed_runs).toBe(1);
  });
});
