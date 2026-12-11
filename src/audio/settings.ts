export interface AudioSettings {
  readonly muted: boolean;
  /** Linear bus level `0..1` (`0` = off). */
  readonly music: number;
  readonly sfx: number;
}

export type AudioSettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const AUDIO_SETTINGS_KEY = 'krunked.audio.v3';
/** Music defaulted to 10% under this key. Like v1, read once to migrate, never written again. */
export const AUDIO_SETTINGS_V2_KEY = 'krunked.audio.v2';
const V2_DEFAULT_MUSIC = 0.1;
/** Music defaulted to 100% under this one. */
export const LEGACY_AUDIO_SETTINGS_KEY = 'krunked.audio.v1';
/** Music cushions the early game but sits well under the effects, so hits, gems, and chests stay front of mix. */
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { muted: false, music: 0.2, sfx: 1 };

/** Thumb-friendly tap cycle: full -> medium -> low -> off -> full. */
const AUDIO_LEVELS: readonly number[] = [1, 0.66, 0.33, 0];

export function nextAudioLevel(level: number): number {
  return AUDIO_LEVELS.find((candidate) => candidate < level - 0.01) ?? 1;
}

/** Music climbs from its quiet default instead: the first tap must not jump to silence or full blast. */
const MUSIC_LEVELS: readonly number[] = [0.1, 0.2, 0.33, 0.66, 1];

export function nextMusicLevel(level: number): number {
  return MUSIC_LEVELS.find((candidate) => candidate > level + 0.01) ?? 0;
}

function sanitizeLevel(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

function readSettings(storage: AudioSettingsStorage | null, key: string): AudioSettings | null {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(key) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return null;
    const data = raw as Record<string, unknown>;
    return {
      muted: data['muted'] === true,
      music: sanitizeLevel(data['music'], DEFAULT_AUDIO_SETTINGS.music),
      sfx: sanitizeLevel(data['sfx'], DEFAULT_AUDIO_SETTINGS.sfx),
    };
  } catch {
    return null;
  }
}

export function loadAudioSettings(storage: AudioSettingsStorage | null): AudioSettings {
  const saved = readSettings(storage, AUDIO_SETTINGS_KEY);
  if (saved) return saved;
  const v2 = readSettings(storage, AUDIO_SETTINGS_V2_KEY);
  // Only the old default moves up; any other level was the player's own choice
  if (v2) return v2.music === V2_DEFAULT_MUSIC ? { ...v2, music: DEFAULT_AUDIO_SETTINGS.music } : v2;
  const legacy = readSettings(storage, LEGACY_AUDIO_SETTINGS_KEY);
  // Old levels were picked against a louder default: cap them at the new one, and keep "off" off
  return legacy ? { ...legacy, music: Math.min(legacy.music, DEFAULT_AUDIO_SETTINGS.music) } : DEFAULT_AUDIO_SETTINGS;
}

export function saveAudioSettings(storage: AudioSettingsStorage | null, settings: AudioSettings): void {
  try {
    storage?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing / quota errors: settings simply stay in-memory for this session
  }
}
