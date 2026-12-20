/**
 * Web Audio tabletop sound engine (audio-design skill compliant):
 * - Explicit mixer buses: Master (DynamicsCompressor limiter) <- [SFXBus, CalloutBus, UIBus]
 * - Shared algorithmic tabletop room reverb send (ConvolverNode) for acoustic warmth
 * - Auto-ducking of SFXBus when major CalloutBus fanfares/alerts play
 * - Squared volume slider mapping (gain = v * v) + true mute at 0
 * - Filtered noise buffers + multi-partial harmonic synthesis + pitch/gain variation
 */

const SOUND_KEY = 'fourfold_sound_v1';
const VOLUME_KEY = 'fourfold_volume_v1';

export type SoundBus = 'sfx' | 'callout' | 'ui';

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let sfxBus: GainNode | null = null;
let calloutBus: GainNode | null = null;
let uiBus: GainNode | null = null;
let reverbInput: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let duckTimer: number | null = null;
let unlockBound = false;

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
  // Square slider curve so volume feels even across 0..100% travel
  return volumeState * volumeState * 1.15;
}

function bindAutoUnlock(): void {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') unlock();
  });
}

function createRoomImpulse(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 0.34);
  const buf = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, 2.8);
      data[i] = (Math.random() * 2 - 1) * env * 0.35;
    }
  }
  return buf;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    const len = Math.floor(ctx.sampleRate * 0.45);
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
  if (mutedState || volumeState <= 0 || typeof window === 'undefined') return null;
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

      uiBus = audioCtx.createGain();
      uiBus.gain.value = 0.88;
      uiBus.connect(masterGain);

      // Subtle shared acoustic room send (~14% wet)
      const convolver = audioCtx.createConvolver();
      convolver.buffer = createRoomImpulse(audioCtx);
      const roomFilter = audioCtx.createBiquadFilter();
      roomFilter.type = 'lowpass';
      roomFilter.frequency.value = 3400;
      const roomReturn = audioCtx.createGain();
      roomReturn.gain.value = 0.18;

      reverbInput = audioCtx.createGain();
      reverbInput.gain.value = 1.0;
      reverbInput.connect(convolver);
      convolver.connect(roomFilter);
      roomFilter.connect(roomReturn);
      roomReturn.connect(masterGain);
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

function duckSfxForCallout(durationMs = 450): void {
  if (!audioCtx || !sfxBus) return;
  try {
    const now = audioCtx.currentTime;
    sfxBus.gain.cancelScheduledValues(now);
    sfxBus.gain.setTargetAtTime(0.48, now, 0.015);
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
  filterQ?: number;
  bus?: SoundBus;
  reverbSend?: number;
}

function playSynthVoice(opts: SynthOpts): void {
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
      filterQ = 1.4,
      reverbSend = 0.25,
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
      filter.Q.value = filterQ;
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
    if (reverbInput && reverbSend > 0) {
      const wet = ctx.createGain();
      wet.gain.value = reverbSend;
      env.connect(wet);
      wet.connect(reverbInput);
    }

    osc.start(now);
    osc.stop(now + durationSec + 0.04);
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
  delaySec?: number;
  bus?: SoundBus;
  reverbSend?: number;
}

function playNoiseBurst(opts: NoiseOpts): void {
  const node = getBusNode(opts.bus || 'sfx');
  if (!node) return;
  try {
    const { ctx, out } = node;
    const now = ctx.currentTime + (opts.delaySec || 0);
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'bandpass';
    filter.Q.value = opts.q ?? 1.8;
    filter.frequency.setValueAtTime(opts.freqStart, now);
    if (opts.freqEnd && opts.freqEnd > 0) {
      filter.frequency.exponentialRampToValueAtTime(opts.freqEnd, now + opts.durationSec);
    }

    const env = ctx.createGain();
    const peak = opts.gainPeak ?? 0.14;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + Math.min(0.008, opts.durationSec * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, now + opts.durationSec);

    src.connect(filter);
    filter.connect(env);
    env.connect(out);

    if (reverbInput && (opts.reverbSend ?? 0.15) > 0) {
      const wet = ctx.createGain();
      wet.gain.value = opts.reverbSend ?? 0.15;
      env.connect(wet);
      wet.connect(reverbInput);
    }

    src.start(now);
    src.stop(now + opts.durationSec + 0.02);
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
  // Crisp paper flick + felt table thump
  playNoiseBurst({
    durationSec: 0.036,
    filterType: 'bandpass',
    freqStart: jitterFreq(2600, 0.09),
    freqEnd: 1300,
    q: 1.4,
    gainPeak: jitterGain(0.18, 0.1),
    reverbSend: 0.18,
  });
  playSynthVoice({
    freq: f,
    endFreq: f * 0.45,
    durationSec: 0.055,
    type: 'triangle',
    gainPeak: jitterGain(0.13, 0.1),
    attackSec: 0.004,
    sustainAt: 0.25,
    reverbSend: 0.12,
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
    reverbSend: 0.16,
  });
  playSynthVoice({
    freq: jitterFreq(280, 0.06),
    endFreq: 420,
    durationSec: 0.065,
    type: 'sine',
    gainPeak: jitterGain(0.065, 0.1),
    attackSec: 0.008,
    sustainAt: 0.35,
    reverbSend: 0.15,
  });
}

/** Resonant wooden Ludo piece placement knock */
export function playPieceMove(): void {
  const low = jitterFreq(195, 0.07);
  const knock = jitterFreq(620, 0.07);
  playNoiseBurst({
    durationSec: 0.016,
    filterType: 'highpass',
    freqStart: 1500,
    q: 1.0,
    gainPeak: jitterGain(0.1, 0.1),
    reverbSend: 0.2,
  });
  playSynthVoice({
    freq: low,
    endFreq: low * 0.56,
    durationSec: 0.075,
    type: 'triangle',
    gainPeak: jitterGain(0.15, 0.1),
    attackSec: 0.003,
    sustainAt: 0.28,
    reverbSend: 0.22,
  });
  playSynthVoice({
    freq: knock,
    endFreq: knock * 0.68,
    durationSec: 0.042,
    type: 'sine',
    gainPeak: jitterGain(0.075, 0.1),
    attackSec: 0.003,
    sustainAt: 0.22,
    reverbSend: 0.22,
  });
}

/** Uplifting cue when bringing a piece out of base or reaching Finish */
export function playPieceReward(): void {
  playSynthVoice({
    freq: 523.25,
    durationSec: 0.14,
    type: 'triangle',
    gainPeak: 0.12,
    attackSec: 0.006,
    sustainAt: 0.5,
    reverbSend: 0.35,
  });
  playSynthVoice({
    freq: 659.25,
    durationSec: 0.16,
    type: 'triangle',
    gainPeak: 0.13,
    attackSec: 0.006,
    sustainAt: 0.52,
    delaySec: 0.065,
    reverbSend: 0.35,
  });
  playSynthVoice({
    freq: 783.99,
    durationSec: 0.26,
    type: 'sine',
    gainPeak: 0.14,
    attackSec: 0.006,
    sustainAt: 0.55,
    delaySec: 0.13,
    reverbSend: 0.4,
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
    reverbSend: 0.3,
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
    reverbSend: 0.25,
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
    reverbSend: 0.28,
  });
}

/** Warm marimba-bell pickup notifying your turn */
export function playYourTurnChime(): void {
  const notes: Array<[number, number, number]> = [
    [587.33, 0.19, 0],
    [880.0, 0.3, 0.085],
  ];
  for (const [hz, dur, d] of notes) {
    playSynthVoice({
      freq: hz,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.13,
      attackSec: 0.007,
      sustainAt: 0.48,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.38,
    });
    playSynthVoice({
      freq: hz * 2,
      durationSec: dur * 0.72,
      type: 'sine',
      gainPeak: 0.045,
      attackSec: 0.007,
      sustainAt: 0.32,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.4,
    });
  }
}

/** Bold celebratory brass-chime fanfare when UNO! is armed/called */
export function playUnoCallSound(): void {
  duckSfxForCallout(550);
  // Crisp pickup scoop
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
    reverbSend: 0.35,
  });
  playSynthVoice({
    freq: 783.99,
    durationSec: 0.1,
    type: 'triangle',
    gainPeak: 0.12,
    bus: 'callout',
    reverbSend: 0.35,
  });

  // Sustained celebratory triad + octave bell shimmer
  const chord = [523.25, 659.25, 783.99, 1046.5];
  chord.forEach((hz, i) => {
    playSynthVoice({
      freq: hz,
      durationSec: 0.48,
      type: i < 2 ? 'sawtooth' : 'triangle',
      gainPeak: i === 3 ? 0.13 : 0.115,
      attackSec: 0.012,
      sustainAt: 0.62,
      detuneCents: i % 2 === 0 ? -8 : 8,
      filterStartHz: i < 2 ? 2600 : undefined,
      filterEndHz: i < 2 ? 1200 : undefined,
      delaySec: 0.085,
      bus: 'callout',
      reverbSend: 0.42,
    });
  });
}

/** Mischievous game-show buzzer when an opponent gets CAUGHT! */
export function playCaughtSound(): void {
  duckSfxForCallout(620);
  const hits: Array<[number, number, number, number]> = [
    [415.3, 392.0, 0.14, 0],
    [349.23, 311.13, 0.15, 0.12],
    [261.63, 155.56, 0.42, 0.25],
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
      detuneCents: -9,
      filterStartHz: 2100,
      filterEndHz: 520,
      delaySec: delay,
      bus: 'callout',
      reverbSend: 0.3,
    });
    playSynthVoice({
      freq: start * 0.5,
      endFreq: end * 0.5,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.16,
      attackSec: 0.008,
      sustainAt: 0.65,
      delaySec: delay,
      bus: 'callout',
      reverbSend: 0.25,
    });
  }
}

/** Sparkling ascending harp/chime glissando for Hand Clear reward */
export function playHandClearSound(): void {
  duckSfxForCallout(520);
  const notes = [523.25, 659.25, 783.99, 987.77, 1318.51];
  notes.forEach((hz, idx) => {
    const delay = idx * 0.055;
    const isLast = idx === notes.length - 1;
    playSynthVoice({
      freq: hz,
      durationSec: isLast ? 0.52 : 0.2,
      type: 'triangle',
      gainPeak: 0.135,
      attackSec: 0.006,
      sustainAt: 0.58,
      delaySec: delay,
      bus: 'callout',
      reverbSend: 0.45,
    });
    playSynthVoice({
      freq: hz * 2,
      durationSec: isLast ? 0.44 : 0.14,
      type: 'sine',
      gainPeak: 0.055,
      sustainAt: 0.38,
      delaySec: delay,
      bus: 'callout',
      reverbSend: 0.45,
    });
  });
}

/** Heavy double warning pulse when Overloaded (>8 cards) */
export function playOverloadSound(): void {
  duckSfxForCallout(450);
  playNoiseBurst({
    durationSec: 0.06,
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
    reverbSend: 0.25,
  });
  playSynthVoice({
    freq: 150,
    endFreq: 78,
    durationSec: 0.3,
    type: 'sawtooth',
    gainPeak: 0.16,
    sustainAt: 0.7,
    filterStartHz: 850,
    filterEndHz: 190,
    delaySec: 0.14,
    bus: 'callout',
    reverbSend: 0.28,
  });
  playSynthVoice({
    freq: 92,
    endFreq: 60,
    durationSec: 0.32,
    type: 'triangle',
    gainPeak: 0.19,
    delaySec: 0.14,
    bus: 'callout',
  });
}

/** Tense ascending synth sting when a +2/+4 chain escalates */
export function playStackAlertSound(): void {
  duckSfxForCallout(320);
  playSynthVoice({
    freq: 440,
    endFreq: 587.33,
    durationSec: 0.11,
    type: 'sawtooth',
    gainPeak: 0.125,
    filterStartHz: 2200,
    filterEndHz: 1400,
    bus: 'callout',
    reverbSend: 0.28,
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
    reverbSend: 0.35,
  });
}

/** Realistic two-ring brass desk bell for room Ping */
export function playPingSound(): void {
  duckSfxForCallout(450);
  const taps = [0, 0.145];
  for (const d of taps) {
    // Bell fundamental + inharmonic metallic overtones (2.0x and 2.76x)
    playSynthVoice({
      freq: 880,
      durationSec: 0.38,
      type: 'sine',
      gainPeak: 0.16,
      attackSec: 0.004,
      sustainAt: 0.42,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.45,
    });
    playSynthVoice({
      freq: 1760,
      durationSec: 0.26,
      type: 'sine',
      gainPeak: 0.07,
      attackSec: 0.004,
      sustainAt: 0.28,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.42,
    });
    playSynthVoice({
      freq: 2428,
      durationSec: 0.16,
      type: 'sine',
      gainPeak: 0.04,
      attackSec: 0.003,
      sustainAt: 0.2,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.35,
    });
  }
}

/** Soft organic bubble pop for incoming chat dialogues */
export function playChatPopSound(): void {
  const f = jitterFreq(430, 0.06);
  playSynthVoice({
    freq: f,
    endFreq: f * 1.55,
    durationSec: 0.08,
    type: 'sine',
    gainPeak: 0.09,
    attackSec: 0.005,
    sustainAt: 0.3,
    bus: 'ui',
    reverbSend: 0.28,
  });
}

/** Subtle UI tap feedback */
export function playUiTap(): void {
  playSynthVoice({
    freq: jitterFreq(520, 0.05),
    endFreq: 380,
    durationSec: 0.032,
    type: 'triangle',
    gainPeak: 0.06,
    attackSec: 0.003,
    sustainAt: 0.2,
    bus: 'ui',
    reverbSend: 0.08,
  });
}

/** Full victorious brass + chime fanfare at match end */
export function playWinFanfare(): void {
  duckSfxForCallout(850);
  const melody: Array<[number, number, number]> = [
    [523.25, 0.13, 0],
    [659.25, 0.13, 0.11],
    [783.99, 0.14, 0.22],
    [880.0, 0.14, 0.33],
    [1046.5, 0.68, 0.45],
  ];
  for (const [hz, dur, d] of melody) {
    playSynthVoice({
      freq: hz,
      durationSec: dur,
      type: 'sawtooth',
      gainPeak: 0.13,
      sustainAt: 0.65,
      filterStartHz: 2600,
      filterEndHz: 1400,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.42,
    });
    playSynthVoice({
      freq: hz,
      durationSec: dur,
      type: 'triangle',
      gainPeak: 0.145,
      sustainAt: 0.62,
      delaySec: d,
      bus: 'callout',
      reverbSend: 0.42,
    });
  }
  [659.25, 783.99, 1318.51, 1567.98].forEach((hz, i) => {
    playSynthVoice({
      freq: hz,
      durationSec: 0.65,
      type: i < 2 ? 'triangle' : 'sine',
      gainPeak: i < 2 ? 0.095 : 0.06,
      sustainAt: 0.58,
      delaySec: 0.45,
      bus: 'callout',
      reverbSend: 0.48,
    });
  });
}
