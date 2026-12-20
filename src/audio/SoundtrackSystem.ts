export type SoundtrackMood =
  | 'title'
  | 'act0_tutorial'
  | 'act1_hollow'
  | 'act2_orchard'
  | 'act3_wheatfield'
  | 'act4_colonnade'
  | 'act5_citadel'
  | 'dungeon'
  | 'boss_p1'
  | 'boss_p2'
  | 'boss_p3'
  | 'victory_noon'
  | 'victory_seed'
  | 'victory_wilt';

export interface SoundtrackUpdateState {
  levelId: string;
  inDungeon: boolean;
  bossAggroed: boolean;
  bossPhaseIndex: number; // 0, 1, or 2
  isTitleScreen: boolean;
  isVictoryScreen: boolean;
  victoryEndingId?: 'noon_restored' | 'first_seed' | 'bearer_of_the_wilt';
  isPaused: boolean; // dims volume slightly when drawer/dialogue open
}

interface MoodBus {
  dryGain: GainNode;
  wetGain: GainNode;
  activeOscillators: (OscillatorNode | null)[];
  activeOscCursor: number;
}

interface MoodSpec {
  readonly bpm: number;
  readonly reverbSend: number;
  readonly masterCutoffHz: number;
  readonly padStyle: 'warm' | 'choir' | 'organ' | 'none';
  readonly padGain: number;
  readonly padCutoffHz: number;
  readonly padDetuneCents: number;
  readonly chords: readonly (readonly number[])[];
  readonly bassRoots: readonly number[];
  readonly bassStyle: 'drone' | 'ostinato' | 'driving' | 'none';
  readonly bassGain: number;
  readonly leadStyle: 'celesta' | 'harp' | 'lute' | 'koto' | 'brass' | 'none';
  readonly leadGain: number;
  readonly leadPattern: readonly number[]; // 64 steps; -1 = rest
  readonly secondaryStyle: 'celesta' | 'flute' | 'bell' | 'arp' | 'brass_stab' | 'none';
  readonly secondaryGain: number;
  readonly secondaryPattern: readonly number[]; // 64 steps; -1 = rest
  readonly drumStyle: 'none' | 'pulse' | 'noble' | 'boss1' | 'boss2' | 'boss3';
  readonly drumGain: number;
}

const STORAGE_KEY_MUSIC_VOL = 'ascii-engine.music-volume';
const STORAGE_KEY_MUTED = 'ascii-engine.audio-muted';
const DEFAULT_MUSIC_VOLUME = 0.42;

const LOOKAHEAD_SECONDS = 0.12;
const MAX_STEPS_PER_UPDATE = 8;
const CROSSFADE_NORMAL_SEC = 1.1;
const CROSSFADE_BOSS_PHASE_SEC = 0.55;
const PAUSE_DUCK_FACTOR = 0.65; // subtle -35% ducking when paused
const MAX_TRACKED_BUS_OSCS = 64; // power of 2 for fast ring masking

const REST = -1;

// Pre-computed MIDI -> Hz table for MIDI 0..127 (zero runtime allocation).
const MIDI_HZ: readonly number[] = (() => {
  const table: number[] = [];
  for (let m = 0; m < 128; m++) {
    table.push(440 * Math.pow(2, (m - 69) / 12));
  }
  return table;
})();

function midiToHz(midi: number): number {
  const idx = midi < 0 ? 0 : midi > 127 ? 127 : midi | 0;
  return MIDI_HZ[idx];
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function readStoredNumber(key: string, fallback: number): number {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? clamp01(parsed) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredValue(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    // Ignore quota or privacy errors.
  }
}

function readStoredMuted(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(STORAGE_KEY_MUTED) === 'true';
  } catch {
    return false;
  }
}

function createNativeAudioContext(): AudioContext | null {
  try {
    const win = globalThis as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) return null;
    return new Ctor();
  } catch {
    return null;
  }
}

// ============================================================================
// 14 DISTINCT MUSICAL THEMES (64-step 4-bar cycles, zero per-frame allocations)
// ============================================================================

const MOOD_SPECS: Readonly<Record<SoundtrackMood, MoodSpec>> = {
  // Spacious D minor 9 ambient pad + sparse silver celesta drops (72 BPM)
  title: {
    bpm: 72,
    reverbSend: 0.74,
    masterCutoffHz: 5200,
    padStyle: 'warm',
    padGain: 0.24,
    padCutoffHz: 920,
    padDetuneCents: 7,
    chords: [
      [50, 57, 60, 64], // Dm9
      [46, 53, 57, 60], // Bbmaj9
      [43, 50, 53, 57], // Gm9
      [45, 52, 57, 59], // Asus4 / Am(add9)
    ],
    bassRoots: [38, 34, 43, 33],
    bassStyle: 'drone',
    bassGain: 0.16,
    leadStyle: 'celesta',
    leadGain: 0.22,
    leadPattern: [
      76, REST, REST, REST, REST, REST, 81, REST, REST, REST, 77, REST, REST, REST, REST, REST,
      74, REST, REST, REST, REST, REST, 79, REST, REST, REST, 77, REST, 76, REST, REST, REST,
      81, REST, REST, REST, REST, REST, 84, REST, REST, REST, 79, REST, REST, REST, REST, REST,
      76, REST, REST, REST, REST, REST, 74, REST, REST, REST, 72, REST, 76, REST, REST, REST,
    ],
    secondaryStyle: 'none',
    secondaryGain: 0,
    secondaryPattern: [
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },

  // Haunting D Dorian midnight cello pedal + echoing moonlit harp/bell motifs (76 BPM)
  act0_tutorial: {
    bpm: 76,
    reverbSend: 0.68,
    masterCutoffHz: 5000,
    padStyle: 'warm',
    padGain: 0.19,
    padCutoffHz: 880,
    padDetuneCents: 6,
    chords: [
      [50, 57, 60, 64], // Dm9
      [50, 55, 59, 62], // G/D (Dorian B natural)
      [50, 55, 60, 64], // Cmaj7/D
      [50, 57, 62, 64], // Dm(add9)
    ],
    bassRoots: [38, 38, 38, 38],
    bassStyle: 'drone',
    bassGain: 0.22,
    leadStyle: 'harp',
    leadGain: 0.24,
    leadPattern: [
      62, REST, REST, 69, REST, REST, 65, REST, 64, REST, REST, REST, 62, REST, REST, REST,
      62, REST, REST, 67, REST, REST, 71, REST, 69, REST, REST, REST, 67, REST, REST, REST,
      60, REST, REST, 64, REST, REST, 67, REST, 72, REST, REST, REST, 71, REST, 69, REST,
      62, REST, REST, 65, REST, REST, 69, REST, 64, REST, REST, REST, REST, REST, REST, REST,
    ],
    secondaryStyle: 'celesta',
    secondaryGain: 0.14,
    secondaryPattern: [
      REST, REST, REST, REST, REST, REST, REST, REST, 74, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, 76, REST, REST, REST, 74, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, 79, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, 74, REST, REST, REST, 81, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },

  // Haunting D Phrygian/Dorian midnight cello pedal + echoing moonlit harp/bell motifs (76 BPM)
  act1_hollow: {
    bpm: 76,
    reverbSend: 0.74,
    masterCutoffHz: 4700,
    padStyle: 'warm',
    padGain: 0.2,
    padCutoffHz: 800,
    padDetuneCents: 8,
    chords: [
      [50, 57, 62, 65], // Dm
      [50, 55, 58, 63], // Eb(add9)/D (haunting Phrygian b2)
      [50, 55, 60, 62], // C5/D
      [50, 57, 60, 64], // Dm9
    ],
    bassRoots: [38, 38, 39, 38],
    bassStyle: 'drone',
    bassGain: 0.25,
    leadStyle: 'harp',
    leadGain: 0.23,
    leadPattern: [
      62, REST, REST, 65, REST, REST, 69, REST, 65, REST, REST, 63, 62, REST, REST, REST,
      63, REST, REST, 67, REST, REST, 70, REST, 67, REST, REST, 65, 63, REST, REST, REST,
      60, REST, REST, 62, REST, REST, 67, REST, 65, REST, REST, 63, 62, REST, REST, REST,
      69, REST, REST, 65, REST, REST, 64, REST, 62, REST, REST, REST, REST, REST, REST, REST,
    ],
    secondaryStyle: 'celesta',
    secondaryGain: 0.16,
    secondaryPattern: [
      REST, REST, REST, REST, 81, REST, REST, REST, REST, REST, REST, REST, 77, REST, REST, REST,
      REST, REST, REST, REST, 75, REST, REST, REST, REST, REST, REST, REST, 74, REST, REST, REST,
      REST, REST, REST, REST, 79, REST, REST, REST, REST, REST, 77, REST, 75, REST, REST, REST,
      REST, REST, REST, REST, 74, REST, REST, REST, REST, REST, 76, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'pulse',
    drumGain: 0.16,
  },

  // Eerie F# minor / Locrian plucked lute ostinato + wind-flute sighs + brooding low bass (80 BPM)
  act2_orchard: {
    bpm: 80,
    reverbSend: 0.64,
    masterCutoffHz: 4800,
    padStyle: 'warm',
    padGain: 0.15,
    padCutoffHz: 720,
    padDetuneCents: 9,
    chords: [
      [54, 57, 61, 66], // F#m
      [54, 55, 59, 62], // G/F# (Locrian b2)
      [52, 55, 59, 62], // Em7
      [54, 57, 60, 64], // F#m7b5 (Locrian C natural)
    ],
    bassRoots: [42, 43, 40, 37],
    bassStyle: 'drone',
    bassGain: 0.25,
    leadStyle: 'lute',
    leadGain: 0.25,
    leadPattern: [
      54, REST, 61, REST, 57, REST, 66, REST, 61, REST, 57, 60, 54, REST, 57, REST,
      55, REST, 59, REST, 62, REST, 59, REST, 55, REST, 54, REST, 59, REST, 62, REST,
      52, REST, 59, REST, 55, REST, 64, REST, 59, REST, 55, 57, 52, REST, 55, REST,
      54, REST, 60, REST, 57, REST, 64, REST, 60, REST, 57, REST, 55, REST, 54, REST,
    ],
    secondaryStyle: 'flute',
    secondaryGain: 0.22,
    secondaryPattern: [
      REST, REST, REST, REST, REST, REST, REST, REST, 73, REST, REST, REST, 71, REST, REST, REST,
      69, REST, REST, REST, REST, REST, 67, REST, 66, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, 72, REST, REST, REST, 71, REST, REST, REST,
      69, REST, REST, REST, 67, REST, REST, REST, 66, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'pulse',
    drumGain: 0.14,
  },

  // Wistful A Hirajoshi / pentatonic twilight koto arpeggios + warm breathy shakuhachi + golden pad (84 BPM)
  act3_wheatfield: {
    bpm: 84,
    reverbSend: 0.66,
    masterCutoffHz: 5600,
    padStyle: 'warm',
    padGain: 0.22,
    padCutoffHz: 1120,
    padDetuneCents: 6,
    chords: [
      [57, 60, 64, 71], // Am(add9)
      [53, 57, 60, 64], // Fmaj7
      [50, 57, 60, 64], // Dm9
      [52, 57, 59, 64], // Esus4
    ],
    bassRoots: [45, 41, 38, 40],
    bassStyle: 'drone',
    bassGain: 0.18,
    leadStyle: 'koto',
    leadGain: 0.24,
    leadPattern: [
      69, REST, 71, REST, 72, REST, 76, REST, 72, REST, 71, REST, 69, REST, 64, REST,
      65, REST, 69, REST, 72, REST, 76, REST, 77, REST, 76, REST, 72, REST, 69, REST,
      64, REST, 69, REST, 71, REST, 72, REST, 76, REST, 72, REST, 71, REST, 69, REST,
      64, REST, 71, REST, 72, REST, 76, REST, 71, REST, 69, REST, 64, REST, REST, REST,
    ],
    secondaryStyle: 'flute',
    secondaryGain: 0.24,
    secondaryPattern: [
      REST, REST, REST, REST, 76, REST, REST, REST, REST, REST, 77, REST, 76, REST, REST, REST,
      72, REST, REST, REST, 71, REST, REST, REST, 69, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, 71, REST, REST, REST, 72, REST, REST, REST, 76, REST, REST, REST,
      81, REST, REST, REST, 77, REST, REST, REST, 76, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },

  // Majestic E Dorian cathedral brass/organ fifths + shimmering sunlit chime cascade (92 BPM)
  act4_colonnade: {
    bpm: 92,
    reverbSend: 0.72,
    masterCutoffHz: 5800,
    padStyle: 'organ',
    padGain: 0.23,
    padCutoffHz: 1380,
    padDetuneCents: 5,
    chords: [
      [52, 59, 62, 66], // Em9
      [57, 61, 64, 71], // A(add9) — bright Dorian IV
      [50, 57, 61, 64], // Dmaj9
      [47, 54, 57, 62], // Bm7
    ],
    bassRoots: [40, 45, 38, 47],
    bassStyle: 'drone',
    bassGain: 0.22,
    leadStyle: 'celesta',
    leadGain: 0.21,
    leadPattern: [
      83, REST, 81, REST, 78, REST, 76, REST, 74, REST, 76, REST, 78, REST, REST, REST,
      85, REST, 83, REST, 81, REST, 78, REST, 76, REST, 78, REST, 81, REST, REST, REST,
      86, REST, 85, REST, 81, REST, 78, REST, 76, REST, 74, REST, 76, REST, REST, REST,
      83, REST, 81, REST, 78, REST, 74, REST, 76, REST, 78, REST, REST, REST, REST, REST,
    ],
    secondaryStyle: 'brass_stab',
    secondaryGain: 0.16,
    secondaryPattern: [
      64, REST, REST, REST, REST, REST, REST, REST, 66, REST, REST, REST, REST, REST, REST, REST,
      69, REST, REST, REST, REST, REST, REST, REST, 73, REST, REST, REST, REST, REST, REST, REST,
      74, REST, REST, REST, REST, REST, REST, REST, 73, REST, REST, REST, REST, REST, REST, REST,
      71, REST, REST, REST, REST, REST, REST, REST, 66, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'noble',
    drumGain: 0.22,
  },

  // Solemn B minor / Lydian celestial choir pad + deep cathedral bell tolls + crystalline shimmer (78 BPM)
  act5_citadel: {
    bpm: 78,
    reverbSend: 0.8,
    masterCutoffHz: 5500,
    padStyle: 'choir',
    padGain: 0.26,
    padCutoffHz: 1250,
    padDetuneCents: 7,
    chords: [
      [47, 54, 57, 61], // Bm9
      [55, 59, 61, 66], // Gmaj7(#11) — Lydian celestial glow
      [50, 57, 61, 66], // Dmaj9
      [54, 57, 61, 64], // F#m9
    ],
    bassRoots: [35, 43, 38, 42],
    bassStyle: 'drone',
    bassGain: 0.2,
    leadStyle: 'celesta',
    leadGain: 0.2,
    leadPattern: [
      REST, REST, 78, REST, REST, REST, 83, REST, REST, REST, 85, REST, 86, REST, REST, REST,
      REST, REST, 85, REST, REST, REST, 83, REST, REST, REST, 78, REST, REST, REST, REST, REST,
      REST, REST, 81, REST, REST, REST, 85, REST, REST, REST, 90, REST, 85, REST, REST, REST,
      REST, REST, 83, REST, REST, REST, 81, REST, REST, REST, 78, REST, REST, REST, REST, REST,
    ],
    secondaryStyle: 'bell',
    secondaryGain: 0.26,
    secondaryPattern: [
      47, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      43, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      50, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      42, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },

  // Deep echoing subterranean C minor drone + hollow stone-harp notes + distant low pulse (68 BPM)
  dungeon: {
    bpm: 68,
    reverbSend: 0.84,
    masterCutoffHz: 3900,
    padStyle: 'warm',
    padGain: 0.18,
    padCutoffHz: 620,
    padDetuneCents: 9,
    chords: [
      [48, 55, 60, 63], // Cm
      [48, 55, 58, 62], // Cm9
      [48, 56, 60, 63], // Abmaj7/C
      [48, 55, 60, 62], // Gsus4/C
    ],
    bassRoots: [36, 36, 32, 31],
    bassStyle: 'drone',
    bassGain: 0.27,
    leadStyle: 'harp',
    leadGain: 0.22,
    leadPattern: [
      60, REST, REST, REST, 63, REST, REST, REST, 67, REST, REST, REST, REST, REST, REST, REST,
      62, REST, REST, REST, 60, REST, REST, REST, 55, REST, REST, REST, REST, REST, REST, REST,
      68, REST, REST, REST, 67, REST, REST, REST, 63, REST, REST, REST, 60, REST, REST, REST,
      62, REST, REST, REST, REST, REST, 67, REST, 60, REST, REST, REST, REST, REST, REST, REST,
    ],
    secondaryStyle: 'celesta',
    secondaryGain: 0.12,
    secondaryPattern: [
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, 72, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, 75, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, 74, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, 72, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'pulse',
    drumGain: 0.22,
  },

  // Urgent driving 124 BPM taiko war drums + aggressive low bass ostinato + tense staccato accents
  boss_p1: {
    bpm: 124,
    reverbSend: 0.42,
    masterCutoffHz: 6200,
    padStyle: 'warm',
    padGain: 0.14,
    padCutoffHz: 960,
    padDetuneCents: 6,
    chords: [
      [50, 57, 62, 65], // Dm
      [46, 53, 58, 62], // Bb
      [43, 50, 55, 58], // Gm
      [45, 52, 57, 61], // A7 (harmonic minor C#)
    ],
    bassRoots: [38, 34, 43, 33],
    bassStyle: 'ostinato',
    bassGain: 0.3,
    leadStyle: 'lute',
    leadGain: 0.18,
    leadPattern: [
      62, REST, 65, REST, 69, REST, 65, REST, 62, REST, 69, REST, 67, REST, 65, REST,
      58, REST, 62, REST, 65, REST, 62, REST, 58, REST, 65, REST, 62, REST, 60, REST,
      55, REST, 58, REST, 62, REST, 58, REST, 55, REST, 62, REST, 60, REST, 58, REST,
      57, REST, 61, REST, 64, REST, 69, REST, 67, REST, 64, REST, 61, REST, 64, REST,
    ],
    secondaryStyle: 'brass_stab',
    secondaryGain: 0.24,
    secondaryPattern: [
      62, REST, REST, 65, REST, REST, 69, REST, REST, REST, 65, REST, REST, REST, 62, REST,
      58, REST, REST, 62, REST, REST, 65, REST, REST, REST, 62, REST, REST, REST, 60, REST,
      55, REST, REST, 58, REST, REST, 62, REST, REST, REST, 67, REST, REST, REST, 65, REST,
      64, REST, REST, 61, REST, REST, 69, REST, REST, REST, 67, REST, 64, REST, 61, REST,
    ],
    drumStyle: 'boss1',
    drumGain: 0.38,
  },

  // Escalated 136 BPM double-time taiko + sweeping minor 16th-note arpeggio + metallic percussion + brass swells
  boss_p2: {
    bpm: 136,
    reverbSend: 0.44,
    masterCutoffHz: 6600,
    padStyle: 'organ',
    padGain: 0.18,
    padCutoffHz: 1450,
    padDetuneCents: 6,
    chords: [
      [50, 57, 62, 65], // Dm
      [48, 55, 60, 64], // C
      [46, 53, 58, 62], // Bb
      [45, 52, 57, 61], // A7
    ],
    bassRoots: [38, 36, 34, 33],
    bassStyle: 'driving',
    bassGain: 0.32,
    leadStyle: 'brass',
    leadGain: 0.25,
    leadPattern: [
      62, REST, REST, REST, 65, REST, 69, REST, 74, REST, REST, REST, 72, REST, 69, REST,
      72, REST, REST, REST, 71, REST, 67, REST, 64, REST, REST, REST, 67, REST, 72, REST,
      70, REST, REST, REST, 69, REST, 65, REST, 62, REST, REST, REST, 65, REST, 70, REST,
      69, REST, REST, REST, 67, REST, 64, REST, 61, REST, REST, 64, 69, REST, 73, REST,
    ],
    secondaryStyle: 'arp',
    secondaryGain: 0.19,
    secondaryPattern: [
      62, 65, 69, 74, 69, 65, 62, 65, 69, 74, 77, 74, 69, 65, 62, 69,
      60, 64, 67, 72, 67, 64, 60, 64, 67, 72, 76, 72, 67, 64, 60, 67,
      58, 62, 65, 70, 65, 62, 58, 62, 65, 70, 74, 70, 65, 62, 58, 65,
      57, 61, 64, 69, 64, 61, 57, 61, 64, 69, 73, 69, 64, 61, 64, 69,
    ],
    drumStyle: 'boss2',
    drumGain: 0.42,
  },

  // Climactic 148 BPM polyrhythmic percussion + heroic-tragic choir/brass melody + high-energy arps
  boss_p3: {
    bpm: 148,
    reverbSend: 0.5,
    masterCutoffHz: 7000,
    padStyle: 'choir',
    padGain: 0.24,
    padCutoffHz: 1650,
    padDetuneCents: 7,
    chords: [
      [52, 59, 64, 67], // Em
      [48, 55, 60, 64], // Cmaj7
      [45, 52, 57, 60], // Am
      [47, 54, 59, 63], // B7 (climactic D# leading tone)
    ],
    bassRoots: [40, 36, 33, 35],
    bassStyle: 'driving',
    bassGain: 0.34,
    leadStyle: 'brass',
    leadGain: 0.29,
    leadPattern: [
      64, REST, REST, 67, 71, REST, REST, 72, 71, REST, 67, REST, 64, REST, 71, REST,
      72, REST, REST, 71, 67, REST, REST, 64, 67, REST, 71, REST, 72, REST, 76, REST,
      76, REST, REST, 74, 72, REST, REST, 71, 69, REST, 72, REST, 76, REST, 79, REST,
      78, REST, REST, 75, 71, REST, 75, REST, 78, REST, 83, REST, 78, REST, 75, REST,
    ],
    secondaryStyle: 'arp',
    secondaryGain: 0.21,
    secondaryPattern: [
      64, 67, 71, 76, 79, 76, 71, 67, 64, 71, 76, 79, 83, 79, 76, 71,
      60, 64, 67, 72, 76, 72, 67, 64, 60, 67, 72, 76, 79, 76, 72, 67,
      57, 60, 64, 69, 72, 69, 64, 60, 57, 64, 69, 72, 76, 72, 69, 64,
      59, 63, 66, 71, 75, 71, 66, 63, 59, 66, 71, 75, 78, 75, 71, 66,
    ],
    drumStyle: 'boss3',
    drumGain: 0.44,
  },

  // Warm radiant D major 9 solar resolution progression (76 BPM)
  victory_noon: {
    bpm: 76,
    reverbSend: 0.72,
    masterCutoffHz: 6000,
    padStyle: 'organ',
    padGain: 0.23,
    padCutoffHz: 1360,
    padDetuneCents: 5,
    chords: [
      [50, 57, 61, 66], // Dmaj9
      [43, 50, 54, 59], // Gmaj9
      [47, 54, 57, 61], // Bm9
      [45, 52, 57, 61], // A6/9
    ],
    bassRoots: [38, 43, 35, 33],
    bassStyle: 'drone',
    bassGain: 0.19,
    leadStyle: 'harp',
    leadGain: 0.22,
    leadPattern: [
      62, REST, 66, REST, 69, REST, 74, REST, 76, REST, 74, REST, 69, REST, REST, REST,
      67, REST, 71, REST, 74, REST, 78, REST, 81, REST, 78, REST, 74, REST, REST, REST,
      71, REST, 74, REST, 78, REST, 81, REST, 78, REST, 74, REST, 73, REST, REST, REST,
      69, REST, 73, REST, 76, REST, 81, REST, 76, REST, 73, REST, 69, REST, REST, REST,
    ],
    secondaryStyle: 'celesta',
    secondaryGain: 0.18,
    secondaryPattern: [
      REST, REST, REST, REST, 86, REST, REST, REST, 88, REST, REST, REST, 90, REST, REST, REST,
      REST, REST, REST, REST, 83, REST, REST, REST, 86, REST, REST, REST, 81, REST, REST, REST,
      REST, REST, REST, REST, 85, REST, REST, REST, 83, REST, REST, REST, 81, REST, REST, REST,
      REST, REST, REST, REST, 78, REST, REST, REST, 81, REST, REST, REST, 86, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },

  // Lush G Lydian emerald-dawn rising harp & warm strings (80 BPM)
  victory_seed: {
    bpm: 80,
    reverbSend: 0.74,
    masterCutoffHz: 6000,
    padStyle: 'warm',
    padGain: 0.24,
    padCutoffHz: 1320,
    padDetuneCents: 6,
    chords: [
      [55, 59, 62, 66], // Gmaj9
      [55, 57, 61, 64], // A/G (luminous Lydian C#)
      [54, 57, 61, 64], // F#m7
      [52, 59, 62, 66], // Em9
    ],
    bassRoots: [43, 45, 42, 40],
    bassStyle: 'drone',
    bassGain: 0.18,
    leadStyle: 'harp',
    leadGain: 0.24,
    leadPattern: [
      67, REST, 71, REST, 74, REST, 78, REST, 79, REST, 78, REST, 74, REST, 71, REST,
      69, REST, 73, REST, 76, REST, 81, REST, 76, REST, 73, REST, 69, REST, 71, REST,
      66, REST, 69, REST, 73, REST, 78, REST, 76, REST, 73, REST, 69, REST, 71, REST,
      64, REST, 67, REST, 71, REST, 74, REST, 78, REST, 74, REST, 71, REST, REST, REST,
    ],
    secondaryStyle: 'flute',
    secondaryGain: 0.2,
    secondaryPattern: [
      REST, REST, REST, REST, 79, REST, REST, REST, 78, REST, REST, REST, 74, REST, REST, REST,
      73, REST, REST, REST, REST, REST, 76, REST, 81, REST, REST, REST, REST, REST, REST, REST,
      78, REST, REST, REST, 76, REST, REST, REST, 73, REST, REST, REST, 71, REST, REST, REST,
      74, REST, REST, REST, 78, REST, REST, REST, 79, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },

  // Haunting frozen C# minor 7 / add9 silver sustain with lone slow bell (64 BPM)
  victory_wilt: {
    bpm: 64,
    reverbSend: 0.84,
    masterCutoffHz: 4800,
    padStyle: 'choir',
    padGain: 0.24,
    padCutoffHz: 1020,
    padDetuneCents: 8,
    chords: [
      [49, 56, 59, 63], // C#m9
      [45, 52, 56, 63], // Amaj7(#11)
      [42, 49, 52, 56], // F#m9
      [44, 51, 54, 59], // G#m7
    ],
    bassRoots: [37, 33, 42, 44],
    bassStyle: 'drone',
    bassGain: 0.19,
    leadStyle: 'celesta',
    leadGain: 0.19,
    leadPattern: [
      REST, REST, REST, REST, 80, REST, REST, REST, REST, REST, 83, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, 87, REST, REST, REST, REST, REST, 80, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, 85, REST, REST, REST, REST, REST, 83, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, 79, REST, REST, REST, REST, REST, 80, REST, REST, REST, REST, REST,
    ],
    secondaryStyle: 'bell',
    secondaryGain: 0.28,
    secondaryPattern: [
      49, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      44, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
      REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST, REST,
    ],
    drumStyle: 'none',
    drumGain: 0,
  },
};

// Static hero defeat cadence chord notes (zero runtime allocations).
const CADENCE_SUS_NOTES: readonly number[] = [38, 45, 50, 55, 57]; // Dsus4
const CADENCE_RES_NOTES: readonly number[] = [38, 45, 50, 54, 57, 64, 66]; // Dmaj9
const CADENCE_ARP_NOTES: readonly number[] = [74, 78, 81, 86, 88, 90]; // D5..F#6

function isBossMood(mood: SoundtrackMood): boolean {
  return mood === 'boss_p1' || mood === 'boss_p2' || mood === 'boss_p3';
}

function resolveMood(state: Readonly<SoundtrackUpdateState>): SoundtrackMood {
  if (state.isTitleScreen) {
    return 'title';
  }
  if (state.isVictoryScreen) {
    if (state.victoryEndingId === 'first_seed') return 'victory_seed';
    if (state.victoryEndingId === 'bearer_of_the_wilt') return 'victory_wilt';
    return 'victory_noon';
  }
  if (state.bossAggroed) {
    if (state.bossPhaseIndex >= 2) return 'boss_p3';
    if (state.bossPhaseIndex === 1) return 'boss_p2';
    return 'boss_p1';
  }
  if (state.inDungeon) {
    return 'dungeon';
  }
  switch (state.levelId) {
    case 'act0_tutorial':
      return 'act0_tutorial';
    case 'act1_hollow':
      return 'act1_hollow';
    case 'act2_orchard':
    case 'test_lvl1':
      return 'act2_orchard';
    case 'act3_wheatfield':
      return 'act3_wheatfield';
    case 'act4_colonnade':
      return 'act4_colonnade';
    case 'act5_citadel':
      return 'act5_citadel';
    default:
      return 'act1_hollow';
  }
}

export class SoundtrackSystem {
  private ctx: AudioContext | null;
  private ownsContext: boolean;
  private disposed: boolean;

  private musicVolume: number;
  private muted: boolean;

  private masterGain: GainNode | null;
  private masterWarmFilter: BiquadFilterNode | null;
  private compressor: DynamicsCompressorNode | null;

  // Cathedral stereo cross-fed algorithmic feedback reverb nodes
  private reverbPreDelay: DelayNode | null;
  private reverbInputHpf: BiquadFilterNode | null;
  private reverbDelayL: DelayNode | null;
  private reverbDelayR: DelayNode | null;
  private reverbDampL: BiquadFilterNode | null;
  private reverbDampR: BiquadFilterNode | null;
  private reverbFbLToR: GainNode | null;
  private reverbFbRToL: GainNode | null;
  private reverbPanL: StereoPannerNode | null;
  private reverbPanR: StereoPannerNode | null;
  private reverbReturnGain: GainNode | null;

  // Dual alternating mood buses for smooth 1.1s crossfades + cadence ducking stage
  private sequencerDryDuck: GainNode | null;
  private sequencerWetDuck: GainNode | null;
  private busA: MoodBus | null;
  private busB: MoodBus | null;
  private activeSlot: number;

  // Pre-generated short white noise buffer for percussion & wind-flute breath
  private noiseBuffer: AudioBuffer | null;

  // Sequencer & transition state (all primitives -> zero allocations in update)
  private currentMood: SoundtrackMood;
  private hasStartedMood: boolean;
  private stepIndex: number;
  private nextStepTime: number;
  private currentStepDuration: number;

  private lastPaused: boolean;
  private cadenceDuckRemaining: number;
  private lastAppliedMasterGain: number;
  private lastAppliedMasterCutoff: number;
  private lastAppliedSequencerDuck: number;

  public constructor() {
    this.ctx = null;
    this.ownsContext = false;
    this.disposed = false;

    this.musicVolume = readStoredNumber(STORAGE_KEY_MUSIC_VOL, DEFAULT_MUSIC_VOLUME);
    this.muted = readStoredMuted();

    this.masterGain = null;
    this.masterWarmFilter = null;
    this.compressor = null;

    this.reverbPreDelay = null;
    this.reverbInputHpf = null;
    this.reverbDelayL = null;
    this.reverbDelayR = null;
    this.reverbDampL = null;
    this.reverbDampR = null;
    this.reverbFbLToR = null;
    this.reverbFbRToL = null;
    this.reverbPanL = null;
    this.reverbPanR = null;
    this.reverbReturnGain = null;

    this.sequencerDryDuck = null;
    this.sequencerWetDuck = null;
    this.busA = null;
    this.busB = null;
    this.activeSlot = 0;
    this.noiseBuffer = null;

    this.currentMood = 'title';
    this.hasStartedMood = false;
    this.stepIndex = 0;
    this.nextStepTime = 0;
    this.currentStepDuration = 60 / MOOD_SPECS.title.bpm / 4;

    this.lastPaused = false;
    this.cadenceDuckRemaining = 0;
    this.lastAppliedMasterGain = -1;
    this.lastAppliedMasterCutoff = -1;
    this.lastAppliedSequencerDuck = -1;
  }

  public unlock(sharedCtx?: AudioContext): AudioContext | null {
    if (this.disposed) return null;

    try {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          void this.ctx.resume().catch(() => {});
        }
        return this.ctx;
      }

      const ctx = sharedCtx ?? createNativeAudioContext();
      if (!ctx) return null;

      this.ctx = ctx;
      this.ownsContext = sharedCtx === undefined;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      this.buildAudioGraph(ctx);
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      this.nextStepTime = ctx.currentTime + 0.05;
      this.applyMasterParameters(ctx.currentTime, true);

      return ctx;
    } catch {
      return null;
    }
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  public setVolume(v: number): void {
    this.musicVolume = clamp01(v);
    writeStoredValue(STORAGE_KEY_MUSIC_VOL, this.musicVolume.toFixed(3));
    if (this.ctx && !this.disposed) {
      this.applyMasterParameters(this.ctx.currentTime, false);
    }
  }

  public getVolume(): number {
    return this.musicVolume;
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    writeStoredValue(STORAGE_KEY_MUTED, this.muted ? 'true' : 'false');
    if (this.ctx && !this.disposed) {
      this.applyMasterParameters(this.ctx.currentTime, false);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(dt: number, state: Readonly<SoundtrackUpdateState>): void {
    const safeDt = dt > 0 && Number.isFinite(dt) ? (dt < 0.25 ? dt : 0.25) : 0;
    if (this.cadenceDuckRemaining > 0) {
      this.cadenceDuckRemaining -= safeDt;
      if (this.cadenceDuckRemaining < 0) {
        this.cadenceDuckRemaining = 0;
      }
    }

    const ctx = this.ctx;
    if (!ctx || this.disposed || !this.busA || !this.busB) return;

    const now = ctx.currentTime;
    this.lastPaused = state.isPaused;

    const targetMood = resolveMood(state);

    if (ctx.state !== 'running') {
      // Keep step cursor synced while suspended so resuming never bursts notes.
      this.nextStepTime = now + 0.05;
      return;
    }

    if (!this.hasStartedMood) {
      this.startInitialMood(targetMood, now);
    } else if (targetMood !== this.currentMood) {
      this.transitionToMood(targetMood, now);
    }

    this.applyMasterParameters(now, false);

    // Resync if tab was backgrounded or frame hitched severely.
    if (this.nextStepTime < now - 0.25) {
      this.nextStepTime = now + 0.04;
    }

    const scheduleHorizon = now + LOOKAHEAD_SECONDS;
    let stepsScheduled = 0;

    while (this.nextStepTime < scheduleHorizon && stepsScheduled < MAX_STEPS_PER_UPDATE) {
      this.scheduleStep(this.currentMood, this.stepIndex, this.nextStepTime);
      this.nextStepTime += this.currentStepDuration;
      this.stepIndex = (this.stepIndex + 1) & 63;
      stepsScheduled++;
    }
  }

  public triggerBossDefeatCadence(): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed || !this.masterWarmFilter || !this.reverbPreDelay) return;
    if (ctx.state !== 'running') return;

    try {
      const now = ctx.currentTime;
      this.cadenceDuckRemaining = 3.2;
      this.applyMasterParameters(now, false);

      // Dedicated temporary cadence send gains directly into master & cathedral reverb
      const dryOut = ctx.createGain();
      const wetOut = ctx.createGain();
      dryOut.gain.setValueAtTime(0.85, now);
      wetOut.gain.setValueAtTime(0.82, now);
      dryOut.connect(this.masterWarmFilter);
      wetOut.connect(this.reverbPreDelay);

      // 1. Resonant final taiko impact + triumphant metallic bell strike
      this.playTaikoRaw(ctx, dryOut, wetOut, now + 0.01, 0.42, true, true);
      this.playCathedralTollRaw(ctx, dryOut, wetOut, now + 0.02, midiToHz(50), 4.6, 0.26);

      // 2. Heroic suspended brass + choir swell (Dsus4 -> Dmaj9 resolution)
      for (let i = 0; i < CADENCE_SUS_NOTES.length; i++) {
        this.playBrassOrganRaw(
          ctx,
          dryOut,
          wetOut,
          now + 0.04,
          midiToHz(CADENCE_SUS_NOTES[i]),
          0.95,
          0.085,
          (i - 2) * 0.22,
          false,
        );
      }

      const resolveTime = now + 0.72;
      for (let i = 0; i < CADENCE_RES_NOTES.length; i++) {
        const freq = midiToHz(CADENCE_RES_NOTES[i]);
        const pan = ((i % 2 === 0 ? -1 : 1) * (i + 1)) / (CADENCE_RES_NOTES.length + 2);
        this.playBrassOrganRaw(ctx, dryOut, wetOut, resolveTime, freq, 4.4, 0.075, pan, false);
        this.playChoirVoiceRaw(ctx, dryOut, wetOut, resolveTime + 0.06, freq, 4.6, 0.055, pan);
      }

      // 3. Cascading silver celesta arpeggio shimmering into the cathedral reverb
      for (let i = 0; i < CADENCE_ARP_NOTES.length; i++) {
        const t = resolveTime + 0.14 + i * 0.16;
        const pan = -0.5 + (i / (CADENCE_ARP_NOTES.length - 1)) * 1.0;
        this.playCelestaRaw(ctx, dryOut, wetOut, t, midiToHz(CADENCE_ARP_NOTES[i]), 3.6, 0.16, pan);
      }
    } catch {
      // Defensive catch against audio scheduling errors.
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    try {
      this.stopBusOscillators(this.busA, 0);
      this.stopBusOscillators(this.busB, 0);

      this.disconnectNode(this.busA?.dryGain ?? null);
      this.disconnectNode(this.busA?.wetGain ?? null);
      this.disconnectNode(this.busB?.dryGain ?? null);
      this.disconnectNode(this.busB?.wetGain ?? null);
      this.disconnectNode(this.sequencerDryDuck);
      this.disconnectNode(this.sequencerWetDuck);

      this.disconnectNode(this.reverbPreDelay);
      this.disconnectNode(this.reverbInputHpf);
      this.disconnectNode(this.reverbDelayL);
      this.disconnectNode(this.reverbDelayR);
      this.disconnectNode(this.reverbDampL);
      this.disconnectNode(this.reverbDampR);
      this.disconnectNode(this.reverbFbLToR);
      this.disconnectNode(this.reverbFbRToL);
      this.disconnectNode(this.reverbPanL);
      this.disconnectNode(this.reverbPanR);
      this.disconnectNode(this.reverbReturnGain);

      this.disconnectNode(this.masterWarmFilter);
      this.disconnectNode(this.compressor);
      this.disconnectNode(this.masterGain);

      if (this.ownsContext && this.ctx && this.ctx.state !== 'closed') {
        void this.ctx.close().catch(() => {});
      }
    } catch {
      // Ignore cleanup errors.
    }

    this.ctx = null;
    this.ownsContext = false;
    this.sequencerDryDuck = null;
    this.sequencerWetDuck = null;
    this.busA = null;
    this.busB = null;
    this.noiseBuffer = null;
    this.masterGain = null;
    this.masterWarmFilter = null;
    this.compressor = null;
    this.reverbPreDelay = null;
    this.reverbInputHpf = null;
    this.reverbDelayL = null;
    this.reverbDelayR = null;
    this.reverbDampL = null;
    this.reverbDampR = null;
    this.reverbFbLToR = null;
    this.reverbFbRToL = null;
    this.reverbPanL = null;
    this.reverbPanR = null;
    this.reverbReturnGain = null;
  }

  // ==========================================================================
  // AUDIO GRAPH CONSTRUCTION
  // ==========================================================================

  private buildAudioGraph(ctx: AudioContext): void {
    const now = ctx.currentTime;

    // Master chain: Warm LPF -> Glue DynamicsCompressor -> Master Gain -> Destination
    const masterWarmFilter = ctx.createBiquadFilter();
    masterWarmFilter.type = 'lowpass';
    masterWarmFilter.frequency.setValueAtTime(5200, now);
    masterWarmFilter.Q.setValueAtTime(0.65, now);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, now);
    compressor.knee.setValueAtTime(18, now);
    compressor.ratio.setValueAtTime(3.2, now);
    compressor.attack.setValueAtTime(0.012, now);
    compressor.release.setValueAtTime(0.18, now);

    const masterGain = ctx.createGain();
    const initialVol = this.muted ? 0 : this.musicVolume;
    masterGain.gain.setValueAtTime(initialVol, now);

    masterWarmFilter.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Convolver-free algorithmic cathedral stereo reverb (2 cross-fed delay taps + damp LPF)
    const reverbPreDelay = ctx.createDelay(0.1);
    reverbPreDelay.delayTime.setValueAtTime(0.024, now);

    const reverbInputHpf = ctx.createBiquadFilter();
    reverbInputHpf.type = 'highpass';
    reverbInputHpf.frequency.setValueAtTime(175, now);
    reverbInputHpf.Q.setValueAtTime(0.7, now);

    const reverbDelayL = ctx.createDelay(1.0);
    reverbDelayL.delayTime.setValueAtTime(0.287, now);

    const reverbDelayR = ctx.createDelay(1.0);
    reverbDelayR.delayTime.setValueAtTime(0.413, now);

    const reverbDampL = ctx.createBiquadFilter();
    reverbDampL.type = 'lowpass';
    reverbDampL.frequency.setValueAtTime(2550, now);
    reverbDampL.Q.setValueAtTime(0.5, now);

    const reverbDampR = ctx.createBiquadFilter();
    reverbDampR.type = 'lowpass';
    reverbDampR.frequency.setValueAtTime(2150, now);
    reverbDampR.Q.setValueAtTime(0.5, now);

    // Stable cross-feedback loop: round-trip gain 0.54 * 0.51 = 0.275 (~3.7s lush RT60)
    const reverbFbLToR = ctx.createGain();
    reverbFbLToR.gain.setValueAtTime(0.54, now);

    const reverbFbRToL = ctx.createGain();
    reverbFbRToL.gain.setValueAtTime(0.51, now);

    const reverbReturnGain = ctx.createGain();
    reverbReturnGain.gain.setValueAtTime(0.48, now);

    reverbPreDelay.connect(reverbInputHpf);
    reverbInputHpf.connect(reverbDelayL);
    reverbInputHpf.connect(reverbDelayR);

    reverbDelayL.connect(reverbDampL);
    reverbDelayR.connect(reverbDampR);

    reverbDampL.connect(reverbFbLToR);
    reverbFbLToR.connect(reverbDelayR);

    reverbDampR.connect(reverbFbRToL);
    reverbFbRToL.connect(reverbDelayL);

    let reverbPanL: StereoPannerNode | null = null;
    let reverbPanR: StereoPannerNode | null = null;
    try {
      if (typeof ctx.createStereoPanner === 'function') {
        reverbPanL = ctx.createStereoPanner();
        reverbPanL.pan.setValueAtTime(-0.68, now);
        reverbPanR = ctx.createStereoPanner();
        reverbPanR.pan.setValueAtTime(0.68, now);
        reverbDampL.connect(reverbPanL);
        reverbDampR.connect(reverbPanR);
        reverbPanL.connect(reverbReturnGain);
        reverbPanR.connect(reverbReturnGain);
      } else {
        reverbDampL.connect(reverbReturnGain);
        reverbDampR.connect(reverbReturnGain);
      }
    } catch {
      reverbDampL.connect(reverbReturnGain);
      reverbDampR.connect(reverbReturnGain);
    }

    reverbReturnGain.connect(masterWarmFilter);

    this.masterWarmFilter = masterWarmFilter;
    this.compressor = compressor;
    this.masterGain = masterGain;

    this.reverbPreDelay = reverbPreDelay;
    this.reverbInputHpf = reverbInputHpf;
    this.reverbDelayL = reverbDelayL;
    this.reverbDelayR = reverbDelayR;
    this.reverbDampL = reverbDampL;
    this.reverbDampR = reverbDampR;
    this.reverbFbLToR = reverbFbLToR;
    this.reverbFbRToL = reverbFbRToL;
    this.reverbPanL = reverbPanL;
    this.reverbPanR = reverbPanR;
    this.reverbReturnGain = reverbReturnGain;

    const sequencerDryDuck = ctx.createGain();
    sequencerDryDuck.gain.setValueAtTime(1.0, now);
    sequencerDryDuck.connect(masterWarmFilter);

    const sequencerWetDuck = ctx.createGain();
    sequencerWetDuck.gain.setValueAtTime(1.0, now);
    sequencerWetDuck.connect(reverbPreDelay);

    this.sequencerDryDuck = sequencerDryDuck;
    this.sequencerWetDuck = sequencerWetDuck;
    this.busA = this.createMoodBus(ctx, sequencerDryDuck, sequencerWetDuck);
    this.busB = this.createMoodBus(ctx, sequencerDryDuck, sequencerWetDuck);
  }

  private createMoodBus(
    ctx: AudioContext,
    dryTarget: AudioNode,
    wetTarget: AudioNode,
  ): MoodBus {
    const now = ctx.currentTime;
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    dryGain.gain.setValueAtTime(0, now);
    wetGain.gain.setValueAtTime(0, now);
    dryGain.connect(dryTarget);
    wetGain.connect(wetTarget);
    const activeOscillators = new Array<OscillatorNode | null>(MAX_TRACKED_BUS_OSCS);
    for (let i = 0; i < MAX_TRACKED_BUS_OSCS; i++) {
      activeOscillators[i] = null;
    }
    return {
      dryGain,
      wetGain,
      activeOscillators,
      activeOscCursor: 0,
    };
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.5));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic xorshift PRNG for consistent noise character
    let seed = 0x5a17c3b1;
    for (let i = 0; i < length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      data[i] = ((seed >>> 0) / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  private disconnectNode(node: AudioNode | null): void {
    if (!node) return;
    try {
      node.disconnect();
    } catch {
      // Ignore already-disconnected nodes.
    }
  }

  // ==========================================================================
  // MOOD TRANSITIONS & MASTER SMOOTHING
  // ==========================================================================

  private getActiveBus(): MoodBus | null {
    return this.activeSlot === 0 ? this.busA : this.busB;
  }

  private getInactiveBus(): MoodBus | null {
    return this.activeSlot === 0 ? this.busB : this.busA;
  }

  private startInitialMood(mood: SoundtrackMood, now: number): void {
    this.hasStartedMood = true;
    this.currentMood = mood;
    const spec = MOOD_SPECS[mood];
    this.currentStepDuration = 60 / spec.bpm / 4;
    this.stepIndex = 0;
    this.nextStepTime = now + 0.03;

    const bus = this.getActiveBus();
    if (bus) {
      bus.dryGain.gain.cancelScheduledValues(now);
      bus.wetGain.gain.cancelScheduledValues(now);
      bus.dryGain.gain.setValueAtTime(0, now);
      bus.wetGain.gain.setValueAtTime(0, now);
      bus.dryGain.gain.linearRampToValueAtTime(1.0, now + CROSSFADE_NORMAL_SEC);
      bus.wetGain.gain.linearRampToValueAtTime(spec.reverbSend, now + CROSSFADE_NORMAL_SEC);
    }
  }

  private transitionToMood(nextMood: SoundtrackMood, now: number): void {
    const prevMood = this.currentMood;
    const outgoing = this.getActiveBus();
    const incoming = this.getInactiveBus();

    const fadeSec =
      isBossMood(prevMood) && isBossMood(nextMood)
        ? CROSSFADE_BOSS_PHASE_SEC
        : CROSSFADE_NORMAL_SEC;

    if (outgoing) {
      try {
        const curDry = outgoing.dryGain.gain.value;
        const curWet = outgoing.wetGain.gain.value;
        outgoing.dryGain.gain.cancelScheduledValues(now);
        outgoing.wetGain.gain.cancelScheduledValues(now);
        outgoing.dryGain.gain.setValueAtTime(curDry, now);
        outgoing.wetGain.gain.setValueAtTime(curWet, now);
        outgoing.dryGain.gain.linearRampToValueAtTime(0, now + fadeSec);
        outgoing.wetGain.gain.linearRampToValueAtTime(0, now + fadeSec);
        this.stopBusOscillators(outgoing, now + fadeSec + 0.06);
      } catch {
        // Ignore automation errors.
      }
    }

    this.activeSlot = this.activeSlot === 0 ? 1 : 0;
    this.currentMood = nextMood;
    const spec = MOOD_SPECS[nextMood];
    this.currentStepDuration = 60 / spec.bpm / 4;
    this.stepIndex = 0;
    this.nextStepTime = now + 0.03;

    if (incoming) {
      try {
        incoming.activeOscCursor = 0;
        incoming.dryGain.gain.cancelScheduledValues(now);
        incoming.wetGain.gain.cancelScheduledValues(now);
        incoming.dryGain.gain.setValueAtTime(0, now);
        incoming.wetGain.gain.setValueAtTime(0, now);
        incoming.dryGain.gain.linearRampToValueAtTime(1.0, now + fadeSec);
        incoming.wetGain.gain.linearRampToValueAtTime(spec.reverbSend, now + fadeSec);
      } catch {
        // Ignore automation errors.
      }
    }
  }

  private trackBusOscillator(bus: MoodBus, osc: OscillatorNode): void {
    bus.activeOscillators[bus.activeOscCursor] = osc;
    bus.activeOscCursor = (bus.activeOscCursor + 1) & (MAX_TRACKED_BUS_OSCS - 1);
  }

  private stopBusOscillators(bus: MoodBus | null, stopAtTime: number): void {
    if (!bus) return;
    for (let i = 0; i < MAX_TRACKED_BUS_OSCS; i++) {
      const osc = bus.activeOscillators[i];
      if (!osc) continue;
      bus.activeOscillators[i] = null;
      try {
        osc.stop(stopAtTime);
      } catch {
        // Already stopped.
      }
    }
    bus.activeOscCursor = 0;
  }

  private applyMasterParameters(now: number, immediate: boolean): void {
    if (!this.masterGain || !this.masterWarmFilter) return;

    const spec = MOOD_SPECS[this.currentMood];
    const pauseFactor = this.lastPaused ? PAUSE_DUCK_FACTOR : 1.0;
    const targetGain = this.muted ? 0 : this.musicVolume * pauseFactor;
    const targetSeqDuck = this.cadenceDuckRemaining > 0.25 ? 0.24 : 1.0;

    const targetCutoff = this.lastPaused
      ? Math.min(spec.masterCutoffHz, 1650)
      : spec.masterCutoffHz;

    try {
      if (immediate || Math.abs(targetGain - this.lastAppliedMasterGain) > 0.001) {
        if (immediate) {
          this.masterGain.gain.setValueAtTime(targetGain, now);
        } else {
          this.masterGain.gain.setTargetAtTime(targetGain, now, 0.09);
        }
        this.lastAppliedMasterGain = targetGain;
      }

      if (
        this.sequencerDryDuck &&
        this.sequencerWetDuck &&
        (immediate || Math.abs(targetSeqDuck - this.lastAppliedSequencerDuck) > 0.002)
      ) {
        if (immediate) {
          this.sequencerDryDuck.gain.setValueAtTime(targetSeqDuck, now);
          this.sequencerWetDuck.gain.setValueAtTime(targetSeqDuck, now);
        } else {
          const tau = targetSeqDuck < this.lastAppliedSequencerDuck ? 0.08 : 0.45;
          this.sequencerDryDuck.gain.setTargetAtTime(targetSeqDuck, now, tau);
          this.sequencerWetDuck.gain.setTargetAtTime(targetSeqDuck, now, tau);
        }
        this.lastAppliedSequencerDuck = targetSeqDuck;
      }

      if (immediate || Math.abs(targetCutoff - this.lastAppliedMasterCutoff) > 4) {
        if (immediate) {
          this.masterWarmFilter.frequency.setValueAtTime(targetCutoff, now);
        } else {
          this.masterWarmFilter.frequency.setTargetAtTime(targetCutoff, now, 0.14);
        }
        this.lastAppliedMasterCutoff = targetCutoff;
      }
    } catch {
      // Ignore Web Audio automation edge cases.
    }
  }

  // ==========================================================================
  // SEQUENCER STEP DISPATCHER
  // ==========================================================================

  private scheduleStep(mood: SoundtrackMood, step: number, time: number): void {
    const ctx = this.ctx;
    const bus = this.getActiveBus();
    if (!ctx || !bus) return;

    const spec = MOOD_SPECS[mood];
    const bar = (step >> 4) & 3; // 0..3
    const stepInBar = step & 15; // 0..15
    const stepDur = this.currentStepDuration;
    const barDur = stepDur * 16;

    try {
      // 1. Harmonic pad / choir / organ on bar downbeats
      if (stepInBar === 0 && spec.padStyle !== 'none') {
        const chord = spec.chords[bar];
        const padDur = barDur * 1.12;
        if (spec.padStyle === 'warm') {
          this.scheduleWarmPadChord(ctx, bus, time, chord, padDur, spec.padGain, spec.padCutoffHz, spec.padDetuneCents);
        } else if (spec.padStyle === 'choir') {
          this.scheduleChoirChord(ctx, bus, time, chord, padDur, spec.padGain);
        } else if (spec.padStyle === 'organ') {
          this.scheduleOrganChord(ctx, bus, time, chord, padDur, spec.padGain, spec.padCutoffHz);
        }
      }

      // 2. Cello / bass voice
      const rootMidi = spec.bassRoots[bar];
      if (spec.bassStyle === 'drone' && stepInBar === 0) {
        this.playCelloBass(ctx, bus, time, midiToHz(rootMidi), barDur * 1.05, spec.bassGain, false);
      } else if (spec.bassStyle === 'ostinato' && (stepInBar & 1) === 0) {
        // Urgent boss P1 8th-note driving bass ostinato with rhythmic octave/fifth movement
        const offset = stepInBar === 6 ? 7 : stepInBar === 14 ? 3 : 0;
        const vel = stepInBar === 0 || stepInBar === 8 ? spec.bassGain : spec.bassGain * 0.78;
        this.playCelloBass(ctx, bus, time, midiToHz(rootMidi + offset), stepDur * 1.85, vel, true);
      } else if (spec.bassStyle === 'driving') {
        // Boss P2/P3 aggressive driving bass with galloping 16th syncopations
        if (stepInBar === 0 || stepInBar === 2 || stepInBar === 4 || stepInBar === 6 ||
            stepInBar === 8 || stepInBar === 10 || stepInBar === 12 || stepInBar === 14 ||
            stepInBar === 15) {
          const offset = stepInBar === 6 || stepInBar === 14 ? 7 : stepInBar === 15 ? 12 : 0;
          const vel = stepInBar === 0 || stepInBar === 8 ? spec.bassGain : spec.bassGain * 0.76;
          this.playCelloBass(ctx, bus, time, midiToHz(rootMidi + offset), stepDur * 1.65, vel, true);
        }
      }

      // 3. Primary melodic voice
      const leadMidi = spec.leadPattern[step];
      if (leadMidi !== REST && spec.leadStyle !== 'none') {
        const freq = midiToHz(leadMidi);
        const pan = ((step & 3) - 1.5) * 0.22;
        if (spec.leadStyle === 'celesta') {
          this.playCelestaRaw(ctx, bus.dryGain, bus.wetGain, time, freq, 2.8, spec.leadGain, pan);
        } else if (spec.leadStyle === 'harp') {
          this.playPluckedString(ctx, bus, time, freq, 2.1, spec.leadGain, 2600, pan);
        } else if (spec.leadStyle === 'lute') {
          this.playPluckedString(ctx, bus, time, freq, 0.85, spec.leadGain, 2100, pan);
        } else if (spec.leadStyle === 'koto') {
          this.playPluckedString(ctx, bus, time, freq, 1.35, spec.leadGain, 3400, pan);
        } else if (spec.leadStyle === 'brass') {
          this.playBrassOrganRaw(ctx, bus.dryGain, bus.wetGain, time, freq, stepDur * 3.2, spec.leadGain, pan * 0.5, false);
        }
      }

      // 4. Secondary contrapuntal / atmospheric voice
      const secMidi = spec.secondaryPattern[step];
      if (secMidi !== REST && spec.secondaryStyle !== 'none') {
        const freq = midiToHz(secMidi);
        const pan = -((step & 3) - 1.5) * 0.25;
        if (spec.secondaryStyle === 'celesta') {
          this.playCelestaRaw(ctx, bus.dryGain, bus.wetGain, time, freq, 3.2, spec.secondaryGain, pan);
        } else if (spec.secondaryStyle === 'flute') {
          this.playWindFlute(ctx, bus, time, freq, stepDur * 4.8, spec.secondaryGain, pan);
        } else if (spec.secondaryStyle === 'bell') {
          this.playCathedralTollRaw(ctx, bus.dryGain, bus.wetGain, time, freq, 5.2, spec.secondaryGain);
        } else if (spec.secondaryStyle === 'arp') {
          const arpPan = ((stepInBar & 7) / 7 - 0.5) * 0.9;
          this.playPluckedString(ctx, bus, time, freq, stepDur * 2.2, spec.secondaryGain, 3200, arpPan);
        } else if (spec.secondaryStyle === 'brass_stab') {
          const isStaccato = isBossMood(mood);
          const dur = isStaccato ? stepDur * 1.9 : stepDur * 6.5;
          this.playBrassOrganRaw(ctx, bus.dryGain, bus.wetGain, time, freq, dur, spec.secondaryGain, pan * 0.4, isStaccato);
        }
      }

      // 5. Percussion & orchestral war drums
      if (spec.drumStyle !== 'none') {
        this.schedulePercussion(ctx, bus, spec.drumStyle, bar, stepInBar, time, spec.drumGain);
      }
    } catch {
      // Never allow an individual voice scheduling error to break the sequencer.
    }
  }

  private schedulePercussion(
    ctx: AudioContext,
    bus: MoodBus,
    style: MoodSpec['drumStyle'],
    bar: number,
    s: number,
    time: number,
    gain: number,
  ): void {
    if (style === 'pulse') {
      // Distant subterranean / hollow heartbeat
      if (s === 0 || s === 8) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, s === 0 ? gain : gain * 0.65, false, true);
      }
      return;
    }

    if (style === 'noble') {
      // Colonnade stately resonant timpani pulse
      if (s === 0) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, gain, true, true);
      } else if (s === 10 && (bar === 1 || bar === 3)) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, gain * 0.55, false, false);
      }
      return;
    }

    if (style === 'boss1') {
      // Urgent driving 124 BPM taiko war drums + subtle shaker
      if (s === 0 || s === 6 || s === 10) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, s === 0 ? gain : gain * 0.84, s === 0, true);
      }
      if (s === 4 || s === 12 || (bar === 3 && (s === 14 || s === 15))) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, gain * 0.78, true, false);
      }
      if ((s & 1) === 0) {
        this.playMetallicPerc(ctx, bus, time, gain * 0.16, false);
      }
      return;
    }

    if (style === 'boss2') {
      // Double-time taiko + metallic anvil accents + relentless 16th shaker
      if (s === 0 || s === 3 || s === 6 || s === 8 || s === 10 || s === 14) {
        const isLow = s === 0 || s === 6 || s === 8;
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, s === 0 || s === 8 ? gain : gain * 0.76, s === 0, isLow);
      }
      if (s === 4 || s === 12 || (bar === 3 && s === 15)) {
        this.playMetallicPerc(ctx, bus, time, gain * 0.42, true);
      }
      this.playMetallicPerc(ctx, bus, time, (s & 1) === 0 ? gain * 0.2 : gain * 0.11, false);
      return;
    }

    if (style === 'boss3') {
      // Climactic polyrhythmic 148 BPM war percussion + anvil clangs + rapid fills
      if (s === 0 || s === 3 || s === 6 || s === 8 || s === 11 || s === 14) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, s === 0 || s === 8 ? gain : gain * 0.82, true, true);
      }
      // 3-against-4 high war tom accents
      if (s === 2 || s === 5 || s === 10 || s === 13 || (bar === 3 && s >= 12)) {
        this.playTaikoRaw(ctx, bus.dryGain, bus.wetGain, time, gain * 0.68, false, false);
      }
      if (s === 4 || s === 12 || (bar === 1 && s === 14) || (bar === 3 && s === 14)) {
        this.playMetallicPerc(ctx, bus, time, gain * 0.46, true);
      }
      this.playMetallicPerc(ctx, bus, time, (s & 3) === 0 ? gain * 0.22 : gain * 0.12, false);
    }
  }

  // ==========================================================================
  // INSTRUMENT VOICE SYNTHESIZERS (warm, velvety, non-harsh)
  // ==========================================================================

  private scheduleWarmPadChord(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    chord: readonly number[],
    duration: number,
    gain: number,
    cutoffHz: number,
    detuneCents: number,
  ): void {
    const count = chord.length;
    if (count === 0) return;
    const perNoteGain = gain / Math.sqrt(count);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, time);
    filter.Q.setValueAtTime(1.1, time);

    // Gentle LFO breathing on the pad filter cutoff
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.24, time);
    lfoDepth.gain.setValueAtTime(cutoffHz * 0.2, time);
    lfo.connect(lfoDepth);
    lfoDepth.connect(filter.frequency);
    lfo.start(time);
    lfo.stop(time + duration + 1.4);
    this.trackBusOscillator(bus, lfo);

    const env = ctx.createGain();
    const attack = Math.min(1.45, duration * 0.32);
    const release = 1.25;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(perNoteGain, time + attack);
    env.gain.setValueAtTime(perNoteGain * 0.92, time + duration * 0.72);
    env.gain.linearRampToValueAtTime(0.0001, time + duration + release);

    filter.connect(env);
    env.connect(bus.dryGain);
    env.connect(bus.wetGain);

    for (let i = 0; i < count; i++) {
      const freq = midiToHz(chord[i]);

      const oscA = ctx.createOscillator();
      oscA.type = 'triangle';
      oscA.frequency.setValueAtTime(freq, time);
      oscA.detune.setValueAtTime(-detuneCents, time);

      const oscB = ctx.createOscillator();
      oscB.type = 'sawtooth';
      oscB.frequency.setValueAtTime(freq, time);
      oscB.detune.setValueAtTime(detuneCents, time);

      const sawTrim = ctx.createGain();
      sawTrim.gain.setValueAtTime(0.28, time);

      oscA.connect(filter);
      oscB.connect(sawTrim);
      sawTrim.connect(filter);

      oscA.start(time);
      oscB.start(time);
      oscA.stop(time + duration + release + 0.05);
      oscB.stop(time + duration + release + 0.05);
      this.trackBusOscillator(bus, oscA);
      this.trackBusOscillator(bus, oscB);
    }
  }

  private scheduleChoirChord(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    chord: readonly number[],
    duration: number,
    gain: number,
  ): void {
    const count = chord.length;
    if (count === 0) return;
    const perNote = gain / Math.sqrt(count);
    for (let i = 0; i < count; i++) {
      const pan = ((i / Math.max(1, count - 1)) - 0.5) * 0.85;
      this.playChoirVoiceRaw(ctx, bus.dryGain, bus.wetGain, time, midiToHz(chord[i]), duration, perNote, pan, bus);
    }
  }

  private playChoirVoiceRaw(
    ctx: AudioContext,
    dryOut: AudioNode,
    wetOut: AudioNode,
    time: number,
    freq: number,
    duration: number,
    gain: number,
    pan: number,
    bus?: MoodBus,
  ): void {
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(freq, time);
    oscA.detune.setValueAtTime(-6, time);

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(freq * 2, time);
    oscB.detune.setValueAtTime(5, time);

    const octTrim = ctx.createGain();
    octTrim.gain.setValueAtTime(0.32, time);

    // Dual vowel formant filters ("oo" ~520Hz + ethereal "ah" ~1180Hz)
    const formant1 = ctx.createBiquadFilter();
    formant1.type = 'bandpass';
    formant1.frequency.setValueAtTime(520, time);
    formant1.Q.setValueAtTime(2.6, time);

    const formant2 = ctx.createBiquadFilter();
    formant2.type = 'bandpass';
    formant2.frequency.setValueAtTime(1180, time);
    formant2.Q.setValueAtTime(3.2, time);

    const env = ctx.createGain();
    const attack = Math.min(1.2, duration * 0.3);
    const release = 1.3;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gain, time + attack);
    env.gain.setValueAtTime(gain * 0.88, time + duration * 0.72);
    env.gain.linearRampToValueAtTime(0.0001, time + duration + release);

    oscA.connect(formant1);
    oscA.connect(formant2);
    oscB.connect(octTrim);
    octTrim.connect(formant1);
    octTrim.connect(formant2);

    formant1.connect(env);
    formant2.connect(env);
    this.routeWithPan(ctx, env, dryOut, wetOut, pan, time);

    oscA.start(time);
    oscB.start(time);
    oscA.stop(time + duration + release + 0.05);
    oscB.stop(time + duration + release + 0.05);
    if (bus) {
      this.trackBusOscillator(bus, oscA);
      this.trackBusOscillator(bus, oscB);
    }
  }

  private scheduleOrganChord(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    chord: readonly number[],
    duration: number,
    gain: number,
    cutoffHz: number,
  ): void {
    const count = chord.length;
    if (count === 0) return;
    const perNote = gain / Math.sqrt(count);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz * 0.55, time);
    filter.frequency.linearRampToValueAtTime(cutoffHz, time + Math.min(0.65, duration * 0.25));
    filter.frequency.linearRampToValueAtTime(cutoffHz * 0.72, time + duration);
    filter.Q.setValueAtTime(0.9, time);

    const env = ctx.createGain();
    const attack = Math.min(0.55, duration * 0.18);
    const release = 0.95;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(perNote, time + attack);
    env.gain.setValueAtTime(perNote * 0.85, time + duration * 0.82);
    env.gain.linearRampToValueAtTime(0.0001, time + duration + release);

    filter.connect(env);
    env.connect(bus.dryGain);
    env.connect(bus.wetGain);

    for (let i = 0; i < count; i++) {
      const freq = midiToHz(chord[i]);

      const body = ctx.createOscillator();
      body.type = 'triangle';
      body.frequency.setValueAtTime(freq, time);

      const reed = ctx.createOscillator();
      reed.type = 'sawtooth';
      reed.frequency.setValueAtTime(freq, time);
      reed.detune.setValueAtTime(i % 2 === 0 ? 4 : -4, time);

      const reedTrim = ctx.createGain();
      reedTrim.gain.setValueAtTime(0.42, time);

      body.connect(filter);
      reed.connect(reedTrim);
      reedTrim.connect(filter);

      body.start(time);
      reed.start(time);
      body.stop(time + duration + release + 0.05);
      reed.stop(time + duration + release + 0.05);
      this.trackBusOscillator(bus, body);
      this.trackBusOscillator(bus, reed);
    }
  }

  private playCelestaRaw(
    ctx: AudioContext,
    dryOut: AudioNode,
    wetOut: AudioNode,
    time: number,
    freq: number,
    duration: number,
    velocity: number,
    pan: number,
  ): void {
    // Velvety bell / celesta: pure sine fundamental + gentle 3rd harmonic overtone + soft shimmer
    const fund = ctx.createOscillator();
    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, time);

    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 3.0, time);

    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(freq * 2.003, time);

    const fundEnv = ctx.createGain();
    fundEnv.gain.setValueAtTime(0.0001, time);
    fundEnv.gain.linearRampToValueAtTime(velocity, time + 0.009);
    fundEnv.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    const overEnv = ctx.createGain();
    overEnv.gain.setValueAtTime(0.0001, time);
    overEnv.gain.linearRampToValueAtTime(velocity * 0.14, time + 0.006);
    overEnv.gain.exponentialRampToValueAtTime(0.0001, time + duration * 0.36);

    const shimEnv = ctx.createGain();
    shimEnv.gain.setValueAtTime(0.0001, time);
    shimEnv.gain.linearRampToValueAtTime(velocity * 0.08, time + 0.012);
    shimEnv.gain.exponentialRampToValueAtTime(0.0001, time + duration * 0.6);

    const mix = ctx.createGain();
    mix.gain.setValueAtTime(1.0, time);

    fund.connect(fundEnv);
    overtone.connect(overEnv);
    shimmer.connect(shimEnv);
    fundEnv.connect(mix);
    overEnv.connect(mix);
    shimEnv.connect(mix);

    this.routeWithPan(ctx, mix, dryOut, wetOut, pan, time);

    fund.start(time);
    overtone.start(time);
    shimmer.start(time);
    fund.stop(time + duration + 0.04);
    overtone.stop(time + duration * 0.4 + 0.04);
    shimmer.stop(time + duration * 0.65 + 0.04);
  }

  private playPluckedString(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    freq: number,
    duration: number,
    velocity: number,
    brightnessHz: number,
    pan: number,
  ): void {
    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(freq, time);

    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, time);
    saw.detune.setValueAtTime(3.5, time);

    const sawTrim = ctx.createGain();
    sawTrim.gain.setValueAtTime(0.36, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(1.8, time);
    const settleHz = Math.max(280, Math.min(1400, freq * 1.45));
    filter.frequency.setValueAtTime(brightnessHz, time);
    filter.frequency.exponentialRampToValueAtTime(settleHz, time + Math.min(0.28, duration * 0.5));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    tri.connect(filter);
    saw.connect(sawTrim);
    sawTrim.connect(filter);
    filter.connect(env);

    this.routeWithPan(ctx, env, bus.dryGain, bus.wetGain, pan, time);

    tri.start(time);
    saw.start(time);
    tri.stop(time + duration + 0.04);
    saw.stop(time + duration + 0.04);
  }

  private playCelloBass(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    freq: number,
    duration: number,
    velocity: number,
    isDriving: boolean,
  ): void {
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, time);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    const subFreq = freq > 72 ? freq * 0.5 : freq;
    sub.frequency.setValueAtTime(subFreq, time);

    const subTrim = ctx.createGain();
    subTrim.gain.setValueAtTime(0.55, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = isDriving ? Math.max(360, freq * 5.2) : Math.max(240, freq * 3.4);
    filter.frequency.setValueAtTime(cutoff, time);
    filter.Q.setValueAtTime(1.3, time);

    if (!isDriving) {
      // Subtle expressive cello vibrato on sustained drones
      const vib = ctx.createOscillator();
      const vibGain = ctx.createGain();
      vib.type = 'sine';
      vib.frequency.setValueAtTime(4.4, time);
      vibGain.gain.setValueAtTime(4.5, time);
      vib.connect(vibGain);
      vibGain.connect(saw.detune);
      vib.start(time);
      vib.stop(time + duration + 0.35);
      this.trackBusOscillator(bus, vib);
    }

    const env = ctx.createGain();
    const attack = isDriving ? 0.018 : Math.min(0.42, duration * 0.2);
    const release = isDriving ? 0.08 : 0.35;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + attack);
    env.gain.setValueAtTime(velocity * (isDriving ? 0.72 : 0.88), time + duration * 0.72);
    env.gain.linearRampToValueAtTime(0.0001, time + duration + release);

    saw.connect(filter);
    sub.connect(subTrim);
    subTrim.connect(filter);
    filter.connect(env);

    env.connect(bus.dryGain);
    if (!isDriving) {
      // Light bass reverb only on slow drones; keep boss bass punchy and dry
      const wetTrim = ctx.createGain();
      wetTrim.gain.setValueAtTime(0.25, time);
      env.connect(wetTrim);
      wetTrim.connect(bus.wetGain);
    }

    saw.start(time);
    sub.start(time);
    saw.stop(time + duration + release + 0.05);
    sub.stop(time + duration + release + 0.05);
    if (!isDriving) {
      this.trackBusOscillator(bus, saw);
      this.trackBusOscillator(bus, sub);
    }
  }

  private playWindFlute(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    freq: number,
    duration: number,
    velocity: number,
    pan: number,
  ): void {
    // Breathy shakuhachi / wind-flute with gentle pitch bend-in and air transient
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(freq * 0.974, time);
    tone.frequency.exponentialRampToValueAtTime(freq, time + 0.14);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(freq * 1.948, time);
    harmonic.frequency.exponentialRampToValueAtTime(freq * 2.0, time + 0.14);

    const harmTrim = ctx.createGain();
    harmTrim.gain.setValueAtTime(0.11, time);

    const vib = ctx.createOscillator();
    const vibDepth = ctx.createGain();
    vib.type = 'sine';
    vib.frequency.setValueAtTime(5.1, time);
    vibDepth.gain.setValueAtTime(0.0001, time);
    vibDepth.gain.linearRampToValueAtTime(9.0, time + 0.35);
    vib.connect(vibDepth);
    vibDepth.connect(tone.detune);

    const env = ctx.createGain();
    const attack = Math.min(0.22, duration * 0.25);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + attack);
    env.gain.setValueAtTime(velocity * 0.85, time + duration * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    tone.connect(env);
    harmonic.connect(harmTrim);
    harmTrim.connect(env);

    // Soft bamboo air breath using pre-allocated noise buffer
    if (this.noiseBuffer) {
      const breath = ctx.createBufferSource();
      breath.buffer = this.noiseBuffer;
      breath.loop = true;

      const breathBp = ctx.createBiquadFilter();
      breathBp.type = 'bandpass';
      breathBp.frequency.setValueAtTime(Math.min(4200, freq * 1.6), time);
      breathBp.Q.setValueAtTime(4.8, time);

      const breathGain = ctx.createGain();
      breathGain.gain.setValueAtTime(0.0001, time);
      breathGain.gain.linearRampToValueAtTime(velocity * 0.12, time + 0.12);
      breathGain.gain.exponentialRampToValueAtTime(0.0001, time + duration * 0.85);

      breath.connect(breathBp);
      breathBp.connect(breathGain);
      breathGain.connect(env);
      breath.start(time);
      breath.stop(time + duration + 0.04);
    }

    this.routeWithPan(ctx, env, bus.dryGain, bus.wetGain, pan, time);

    tone.start(time);
    harmonic.start(time);
    vib.start(time);
    tone.stop(time + duration + 0.04);
    harmonic.stop(time + duration + 0.04);
    vib.stop(time + duration + 0.04);
  }

  private playBrassOrganRaw(
    ctx: AudioContext,
    dryOut: AudioNode,
    wetOut: AudioNode,
    time: number,
    freq: number,
    duration: number,
    velocity: number,
    pan: number,
    isStaccato: boolean,
  ): void {
    const sawA = ctx.createOscillator();
    sawA.type = 'sawtooth';
    sawA.frequency.setValueAtTime(freq, time);
    sawA.detune.setValueAtTime(-5, time);

    const sawB = ctx.createOscillator();
    sawB.type = 'sawtooth';
    sawB.frequency.setValueAtTime(freq, time);
    sawB.detune.setValueAtTime(5, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(1.2, time);
    const bloomPeak = isStaccato ? 2200 : 1850;
    const bloomTime = isStaccato ? 0.045 : Math.min(0.36, duration * 0.35);
    filter.frequency.setValueAtTime(340, time);
    filter.frequency.linearRampToValueAtTime(bloomPeak, time + bloomTime);
    filter.frequency.exponentialRampToValueAtTime(780, time + duration);

    const env = ctx.createGain();
    const attack = isStaccato ? 0.015 : Math.min(0.24, duration * 0.25);
    const release = isStaccato ? 0.12 : 0.45;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + attack);
    env.gain.setValueAtTime(velocity * 0.82, time + duration * 0.72);
    env.gain.linearRampToValueAtTime(0.0001, time + duration + release);

    sawA.connect(filter);
    sawB.connect(filter);
    filter.connect(env);

    this.routeWithPan(ctx, env, dryOut, wetOut, pan, time);

    sawA.start(time);
    sawB.start(time);
    sawA.stop(time + duration + release + 0.05);
    sawB.stop(time + duration + release + 0.05);
  }

  private playCathedralTollRaw(
    ctx: AudioContext,
    dryOut: AudioNode,
    wetOut: AudioNode,
    time: number,
    freq: number,
    duration: number,
    velocity: number,
  ): void {
    // Authentic minor-3rd cathedral bell partials: 1.0 (hum), 2.0 (prime), 2.4 (minor 3rd), 3.0 (fifth)
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1750, time);
    lp.Q.setValueAtTime(0.7, time);

    lp.connect(dryOut);
    lp.connect(wetOut);

    this.spawnBellPartial(ctx, lp, time, freq * 1.0, duration, velocity * 0.7);
    this.spawnBellPartial(ctx, lp, time, freq * 2.0, duration * 0.72, velocity * 0.42);
    this.spawnBellPartial(ctx, lp, time, freq * 2.4, duration * 0.5, velocity * 0.28);
    this.spawnBellPartial(ctx, lp, time, freq * 3.0, duration * 0.34, velocity * 0.18);
  }

  private spawnBellPartial(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    duration: number,
    amp: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + duration + 0.04);
  }

  private playTaikoRaw(
    ctx: AudioContext,
    dryOut: AudioNode,
    wetOut: AudioNode,
    time: number,
    velocity: number,
    isAccent: boolean,
    isLow: boolean,
  ): void {
    // Pitch-dropping orchestral taiko sine body
    const body = ctx.createOscillator();
    body.type = 'sine';
    const startHz = isLow ? 108 : 158;
    const endHz = isLow ? 44 : 68;
    body.frequency.setValueAtTime(startHz, time);
    body.frequency.exponentialRampToValueAtTime(endHz, time + 0.14);

    const bodyEnv = ctx.createGain();
    const decay = isLow ? 0.56 : 0.34;
    bodyEnv.gain.setValueAtTime(0.0001, time);
    bodyEnv.gain.linearRampToValueAtTime(velocity, time + 0.004);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    body.connect(bodyEnv);
    bodyEnv.connect(dryOut);

    const wetSend = ctx.createGain();
    wetSend.gain.setValueAtTime(0.32, time);
    bodyEnv.connect(wetSend);
    wetSend.connect(wetOut);

    body.start(time);
    body.stop(time + decay + 0.04);

    // Bandpassed drum skin transient using pre-allocated noise buffer
    if (this.noiseBuffer) {
      const skin = ctx.createBufferSource();
      skin.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isAccent ? 980 : 620, time);
      bp.Q.setValueAtTime(1.6, time);

      const skinEnv = ctx.createGain();
      skinEnv.gain.setValueAtTime(0.0001, time);
      skinEnv.gain.linearRampToValueAtTime(velocity * (isAccent ? 0.52 : 0.34), time + 0.003);
      skinEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.075);

      skin.connect(bp);
      bp.connect(skinEnv);
      skinEnv.connect(dryOut);
      skinEnv.connect(wetSend);

      skin.start(time);
      skin.stop(time + 0.09);
    }
  }

  private playMetallicPerc(
    ctx: AudioContext,
    bus: MoodBus,
    time: number,
    velocity: number,
    isAnvil: boolean,
  ): void {
    if (!isAnvil) {
      // Crisp war shaker
      if (!this.noiseBuffer) return;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(5600, time);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, time);
      env.gain.linearRampToValueAtTime(velocity, time + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

      src.connect(hp);
      hp.connect(env);
      env.connect(bus.dryGain);
      src.start(time);
      src.stop(time + 0.055);
      return;
    }

    // Metallic war anvil clang: 3 inharmonic partials + crisp noise strike
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2150, time);
    bp.Q.setValueAtTime(1.8, time);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.34);

    bp.connect(env);
    env.connect(bus.dryGain);
    env.connect(bus.wetGain);

    this.spawnMetallicPartial(ctx, bp, time, 690, 0.34);
    this.spawnMetallicPartial(ctx, bp, time, 1018, 0.28);
    this.spawnMetallicPartial(ctx, bp, time, 1510, 0.22);

    if (this.noiseBuffer) {
      const hit = ctx.createBufferSource();
      hit.buffer = this.noiseBuffer;
      const hitGain = ctx.createGain();
      hitGain.gain.setValueAtTime(0.55, time);
      hitGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.035);
      hit.connect(hitGain);
      hitGain.connect(bp);
      hit.start(time);
      hit.stop(time + 0.045);
    }
  }

  private spawnMetallicPartial(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    duration: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, time);
    osc.connect(dest);
    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  private routeWithPan(
    ctx: AudioContext,
    source: AudioNode,
    dryOut: AudioNode,
    wetOut: AudioNode,
    pan: number,
    time: number,
  ): void {
    try {
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        const clamped = pan < -1 ? -1 : pan > 1 ? 1 : pan;
        panner.pan.setValueAtTime(clamped, time);
        source.connect(panner);
        panner.connect(dryOut);
        panner.connect(wetOut);
        return;
      }
    } catch {
      // Fallback to unpanned routing.
    }
    source.connect(dryOut);
    source.connect(wetOut);
  }
}
