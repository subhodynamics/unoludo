/**
 * Expressive Web Audio tabletop synthesizer for cards, pawns, and room callouts.
 * Uses a master DynamicsCompressor headroom limiter, layered brass/bell harmonics,
 * and subtle pitch jitter on repeated micro-interactions so every event feels clear
 * and musical without clipping.
 */

const SOUND_KEY = 'fourfold_sound_v1';

let audioCtx: AudioContext | null = null;
let masterBus: GainNode | null = null;
let mutedState: boolean = (() => {
  try {
    return localStorage.getItem(SOUND_KEY) === 'muted';
  } catch {
    return false;
  }
})();

function getOutputNode(): { ctx: AudioContext; out: AudioNode } | null {
  if (mutedState || typeof window === 'undefined') return null;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) {
      audioCtx = new Ctor();
      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 14;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.18;

      const gain = audioCtx.createGain();
      gain.gain.value = 1.15;

      gain.connect(compressor);
      compressor.connect(audioCtx.destination);
      masterBus = gain;
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return masterBus ? { ctx: audioCtx, out: masterBus } : null;
  } catch {
    return null;
  }
}

function jitterFreq(baseHz: number, ratio = 0.055): number {
  const delta = (Math.random() * 2 - 1) * ratio;
  return Math.max(40, baseHz * (1 + delta));
}

interface SynthOpts {
  freq: number;
  durationSec: number;
  type?: OscillatorType;
  gainPeak?: number;
  attackSec?: number;
  sustainAt?: number;
  endFreq?: number;
  delaySec?: number;
  detuneCents?: number;
  filterStartHz?: number;
  filterEndHz?: number;
}

function playSynthVoice(opts: SynthOpts): void {
  const audio = getOutputNode();
  if (!audio) return;
  try {
    const { ctx, out } = audio;
    const {
      freq,
      durationSec,
      type = 'sine',
      gainPeak = 0.14,
      attackSec = 0.012,
      sustainAt = 0.48,
      endFreq,
      delaySec = 0,
      detuneCents = 0,
      filterStartHz,
      filterEndHz,
    } = opts;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (detuneCents) {
      osc.detune.setValueAtTime(detuneCents, now);
    }
    if (endFreq && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + durationSec);
    }

    const peakTime = now + Math.min(attackSec, durationSec * 0.35);
    const decayTime = now + Math.min(durationSec * 0.65, Math.max(peakTime - now + 0.04, durationSec * 0.4));
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), peakTime);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak * sustainAt), decayTime);
    env.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    if (filterStartHz && filterStartHz > 0) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 1.4;
      filter.frequency.setValueAtTime(filterStartHz, now);
      if (filterEndHz && filterEndHz > 0) {
        filter.frequency.exponentialRampToValueAtTime(filterEndHz, now + durationSec);
      }
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(out);
    osc.start(now);
    osc.stop(now + durationSec + 0.03);
  } catch {
    // Ignore audio context autoplay/permission blocks
  }
}

export function isSoundMuted(): boolean {
  return mutedState;
}

export function setSoundMuted(muted: boolean): void {
  mutedState = muted;
  try {
    localStorage.setItem(SOUND_KEY, muted ? 'muted' : 'on');
  } catch {
    // Ignore storage errors
  }
}

export function playCardSnap(): void {
  const f = jitterFreq(340, 0.06);
  playSynthVoice({ freq: f, endFreq: f * 0.52, durationSec: 0.075, type: 'triangle', gainPeak: 0.11, sustainAt: 0.25 });
}

export function playCardDraw(): void {
  const f = jitterFreq(245, 0.06);
  playSynthVoice({ freq: f, endFreq: f * 1.48, durationSec: 0.095, type: 'sine', gainPeak: 0.09, sustainAt: 0.35 });
}

export function playPieceMove(): void {
  const f = jitterFreq(195, 0.06);
  playSynthVoice({ freq: f, endFreq: f * 0.64, durationSec: 0.09, type: 'triangle', gainPeak: 0.12, sustainAt: 0.3 });
}

export function playPieceHit(): void {
  playSynthVoice({
    freq: jitterFreq(280, 0.04),
    endFreq: 105,
    durationSec: 0.14,
    type: 'sawtooth',
    gainPeak: 0.13,
    filterStartHz: 1400,
    filterEndHz: 320,
  });
  playSynthVoice({
    freq: jitterFreq(150, 0.04),
    endFreq: 72,
    durationSec: 0.18,
    type: 'triangle',
    gainPeak: 0.16,
    delaySec: 0.03,
  });
}

export function playYourTurnChime(): void {
  // Warm bell two-note pickup
  playSynthVoice({ freq: 523.25, durationSec: 0.18, type: 'triangle', gainPeak: 0.12, sustainAt: 0.45, delaySec: 0 });
  playSynthVoice({ freq: 1046.5, durationSec: 0.14, type: 'sine', gainPeak: 0.05, sustainAt: 0.3, delaySec: 0 });
  playSynthVoice({ freq: 783.99, durationSec: 0.26, type: 'triangle', gainPeak: 0.14, sustainAt: 0.52, delaySec: 0.09 });
  playSynthVoice({ freq: 1567.98, durationSec: 0.22, type: 'sine', gainPeak: 0.06, sustainAt: 0.35, delaySec: 0.09 });
}

export function playUnoCallSound(): void {
  // Bold 2-beat celebration horn + sparkling stadium triad ("U-NO!")
  playSynthVoice({
    freq: 392.0,
    endFreq: 493.88,
    durationSec: 0.11,
    type: 'sawtooth',
    gainPeak: 0.14,
    sustainAt: 0.7,
    filterStartHz: 2200,
    filterEndHz: 2600,
    delaySec: 0,
  });
  playSynthVoice({
    freq: 783.99,
    durationSec: 0.11,
    type: 'triangle',
    gainPeak: 0.12,
    delaySec: 0,
  });

  // Main sustained celebratory triad C5 + E5 + G5 + C6 shimmer
  const chord = [523.25, 659.25, 783.99, 1046.5];
  chord.forEach((hz, i) => {
    playSynthVoice({
      freq: hz,
      durationSec: 0.44,
      type: i < 2 ? 'sawtooth' : 'triangle',
      gainPeak: i === 3 ? 0.13 : 0.11,
      attackSec: 0.014,
      sustainAt: 0.62,
      detuneCents: i % 2 === 0 ? -7 : 7,
      filterStartHz: i < 2 ? 2400 : undefined,
      filterEndHz: i < 2 ? 1200 : undefined,
      delaySec: 0.09,
    });
  });
}

export function playCaughtSound(): void {
  // Unmistakable descending buzzer alarm + sub drop
  const hits: Array<[number, number, number, number]> = [
    [415.3, 392.0, 0.15, 0],
    [329.63, 293.66, 0.16, 0.13],
    [246.94, 155.56, 0.36, 0.26],
  ];
  for (const [start, end, dur, delay] of hits) {
    playSynthVoice({
      freq: start,
      endFreq: end,
      durationSec: dur,
      type: 'sawtooth',
      gainPeak: 0.15,
      sustainAt: 0.68,
      detuneCents: -8,
      filterStartHz: 1900,
      filterEndHz: 520,
      delaySec: delay,
    });
    playSynthVoice({
      freq: start * 0.5,
      endFreq: end * 0.5,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.15,
      sustainAt: 0.65,
      delaySec: delay,
    });
  }
}

export function playHandClearSound(): void {
  // Rising sparkly arpeggio with bell shimmer
  const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
  notes.forEach((hz, idx) => {
    const delay = idx * 0.065;
    playSynthVoice({
      freq: hz,
      durationSec: idx === notes.length - 1 ? 0.45 : 0.19,
      type: 'triangle',
      gainPeak: 0.14,
      sustainAt: 0.58,
      delaySec: delay,
    });
    playSynthVoice({
      freq: hz * 2,
      durationSec: idx === notes.length - 1 ? 0.38 : 0.14,
      type: 'sine',
      gainPeak: 0.06,
      sustainAt: 0.4,
      delaySec: delay,
    });
  });
}

export function playOverloadSound(): void {
  // Heavy double warning rumble + dissonant drop
  playSynthVoice({
    freq: 196,
    endFreq: 116,
    durationSec: 0.18,
    type: 'sawtooth',
    gainPeak: 0.15,
    sustainAt: 0.65,
    filterStartHz: 950,
    filterEndHz: 260,
    delaySec: 0,
  });
  playSynthVoice({
    freq: 155,
    endFreq: 82,
    durationSec: 0.28,
    type: 'sawtooth',
    gainPeak: 0.16,
    sustainAt: 0.7,
    filterStartHz: 850,
    filterEndHz: 210,
    delaySec: 0.14,
  });
  playSynthVoice({
    freq: 98,
    endFreq: 65,
    durationSec: 0.3,
    type: 'triangle',
    gainPeak: 0.18,
    delaySec: 0.14,
  });
}

export function playStackAlertSound(): void {
  // Tense ascending power sting (+2 / +4 chain)
  playSynthVoice({
    freq: 440,
    endFreq: 554.37,
    durationSec: 0.12,
    type: 'sawtooth',
    gainPeak: 0.12,
    filterStartHz: 2200,
    filterEndHz: 1500,
    delaySec: 0,
  });
  playSynthVoice({
    freq: 587.33,
    endFreq: 739.99,
    durationSec: 0.22,
    type: 'triangle',
    gainPeak: 0.15,
    sustainAt: 0.55,
    delaySec: 0.08,
  });
}

export function playPingSound(): void {
  // Crisp two-ring crystal table bell ("Ding-Ding!")
  const taps = [0, 0.14];
  for (const d of taps) {
    playSynthVoice({
      freq: 880,
      durationSec: 0.34,
      type: 'sine',
      gainPeak: 0.16,
      attackSec: 0.006,
      sustainAt: 0.42,
      delaySec: d,
    });
    playSynthVoice({
      freq: 1760,
      durationSec: 0.26,
      type: 'triangle',
      gainPeak: 0.075,
      attackSec: 0.006,
      sustainAt: 0.3,
      delaySec: d,
    });
    playSynthVoice({
      freq: 1318.51,
      durationSec: 0.28,
      type: 'sine',
      gainPeak: 0.08,
      attackSec: 0.006,
      sustainAt: 0.35,
      delaySec: d,
    });
  }
}

export function playChatPopSound(): void {
  playSynthVoice({
    freq: jitterFreq(460, 0.05),
    endFreq: 690,
    durationSec: 0.085,
    type: 'sine',
    gainPeak: 0.075,
    sustainAt: 0.3,
  });
}

export function playWinFanfare(): void {
  const melody: Array<[number, number, number]> = [
    [523.25, 0.13, 0],
    [659.25, 0.13, 0.11],
    [783.99, 0.15, 0.22],
    [1046.5, 0.58, 0.34],
  ];
  for (const [hz, dur, d] of melody) {
    playSynthVoice({
      freq: hz,
      durationSec: dur,
      type: 'sawtooth',
      gainPeak: 0.13,
      sustainAt: 0.65,
      filterStartHz: 2500,
      filterEndHz: 1400,
      delaySec: d,
    });
    playSynthVoice({
      freq: hz,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.14,
      sustainAt: 0.62,
      delaySec: d,
    });
  }
  // Victory chord harmony on final hit
  [659.25, 783.99, 1318.51].forEach((hz) => {
    playSynthVoice({
      freq: hz,
      durationSec: 0.56,
      type: 'triangle',
      gainPeak: 0.09,
      sustainAt: 0.6,
      delaySec: 0.34,
    });
  });
}
