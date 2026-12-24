import type {
  AppState,
  ArterySnapshot,
  BoneSnapshot,
  FocusRegion,
  GameSettings,
  InjuryEntry,
  Vitals,
  WeaponDefinition,
  WeaponId,
  WoundData,
} from './contracts';

/** Tous les événements qui circulent entre les modules. */
export interface GameEventMap {
  'app:state': { state: AppState; previous: AppState };

  // Demandes d'interface (émises par les HUD / menus, traitées par l'orchestrateur)
  'app:play-requested': Record<string, never>;
  'app:resume-requested': Record<string, never>;
  'app:menu-requested': Record<string, never>;
  'app:pause-requested': Record<string, never>;
  'subject:reset-requested': Record<string, never>;
  'scanner:toggle-requested': Record<string, never>;
  'settings:changed': GameSettings;

  // Ragdoll
  'subject:released': { reason: 'impact' | 'grapple' | 'explosion' };
  'subject:reset': Record<string, never>;
  'subject:died': { cause: string };
  'bone:fractured': {
    bone: BoneSnapshot;
    previous: string;
    cause: string;
  };
  'artery:severed': { artery: ArterySnapshot };
  'wound:added': { wound: WoundData };
  'vitals:heartbeat': { bpm: number; alive: boolean };

  // Scanner / caméra
  'scanner:active': { active: boolean };
  'camera:focus': { region: FocusRegion };
  'camera:reset-view': Record<string, never>;

  // Armes
  'weapon:selected': { weapon: WeaponDefinition };
  'weapon:hit': {
    weapon: WeaponDefinition;
    wounds: WoundData[];
    boneStates: { boneId: string; state: string }[];
    killed: boolean;
  };
  'weapon:missed': { weapon: WeaponDefinition };
  'grapple:started': { partLabel: string };
  'grapple:ended': Record<string, never>;
  'hint:changed': { text: string };

  // Audio procédural
  'audio:ui': { kind: 'click' | 'confirm' | 'close' | 'toggle' };
  'audio:swing': { heavy: boolean };
  'audio:shot': { kind: 'pistol' | 'shotgun' };
  'audio:flesh': { kind: 'blunt' | 'cut' | 'ballistic' };
  'audio:bone': { severity: 'hairline' | 'fracture' | 'open' };
  'audio:death': Record<string, never>;
  'audio:release': Record<string, never>;
}
