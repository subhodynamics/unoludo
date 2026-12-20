/**
 * Lightweight Web Audio tabletop sound engine:
 * - Mixer buses: Master (DynamicsCompressor limiter) <- [SFXBus, CalloutBus, UIBus]
 * - Shared lightweight DelayNode room echo attached once to CalloutBus (no heavy ConvolverNode FFT)
 * - Active voice cap + background-tab guard so audio never steals UI frame budget on mobile
 * - Squared volume slider mapping (gain = v * v) + true mute at 0
 */

const SOUND_KEY = 'fourfold_sound_v1';
const VOLUME_KEY = 'fourfold_volume_v1';
const MAX_ACTIVE_VOICES = 8;

export type SoundBus = 'sfx' | 'callout' | 'ui';

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let sfxBus: GainNode | null = null;
let calloutBus: GainNode | null = null;
let uiBus: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let duckTimer: number | null = null;
let unlockBound = false;
let activeVoices = 0;

let mutedState: boolean = (() => {
  try {
    return localStorage.getItem(SOUND_KEY) === 'muted';
  } catch {
    return false;
  }
})();

let volumeState: number = (() => {
  try {
    const raw = parseFloat(localStorage.getItem(VOLUME_KEY) || '');
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.85;
  } catch {
    return 0.85;
  }
})();

function computeMasterLinearGain(): number {
  if (mutedState || volumeState <= 0) return 0.0001;
  return volumeState * volumeState * 1.15;
}

function bindAutoUnlock(): void {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    if (!audioCtx || document.hidden) return;
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!audioCtx) return;
    if (document.hidden && audioCtx.state === 'running') {
      void audioCtx.suspend();
    } else if (!document.hidden && audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
  });
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    // Tiny 80ms buffer reused across all paper/percussion transients
    const len = Math.floor(ctx.sampleRate * 0.08);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }
  return noiseBuffer;
}

function ensureAudioGraph(): {
  ctx: AudioContext;
  sfx: GainNode;
  callout: GainNode;
  ui: GainNode;
} | null {
  if (
    mutedState ||
    volumeState <= 0 ||
    typeof window === 'undefined' ||
    (typeof document !== 'undefined' && document.hidden)
  ) {
    return null;
  }
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;

    bindAutoUnlock();

    if (!audioCtx) {
      audioCtx = new Ctor();

      const limiter = audioCtx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 12;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.16;

      masterGain = audioCtx.createGain();
      masterGain.gain.value = computeMasterLinearGain();
      masterGain.connect(limiter);
      limiter.connect(audioCtx.destination);

      sfxBus = audioCtx.createGain();
      sfxBus.gain.value = 1.0;
      sfxBus.connect(masterGain);

      calloutBus = audioCtx.createGain();
      calloutBus.gain.value = 1.08;
      calloutBus.connect(masterGain);

      // Single ultra-light slapback echo on CalloutBus (zero per-voice reverb nodes / FFT)
      const echoDelay = audioCtx.createDelay(0.2);
      echoDelay.delayTime.value = 0.048;
      const echoFilter = audioCtx.createBiquadFilter();
      echoFilter.type = 'lowpass';
      echoFilter.frequency.value = 2400;
      const echoGain = audioCtx.createGain();
      echoGain.gain.value = 0.18;
      calloutBus.connect(echoDelay);
      echoDelay.connect(echoFilter);
      echoFilter.connect(echoGain);
      echoGain.connect(masterGain);

      uiBus = audioCtx.createGain();
      uiBus.gain.value = 0.88;
      uiBus.connect(masterGain);
    }

    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    if (!sfxBus || !calloutBus || !uiBus) return null;
    return { ctx: audioCtx, sfx: sfxBus, callout: calloutBus, ui: uiBus };
  } catch {
    return null;
  }
}

function getBusNode(bus: SoundBus): { ctx: AudioContext; out: GainNode } | null {
  const graph = ensureAudioGraph();
  if (!graph) return null;
  const out = bus === 'callout' ? graph.callout : bus === 'ui' ? graph.ui : graph.sfx;
  return { ctx: graph.ctx, out };
}

function duckSfxForCallout(durationMs = 420): void {
  if (!audioCtx || !sfxBus) return;
  try {
    const now = audioCtx.currentTime;
    sfxBus.gain.cancelScheduledValues(now);
    sfxBus.gain.setTargetAtTime(0.5, now, 0.015);
    if (duckTimer !== null) window.clearTimeout(duckTimer);
    duckTimer = window.setTimeout(() => {
      if (audioCtx && sfxBus) {
        sfxBus.gain.setTargetAtTime(1.0, audioCtx.currentTime, 0.09);
      }
      duckTimer = null;
    }, durationMs);
  } catch {
    // Ignore audio scheduling errors
  }
}

function jitterFreq(baseHz: number, ratio = 0.06): number {
  return Math.max(40, baseHz * (1 + (Math.random() * 2 - 1) * ratio));
}

function jitterGain(baseGain: number, ratio = 0.12): number {
  return Math.max(0.002, baseGain * (1 + (Math.random() * 2 - 1) * ratio));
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
  bus?: SoundBus;
}

function playSynthVoice(opts: SynthOpts): void {
  if (activeVoices >= MAX_ACTIVE_VOICES) return;
  const bus = opts.bus || 'sfx';
  const node = getBusNode(bus);
  if (!node) return;
  try {
    const { ctx, out } = node;
    const {
      freq,
      durationSec,
      type = 'sine',
      gainPeak = 0.14,
      attackSec = 0.01,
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

    const peakTime = now + Math.min(attackSec, durationSec * 0.32);
    const decayTime =
      now + Math.min(durationSec * 0.65, Math.max(peakTime - now + 0.035, durationSec * 0.38));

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
    activeVoices += 1;
    osc.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
    };
    osc.start(now);
    osc.stop(now + durationSec + 0.03);
  } catch {
    // Ignore Web Audio blocks
  }
}

interface NoiseOpts {
  durationSec: number;
  filterType?: BiquadFilterType;
  freqStart: number;
  freqEnd?: number;
  q?: number;
  gainPeak?: number;
  bus?: SoundBus;
}

function playNoiseBurst(opts: NoiseOpts): void {
  if (activeVoices >= MAX_ACTIVE_VOICES) return;
  const node = getBusNode(opts.bus || 'sfx');
  if (!node) return;
  try {
    const { ctx, out } = node;
    const now = ctx.currentTime;
    const dur = Math.min(0.08, opts.durationSec);
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'bandpass';
    filter.Q.value = opts.q ?? 1.6;
    filter.frequency.setValueAtTime(opts.freqStart, now);
    if (opts.freqEnd && opts.freqEnd > 0) {
      filter.frequency.exponentialRampToValueAtTime(opts.freqEnd, now + dur);
    }

    const env = ctx.createGain();
    const peak = opts.gainPeak ?? 0.14;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + Math.min(0.007, dur * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(out);

    activeVoices += 1;
    src.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
    };
    src.start(now);
    src.stop(now + dur + 0.015);
  } catch {
    // Ignore audio errors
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
  if (audioCtx && masterGain) {
    masterGain.gain.setTargetAtTime(computeMasterLinearGain(), audioCtx.currentTime, 0.02);
  }
}

export function getSoundVolume(): number {
  return volumeState;
}

export function setSoundVolume(vol01: number): void {
  volumeState = Math.max(0, Math.min(1, vol01));
  if (volumeState > 0 && mutedState) {
    mutedState = false;
    try {
      localStorage.setItem(SOUND_KEY, 'on');
    } catch {
      // Ignore
    }
  }
  try {
    localStorage.setItem(VOLUME_KEY, String(volumeState));
  } catch {
    // Ignore storage errors
  }
  if (audioCtx && masterGain) {
    masterGain.gain.setTargetAtTime(computeMasterLinearGain(), audioCtx.currentTime, 0.02);
  }
}

/** Crisp tactile card snap onto discard pile */
export function playCardSnap(): void {
  const f = jitterFreq(220, 0.07);
  playNoiseBurst({
    durationSec: 0.036,
    filterType: 'bandpass',
    freqStart: jitterFreq(2600, 0.09),
    freqEnd: 1300,
    q: 1.4,
    gainPeak: jitterGain(0.18, 0.1),
  });
  playSynthVoice({
    freq: f,
    endFreq: f * 0.45,
    durationSec: 0.055,
    type: 'triangle',
    gainPeak: jitterGain(0.13, 0.1),
    attackSec: 0.004,
    sustainAt: 0.25,
  });
}

/** Soft paper slide from deck */
export function playCardDraw(): void {
  playNoiseBurst({
    durationSec: 0.072,
    filterType: 'bandpass',
    freqStart: jitterFreq(1200, 0.08),
    freqEnd: 2900,
    q: 1.1,
    gainPeak: jitterGain(0.14, 0.1),
  });
  playSynthVoice({
    freq: jitterFreq(280, 0.06),
    endFreq: 420,
    durationSec: 0.065,
    type: 'sine',
    gainPeak: jitterGain(0.065, 0.1),
    attackSec: 0.008,
    sustainAt: 0.35,
  });
}

/** Resonant wooden Ludo piece placement knock */
export function playPieceMove(): void {
  const low = jitterFreq(195, 0.07);
  const knock = jitterFreq(620, 0.07);
  playSynthVoice({
    freq: low,
    endFreq: low * 0.56,
    durationSec: 0.075,
    type: 'triangle',
    gainPeak: jitterGain(0.15, 0.1),
    attackSec: 0.003,
    sustainAt: 0.28,
  });
  playSynthVoice({
    freq: knock,
    endFreq: knock * 0.68,
    durationSec: 0.042,
    type: 'sine',
    gainPeak: jitterGain(0.08, 0.1),
    attackSec: 0.003,
    sustainAt: 0.22,
  });
}

/** Uplifting cue when bringing a piece out of base or reaching Finish */
export function playPieceReward(): void {
  playSynthVoice({
    freq: 523.25,
    durationSec: 0.13,
    type: 'triangle',
    gainPeak: 0.12,
    attackSec: 0.006,
    sustainAt: 0.5,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 659.25,
    durationSec: 0.15,
    type: 'triangle',
    gainPeak: 0.13,
    attackSec: 0.006,
    sustainAt: 0.52,
    delaySec: 0.065,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 783.99,
    durationSec: 0.24,
    type: 'sine',
    gainPeak: 0.14,
    attackSec: 0.006,
    sustainAt: 0.55,
    delaySec: 0.13,
    bus: 'callout',
  });
}

/** Solid pawn collision / knockback hit */
export function playPieceHit(): void {
  duckSfxForCallout(260);
  playNoiseBurst({
    durationSec: 0.055,
    filterType: 'bandpass',
    freqStart: jitterFreq(1450, 0.08),
    freqEnd: 480,
    q: 1.4,
    gainPeak: 0.24,
  });
  playSynthVoice({
    freq: jitterFreq(310, 0.05),
    endFreq: 95,
    durationSec: 0.14,
    type: 'sawtooth',
    gainPeak: 0.16,
    attackSec: 0.004,
    filterStartHz: 1700,
    filterEndHz: 280,
  });
  playSynthVoice({
    freq: jitterFreq(140, 0.05),
    endFreq: 58,
    durationSec: 0.2,
    type: 'triangle',
    gainPeak: 0.2,
    attackSec: 0.004,
    sustainAt: 0.35,
    delaySec: 0.025,
  });
}

/** Warm marimba-bell pickup notifying your turn */
export function playYourTurnChime(): void {
  playSynthVoice({
    freq: 587.33,
    durationSec: 0.18,
    type: 'triangle',
    gainPeak: 0.13,
    attackSec: 0.007,
    sustainAt: 0.48,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 880.0,
    durationSec: 0.28,
    type: 'triangle',
    gainPeak: 0.14,
    attackSec: 0.007,
    sustainAt: 0.5,
    delaySec: 0.085,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 1760.0,
    durationSec: 0.2,
    type: 'sine',
    gainPeak: 0.045,
    attackSec: 0.007,
    sustainAt: 0.32,
    delaySec: 0.085,
    bus: 'callout',
  });
}

/** Bold celebratory brass-chime fanfare when UNO! is armed/called */
export function playUnoCallSound(): void {
  duckSfxForCallout(500);
  playSynthVoice({
    freq: 392.0,
    endFreq: 523.25,
    durationSec: 0.1,
    type: 'sawtooth',
    gainPeak: 0.14,
    attackSec: 0.008,
    sustainAt: 0.72,
    filterStartHz: 2000,
    filterEndHz: 3000,
    bus: 'callout',
  });
  const chord = [523.25, 659.25, 783.99, 1046.5];
  chord.forEach((hz, i) => {
    playSynthVoice({
      freq: hz,
      durationSec: 0.44,
      type: i < 2 ? 'sawtooth' : 'triangle',
      gainPeak: i === 3 ? 0.13 : 0.115,
      attackSec: 0.012,
      sustainAt: 0.62,
      detuneCents: i % 2 === 0 ? -7 : 7,
      filterStartHz: i < 2 ? 2500 : undefined,
      filterEndHz: i < 2 ? 1200 : undefined,
      delaySec: 0.085,
      bus: 'callout',
    });
  });
}

/** Mischievous game-show buzzer when an opponent gets CAUGHT! */
export function playCaughtSound(): void {
  duckSfxForCallout(580);
  const hits: Array<[number, number, number, number]> = [
    [415.3, 392.0, 0.14, 0],
    [349.23, 311.13, 0.15, 0.12],
    [261.63, 155.56, 0.38, 0.25],
  ];
  for (const [start, end, dur, delay] of hits) {
    playSynthVoice({
      freq: start,
      endFreq: end,
      durationSec: dur,
      type: 'sawtooth',
      gainPeak: 0.15,
      attackSec: 0.008,
      sustainAt: 0.68,
      detuneCents: -8,
      filterStartHz: 2000,
      filterEndHz: 520,
      delaySec: delay,
      bus: 'callout',
    });
    playSynthVoice({
      freq: start * 0.5,
      endFreq: end * 0.5,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.15,
      attackSec: 0.008,
      sustainAt: 0.65,
      delaySec: delay,
      bus: 'callout',
    });
  }
}

/** Sparkling ascending harp/chime glissando for Hand Clear reward */
export function playHandClearSound(): void {
  duckSfxForCallout(480);
  const notes = [523.25, 659.25, 783.99, 987.77, 1318.51];
  notes.forEach((hz, idx) => {
    const delay = idx * 0.055;
    const isLast = idx === notes.length - 1;
    playSynthVoice({
      freq: hz,
      durationSec: isLast ? 0.48 : 0.18,
      type: 'triangle',
      gainPeak: 0.135,
      attackSec: 0.006,
      sustainAt: 0.58,
      delaySec: delay,
      bus: 'callout',
    });
  });
}

/** Heavy double warning pulse when Overloaded (>8 cards) */
export function playOverloadSound(): void {
  duckSfxForCallout(420);
  playNoiseBurst({
    durationSec: 0.055,
    filterType: 'lowpass',
    freqStart: 600,
    gainPeak: 0.18,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 185,
    endFreq: 112,
    durationSec: 0.18,
    type: 'sawtooth',
    gainPeak: 0.15,
    sustainAt: 0.65,
    filterStartHz: 950,
    filterEndHz: 240,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 150,
    endFreq: 78,
    durationSec: 0.28,
    type: 'sawtooth',
    gainPeak: 0.16,
    sustainAt: 0.7,
    filterStartHz: 850,
    filterEndHz: 190,
    delaySec: 0.14,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 92,
    endFreq: 60,
    durationSec: 0.3,
    type: 'triangle',
    gainPeak: 0.18,
    delaySec: 0.14,
    bus: 'callout',
  });
}

/** Tense ascending synth sting when a +2/+4 chain escalates */
export function playStackAlertSound(): void {
  duckSfxForCallout(300);
  playSynthVoice({
    freq: 440,
    endFreq: 587.33,
    durationSec: 0.11,
    type: 'sawtooth',
    gainPeak: 0.125,
    filterStartHz: 2200,
    filterEndHz: 1400,
    bus: 'callout',
  });
  playSynthVoice({
    freq: 587.33,
    endFreq: 880,
    durationSec: 0.24,
    type: 'triangle',
    gainPeak: 0.15,
    sustainAt: 0.56,
    delaySec: 0.075,
    bus: 'callout',
  });
}

/** Realistic two-ring brass desk bell for room Ping */
export function playPingSound(): void {
  duckSfxForCallout(420);
  const taps = [0, 0.145];
  for (const d of taps) {
    playSynthVoice({
      freq: 880,
      durationSec: 0.35,
      type: 'sine',
      gainPeak: 0.16,
      attackSec: 0.004,
      sustainAt: 0.42,
      delaySec: d,
      bus: 'callout',
    });
    playSynthVoice({
      freq: 1760,
      durationSec: 0.22,
      type: 'sine',
      gainPeak: 0.07,
      attackSec: 0.004,
      sustainAt: 0.28,
      delaySec: d,
      bus: 'callout',
    });
    playSynthVoice({
      freq: 2428,
      durationSec: 0.14,
      type: 'sine',
      gainPeak: 0.04,
      attackSec: 0.003,
      sustainAt: 0.2,
      delaySec: d,
      bus: 'callout',
    });
  }
}

/** Soft organic bubble pop for incoming chat dialogues */
export function playChatPopSound(): void {
  const f = jitterFreq(430, 0.06);
  playSynthVoice({
    freq: f,
    endFreq: f * 1.55,
    durationSec: 0.075,
    type: 'sine',
    gainPeak: 0.09,
    attackSec: 0.005,
    sustainAt: 0.3,
    bus: 'ui',
  });
}

/** Subtle UI tap feedback */
export function playUiTap(): void {
  playSynthVoice({
    freq: jitterFreq(520, 0.05),
    endFreq: 380,
    durationSec: 0.03,
    type: 'triangle',
    gainPeak: 0.06,
    attackSec: 0.003,
    sustainAt: 0.2,
    bus: 'ui',
  });
}

/** Victorious brass + chime fanfare at match end */
export function playWinFanfare(): void {
  duckSfxForCallout(750);
  const melody: Array<[number, number, number]> = [
    [523.25, 0.13, 0],
    [659.25, 0.13, 0.11],
    [783.99, 0.14, 0.22],
    [1046.5, 0.6, 0.34],
  ];
  for (const [hz, dur, d] of melody) {
    playSynthVoice({
      freq: hz,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.145,
      sustainAt: 0.62,
      delaySec: d,
      bus: 'callout',
    });
  }
  [659.25, 783.99, 1318.51].forEach((hz, i) => {
    playSynthVoice({
      freq: hz,
      durationSec: 0.56,
      type: i === 0 ? 'sawtooth' : 'sine',
      gainPeak: i === 0 ? 0.08 : 0.07,
      sustainAt: 0.56,
      filterStartHz: i === 0 ? 2400 : undefined,
      filterEndHz: i === 0 ? 1200 : undefined,
      delaySec: 0.34,
      bus: 'callout',
    });
  });
}
