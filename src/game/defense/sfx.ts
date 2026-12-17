// Tiny procedural WebAudio sound effects (no external audio assets).

interface Tone {
  freq: number;
  to?: number;
  duration: number;
  type?: OscillatorType;
  gain?: number;
  delay?: number;
}

const RECIPES: Record<string, Tone[]> = {
  shoot: [{ freq: 920, to: 660, duration: 0.06, type: "triangle", gain: 0.05 }],
  hit: [{ freq: 320, to: 260, duration: 0.035, type: "square", gain: 0.025 }],
  kill: [{ freq: 520, to: 820, duration: 0.12, type: "sine", gain: 0.07 }],
  boom: [{ freq: 150, to: 70, duration: 0.24, type: "sawtooth", gain: 0.07 }],
  frost: [{ freq: 1250, to: 900, duration: 0.12, type: "sine", gain: 0.04 }],
  // Short corrosive sputter for the poison tower; the tick is a tiny sizzle.
  poison: [
    { freq: 300, to: 130, duration: 0.14, type: "sawtooth", gain: 0.045 },
    { freq: 620, to: 340, duration: 0.09, type: "triangle", gain: 0.035, delay: 0.03 },
  ],
  poisonTick: [{ freq: 210, to: 170, duration: 0.05, type: "triangle", gain: 0.018 }],
  select: [{ freq: 620, duration: 0.05, type: "sine", gain: 0.04 }],
  build: [
    { freq: 440, duration: 0.09, type: "triangle", gain: 0.08 },
    { freq: 660, duration: 0.12, type: "triangle", gain: 0.08, delay: 0.07 },
  ],
  upgrade: [
    { freq: 523, duration: 0.09, type: "triangle", gain: 0.08 },
    { freq: 784, duration: 0.14, type: "triangle", gain: 0.08, delay: 0.08 },
  ],
  sell: [{ freq: 660, to: 440, duration: 0.16, type: "triangle", gain: 0.07 }],
  deny: [{ freq: 170, to: 140, duration: 0.12, type: "square", gain: 0.05 }],
  leak: [{ freq: 210, to: 110, duration: 0.26, type: "sawtooth", gain: 0.09 }],
  wave: [
    { freq: 392, duration: 0.12, type: "sine", gain: 0.08 },
    { freq: 523, duration: 0.18, type: "sine", gain: 0.08, delay: 0.11 },
  ],
  boss: [
    { freq: 110, to: 82, duration: 0.45, type: "sawtooth", gain: 0.1 },
    { freq: 165, to: 123, duration: 0.45, type: "sawtooth", gain: 0.06, delay: 0.05 },
  ],
  bossDown: [
    { freq: 165, duration: 0.14, type: "triangle", gain: 0.09 },
    { freq: 330, duration: 0.18, type: "triangle", gain: 0.09, delay: 0.12 },
    { freq: 660, duration: 0.26, type: "triangle", gain: 0.09, delay: 0.24 },
  ],
  reward: [
    { freq: 523, duration: 0.08, type: "sine", gain: 0.07 },
    { freq: 659, duration: 0.08, type: "sine", gain: 0.07, delay: 0.07 },
    { freq: 784, duration: 0.14, type: "sine", gain: 0.07, delay: 0.14 },
  ],
  win: [
    { freq: 523, duration: 0.12, type: "triangle", gain: 0.09 },
    { freq: 659, duration: 0.12, type: "triangle", gain: 0.09, delay: 0.12 },
    { freq: 784, duration: 0.14, type: "triangle", gain: 0.09, delay: 0.24 },
    { freq: 1047, duration: 0.34, type: "triangle", gain: 0.1, delay: 0.38 },
  ],
  lose: [
    { freq: 392, duration: 0.16, type: "sawtooth", gain: 0.07 },
    { freq: 311, duration: 0.18, type: "sawtooth", gain: 0.07, delay: 0.16 },
    { freq: 233, duration: 0.34, type: "sawtooth", gain: 0.07, delay: 0.34 },
  ],
};

const MIN_INTERVAL_MS: Record<string, number> = {
  shoot: 55,
  hit: 70,
  kill: 45,
  frost: 90,
  boom: 90,
  poison: 140,
  poisonTick: 180,
};

export class Sfx {
  private ctx: AudioContext | undefined;
  private muted = false;
  private lastPlayed = new Map<string, number>();

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  isMuted() {
    return this.muted;
  }

  /** Resume the audio context after a user gesture. */
  unlock() {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  }

  private ensureContext(): AudioContext | undefined {
    if (typeof window === "undefined") return undefined;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return undefined;
      try {
        this.ctx = new Ctor();
      } catch {
        return undefined;
      }
    }
    return this.ctx;
  }

  play(name: string) {
    if (this.muted) return;
    const recipe = RECIPES[name];
    if (!recipe) return;
    const now = performance.now();
    const gap = MIN_INTERVAL_MS[name] ?? 40;
    if (now - (this.lastPlayed.get(name) ?? -1e9) < gap) return;
    this.lastPlayed.set(name, now);
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
      return;
    }
    const base = ctx.currentTime + 0.01;
    for (const tone of recipe) {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = base + (tone.delay ?? 0);
        const end = start + tone.duration;
        osc.type = tone.type ?? "sine";
        osc.frequency.setValueAtTime(tone.freq, start);
        if (tone.to !== undefined) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, tone.to), end);
        }
        const peak = tone.gain ?? 0.06;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start);
        osc.stop(end + 0.02);
      } catch {
        // Audio is purely decorative; ignore failures.
      }
    }
  }
}
