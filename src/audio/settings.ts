export interface AudioSettings {
  readonly muted: boolean;
  /** Linear bus level `0..1` (`0` = off). */
  readonly music: number;
  readonly sfx: number;
}

export type AudioSettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const AUDIO_SETTINGS_KEY = 'krunked.audio.v1';
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { muted: false, music: 1, sfx: 1 };

/** Thumb-friendly tap cycle: full -> medium -> low -> off -> full. */
const AUDIO_LEVELS: readonly number[] = [1, 0.66, 0.33, 0];

export function nextAudioLevel(level: number): number {
  return AUDIO_LEVELS.find((candidate) => candidate < level - 0.01) ?? 1;
}

function sanitizeLevel(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

export function loadAudioSettings(storage: AudioSettingsStorage | null): AudioSettings {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(AUDIO_SETTINGS_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return DEFAULT_AUDIO_SETTINGS;
    const data = raw as Record<string, unknown>;
    return {
      muted: data['muted'] === true,
      music: sanitizeLevel(data['music'], DEFAULT_AUDIO_SETTINGS.music),
      sfx: sanitizeLevel(data['sfx'], DEFAULT_AUDIO_SETTINGS.sfx),
    };
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

export function saveAudioSettings(storage: AudioSettingsStorage | null, settings: AudioSettings): void {
  try {
    storage?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing / quota errors: settings simply stay in-memory for this session
  }
}
