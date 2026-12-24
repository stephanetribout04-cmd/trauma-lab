import type { GameEventMap } from './events';
import type { EventBus } from './EventBus';
import type { GameSettings, QualityLevel } from './contracts';

const STORAGE_KEY = 'trauma-lab-settings-v1';

const DEFAULTS: GameSettings = {
  quality: 'high',
  bloodAmount: 1,
  volume: 70,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Paramètres persistants (qualité, quantité de sang, volume). */
export class SettingsStore {
  private current: GameSettings;

  constructor(private readonly bus: EventBus<GameEventMap>) {
    this.current = this.load();
  }

  private load(): GameSettings {
    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    const fallback: GameSettings = { ...DEFAULTS, quality: coarse ? 'mobile' : 'high' };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      return this.sanitize({ ...fallback, ...parsed });
    } catch {
      return fallback;
    }
  }

  private sanitize(input: GameSettings): GameSettings {
    const quality: QualityLevel = input.quality === 'mobile' ? 'mobile' : 'high';
    return {
      quality,
      bloodAmount: clamp(Number(input.bloodAmount) || 1, 0.5, 2),
      volume: clamp(Number(input.volume), 0, 100),
    };
  }

  get(): GameSettings {
    return { ...this.current };
  }

  update(patch: Partial<GameSettings>): GameSettings {
    this.current = this.sanitize({ ...this.current, ...patch });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch {
      /* stockage indisponible : on garde les réglages en mémoire */
    }
    const snapshot = this.get();
    this.bus.emit('settings:changed', snapshot);
    return snapshot;
  }
}
