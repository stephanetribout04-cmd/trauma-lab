/**
 * TRAUMA//LAB — Contrats partagés entre les 5 modules.
 * Aucun module n'importe le code interne d'un autre module :
 * ils communiquent par ces types et par l'EventBus.
 */

export type AppState = 'menu' | 'playing' | 'paused';
export type QualityLevel = 'mobile' | 'high';

export interface GameSettings {
  quality: QualityLevel;
  /** Multiplicateur de gore : 0.5 = 50 %, 2 = 200 %. */
  bloodAmount: number;
  /** Volume général : 0..100. */
  volume: number;
}

export type PartId =
  | 'head'
  | 'neck'
  | 'chest'
  | 'abdomen'
  | 'pelvis'
  | 'shoulderL'
  | 'shoulderR'
  | 'upperArmL'
  | 'upperArmR'
  | 'forearmL'
  | 'forearmR'
  | 'handL'
  | 'handR'
  | 'thighL'
  | 'thighR'
  | 'shinL'
  | 'shinR'
  | 'footL'
  | 'footR';

export type BoneState = 'intact' | 'hairline' | 'fracture' | 'open';
export type WoundKind =
  | 'bruise'
  | 'cut'
  | 'gunshot_entry'
  | 'gunshot_exit'
  | 'open_fracture'
  | 'hemorrhage';
export type TraumaCause = 'blunt' | 'cut' | 'ballistic' | 'explosion' | 'fall' | 'artery';
export type WoundProfile = 'blunt' | 'cut' | 'ballistic';

export interface WoundData {
  id: number;
  kind: WoundKind;
  partId: PartId;
  /** Titre court, ex. « Fémur gauche ». */
  title: string;
  /** Statut, ex. « FRACTURE OUVERTE ». */
  status: string;
  /** 1 = léger, 2 = sérieux, 3 = critique. */
  severity: 1 | 2 | 3;
  /** Débit initial en L/s. */
  bleedRate: number;
  /** Débit courant (diminue avec la coagulation). */
  currentBleed: number;
  /** Saignement artériel : pulsé par le cœur. */
  pulse: boolean;
  age: number;
  clotSeconds: number;
  localPoint: [number, number, number];
  localNormal: [number, number, number];
  /** Direction mondiale de l'impact (pour les projections directionnelles). */
  impactDir: [number, number, number] | null;
  impactSpeed: number;
  pellets: number;
  /** Échelle visuelle de la plaie. */
  size: number;
}

export interface InjuryEntry {
  id: string;
  title: string;
  status: string;
  severity: 1 | 2 | 3;
  bleeding: boolean;
  source: 'bone' | 'wound';
}

export type BodyStatusKey = 'stable' | 'unstable' | 'critical' | 'dead';

export interface Vitals {
  bpm: number;
  bloodLiters: number;
  bloodMaxLiters: number;
  bloodPercent: number;
  statusKey: BodyStatusKey;
  statusLabel: string;
  alive: boolean;
  totalBleedRate: number;
  heartPhase: number;
}

export type SchematicZone =
  | 'head'
  | 'neck'
  | 'torso'
  | 'pelvis'
  | 'shoulderL'
  | 'shoulderR'
  | 'upperArmL'
  | 'upperArmR'
  | 'forearmL'
  | 'forearmR'
  | 'handL'
  | 'handR'
  | 'thighL'
  | 'thighR'
  | 'kneeL'
  | 'kneeR'
  | 'shinL'
  | 'shinR'
  | 'footL'
  | 'footR';

export interface ZoneStatus {
  /** 0 sain, 1 contusion / fêlure, 2 fracture fermée, 3 fracture ouverte / hémorragie. */
  level: 0 | 1 | 2 | 3;
  bleeding: boolean;
}

export type SchematicState = Record<SchematicZone, ZoneStatus>;

export type FocusRegion = 'all' | 'head' | 'torso' | 'pelvis' | 'thighs' | 'knees' | 'shins' | 'feet';

export interface RaycastHit {
  partId: PartId;
  /** Point d'impact monde. */
  point: [number, number, number];
  /** Point d'impact dans le repère local du membre. */
  localPoint: [number, number, number];
  /** Normale d'impact dans le repère local du membre. */
  localNormal: [number, number, number];
  distance: number;
}

export interface BoneSnapshot {
  id: string;
  label: string;
  partId: PartId;
  region: FocusRegion;
  hp: number;
  maxHp: number;
  state: BoneState;
}

export interface ArterySnapshot {
  id: string;
  label: string;
  partId: PartId;
  region: FocusRegion;
  severed: boolean;
}

export type WeaponId = 'hand' | 'bat' | 'mace' | 'knife' | 'axe' | 'pistol' | 'shotgun';

export interface WeaponDefinition {
  id: WeaponId;
  name: string;
  shortName: string;
  category: 'OUTIL' | 'CONTONDANT' | 'TRANCHANT' | 'ARME À FEU';
  hint: string;
  cooldown: number;
  swingTime: number;
  /** Dégâts des tissus mous. */
  tissueDamage: number;
  /** Dégâts des os. */
  boneDamage: number;
  /** Impulsion physique en N·s. */
  impulse: number;
  woundProfile: WoundProfile;
  bleedRate: number;
  woundSize: number;
  pellets: number;
  spread: number;
  recoil: number;
  shake: number;
  sound: 'swing' | 'pistol' | 'shotgun';
  isRanged: boolean;
  autoTargetPx: number;
}

/** Requête de dégâts envoyée par l'arsenal au moteur ragdoll. */
export interface DamageRequest {
  partId: PartId;
  localPoint: [number, number, number];
  localNormal: [number, number, number];
  worldDir: [number, number, number];
  worldPoint?: [number, number, number];
  /** Impulsion en N·s appliquée au membre. */
  impulse: number;
  tissueDamage: number;
  boneDamage: number;
  woundProfile: WoundProfile;
  weaponName: string;
  bleedRate: number;
  woundSize: number;
  pellets: number;
}

export interface DamageOutcome {
  woundIds: number[];
  wounds: WoundData[];
  boneStates: { boneId: string; state: BoneState }[];
  killed: boolean;
}

export const PART_LABELS: Record<PartId, string> = {
  head: 'Tête',
  neck: 'Cou',
  chest: 'Torse',
  abdomen: 'Abdomen',
  pelvis: 'Bassin',
  shoulderL: 'Épaule gauche',
  shoulderR: 'Épaule droite',
  upperArmL: 'Bras gauche',
  upperArmR: 'Bras droit',
  forearmL: 'Avant-bras gauche',
  forearmR: 'Avant-bras droit',
  handL: 'Main gauche',
  handR: 'Main droite',
  thighL: 'Cuisse gauche',
  thighR: 'Cuisse droite',
  shinL: 'Jambe gauche',
  shinR: 'Jambe droite',
  footL: 'Pied gauche',
  footR: 'Pied droit',
};
