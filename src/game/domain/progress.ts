import type { GameSaveData } from "../../platform/types";

/** Result of one finished tower-defense run, as fed into the progress model. */
export interface FinishedRunInput {
  /** Final score = wave score + life score + gold score. */
  score: number;
  /** Active play time of the run in milliseconds (used as tie-breaker, lower is better). */
  durationMS: number;
  /** Enemies defeated during the run (daily progress). */
  kills: number;
  /** Whether the run ended with a victory. Recorded for display only. */
  won?: boolean;
}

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
    state: { completed_runs: 0, total_score: 0 },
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

function safeInt(value: number, fallback = 0): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
}

/**
 * Apply one finished tower-defense run:
 * - leaderboard.value keeps the lifetime best score (0 when never played);
 * - leaderboard.secondary_value keeps the clear time for that best score;
 * - state.total_score accumulates scores, daily tracks participation, play time and kills.
 */
export function applyFinishedRun(
  current: GameSaveData,
  run: FinishedRunInput,
  now = Date.now(),
): GameSaveData {
  const score = Math.min(1_000_000, safeInt(run.score));
  const duration = safeInt(run.durationMS);
  const kills = safeInt(run.kills);
  const completedAt = new Date(now).toISOString();
  const daily =
    current.daily.period_date === shanghaiDateKey(now)
      ? current.daily
      : emptyDaily(now);

  const previous = current.leaderboard;
  const hasRecord = previous.achieved_at !== "" && previous.value > 0;
  const isBetter =
    score > previous.value ||
    (score === previous.value &&
      score > 0 &&
      (!hasRecord || duration < previous.secondary_value));

  return {
    state: {
      completed_runs: current.state.completed_runs + 1,
      total_score: current.state.total_score + score,
    },
    leaderboard: {
      eligible: true,
      value: isBetter ? score : previous.value,
      secondary_value: isBetter ? duration : previous.secondary_value,
      achieved_at: isBetter ? completedAt : previous.achieved_at,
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
      primary_progress: daily.primary_progress + kills,
    },
  };
}

export function averageRunSeconds(data: GameSaveData): number | null {
  if (data.stats.finished_run_count === 0) return null;
  return data.stats.finished_duration_ms / data.stats.finished_run_count / 1000;
}
