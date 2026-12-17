import { TOTAL_WAVES } from "./config";

export const SCORE_PER_WAVE = 100;
export const SCORE_PER_LIFE = 20;
export const SCORE_PER_GOLD = 2;

export interface RunSummary {
  won: boolean;
  wavesCleared: number;
  lives: number;
  gold: number;
  kills: number;
  durationMS: number;
}

export interface ScoreBreakdown {
  waveScore: number;
  lifeScore: number;
  goldScore: number;
  total: number;
}

/**
 * Final score = cleared-wave score + remaining-life score + remaining-gold score.
 * Cleared waves are capped at TOTAL_WAVES; negative values are floored at zero.
 */
export function computeScore(run: {
  wavesCleared: number;
  lives: number;
  gold: number;
}): ScoreBreakdown {
  const waves = Math.min(TOTAL_WAVES, Math.max(0, Math.floor(run.wavesCleared)));
  const lives = Math.max(0, Math.floor(run.lives));
  const gold = Math.max(0, Math.floor(run.gold));
  const waveScore = waves * SCORE_PER_WAVE;
  const lifeScore = lives * SCORE_PER_LIFE;
  const goldScore = gold * SCORE_PER_GOLD;
  return {
    waveScore,
    lifeScore,
    goldScore,
    total: waveScore + lifeScore + goldScore,
  };
}
