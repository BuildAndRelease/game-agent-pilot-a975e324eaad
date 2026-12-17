import type { GameSaveData } from "../../platform/types";

export const STARS_PER_RUN = 6;

export function shanghaiDateKey(now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
}

function emptyDaily(now = Date.now()) {
  return {
    period_date: shanghaiDateKey(now),
    participated: false,
    completed_runs: 0,
    play_seconds: 0,
    primary_progress: 0,
  };
}

export function createEmptyProgress(now = Date.now()): GameSaveData {
  return {
    state: { completed_runs: 0, total_stars: 0 },
    leaderboard: { eligible: true, value: 0, secondary_value: 0, achieved_at: "" },
    stats: { finished_run_count: 0, finished_duration_ms: 0 },
    last_run: {
      completed: false,
      value: 0,
      secondary_value: 0,
      achieved_at: "",
    },
    daily: emptyDaily(now),
  };
}

export function applyFinishedRun(
  current: GameSaveData,
  durationMS: number,
  now = Date.now(),
): GameSaveData {
  const duration = Math.max(0, Math.round(Number.isFinite(durationMS) ? durationMS : 0));
  const completed = current.state.completed_runs + 1;
  const score = STARS_PER_RUN;
  const newBest = score > current.leaderboard.value;
  const completedAt = new Date(now).toISOString();
  const daily =
    current.daily.period_date === shanghaiDateKey(now)
      ? current.daily
      : emptyDaily(now);
  return {
    state: {
      completed_runs: completed,
      total_stars: current.state.total_stars + STARS_PER_RUN,
    },
    leaderboard: {
      eligible: true,
      value: Math.max(current.leaderboard.value, score),
      secondary_value: newBest
        ? duration
        : current.leaderboard.secondary_value,
      achieved_at: newBest
        ? completedAt
        : current.leaderboard.achieved_at,
    },
    stats: {
      finished_run_count: current.stats.finished_run_count + 1,
      finished_duration_ms: current.stats.finished_duration_ms + duration,
    },
    last_run: {
      completed: true,
      value: score,
      secondary_value: duration,
      achieved_at: completedAt,
    },
    daily: {
      period_date: daily.period_date,
      participated: true,
      completed_runs: daily.completed_runs + 1,
      play_seconds: daily.play_seconds + Math.ceil(duration / 1000),
      primary_progress: daily.primary_progress + score,
    },
  };
}

export function averageRunSeconds(data: GameSaveData): number | null {
  if (data.stats.finished_run_count === 0) return null;
  return data.stats.finished_duration_ms / data.stats.finished_run_count / 1000;
}
