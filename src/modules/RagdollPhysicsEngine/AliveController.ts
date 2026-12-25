import * as THREE from 'three';
import type { PartId } from '../../core/contracts';
import { JOINT_DEFS, REST_POSES } from './anatomy';

type V3 = [number, number, number];
type Quat = [number, number, number, number];

export type ReactionKind = 'leg' | 'arm' | 'torso' | 'pelvis' | 'head' | 'neck';

export interface ReactionSpec {
  kind: ReactionKind;
  side: 'L' | 'R' | null;
}

/** Reçoit la pose calculée de chaque membre (corps cinématiques). */
export type AlivePoseSink = (
  id: PartId,
  x: number, y: number, z: number,
  qx: number, qy: number, qz: number, qw: number,
) => void;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Zone du corps touchée → type de réaction douloureuse. */
export function reactionSpecFor(partId: PartId): ReactionSpec {
  switch (partId) {
    case 'head': return { kind: 'head', side: null };
    case 'neck': return { kind: 'neck', side: null };
    case 'chest':
    case 'abdomen': return { kind: 'torso', side: null };
    case 'pelvis': return { kind: 'pelvis', side: null };
    case 'shoulderL':
    case 'upperArmL':
    case 'forearmL':
    case 'handL': return { kind: 'arm', side: 'L' };
    case 'shoulderR':
    case 'upperArmR':
    case 'forearmR':
    case 'handR': return { kind: 'arm', side: 'R' };
    case 'thighL':
    case 'shinL':
    case 'footL': return { kind: 'leg', side: 'L' };
    default: return { kind: 'leg', side: 'R' };
  }
}

/**
 * Os dont la fracture (fermée ou ouverte) fait perdre l'équilibre au sujet.
 * Une fracture du genou ou du pied ne le couche pas : il boite et protège sa jambe.
 */
export const COLLAPSE_BONES = new Set<string>([
  'colonne_cervicale', 'colonne_thoracique', 'colonne_lombaire', 'bassin',
  'femur_G', 'femur_D', 'tibia_G', 'tibia_D',
]);

// ────────────────────────────────────────────────────────────────────────────
//  CANAUX DE POSE (18 groupes de 3 nombres)
// ────────────────────────────────────────────────────────────────────────────

const CH = {
  pelvisPos: 0, pelvisRot: 3,
  abdomen: 6, chest: 9, neck: 12, head: 15,
  shoulderL: 18, wristL: 21, poleL: 24,
  shoulderR: 27, wristR: 30, poleR: 33,
  ankleL: 36, footL: 39, kneeL: 42,
  ankleR: 45, footR: 48, kneeR: 51,
} as const;
const N = 54;

// Raideurs / amortissements des ressorts par groupe de canaux (fréquence ω, amortissement ζ).
const SPRING_K = new Float32Array(N);
const SPRING_C = new Float32Array(N);
function springRange(from: number, to: number, omega: number, zeta: number): void {
  const k = omega * omega;
  const c = 2 * zeta * omega;
  for (let i = from; i < to; i++) {
    SPRING_K[i] = k;
    SPRING_C[i] = c;
  }
}
springRange(0, 3, 8.2, 0.42);   // bassin : position (balancement, recul)
springRange(3, 6, 9.0, 0.5);    // bassin : rotation
springRange(6, 18, 12.5, 0.72); // colonne / tête
springRange(18, 36, 16.5, 0.76); // bras (cible de main)
springRange(36, 54, 15.5, 0.8);  // jambes (cible de cheville)

function setV(p: Float32Array, i: number, x: number, y: number, z: number): void {
  p[i] = x;
  p[i + 1] = y;
  p[i + 2] = z;
}

/** Écrit un bras ; les valeurs sont données côté gauche et reflétées pour le côté droit. */
function setArm(p: Float32Array, side: number, shoulder: V3, wrist: V3, pole: V3): void {
  const o = side > 0 ? CH.shoulderL : CH.shoulderR;
  setV(p, o, shoulder[0], shoulder[1] * side, shoulder[2] * side);
  setV(p, o + 3, wrist[0] * side, wrist[1], wrist[2]);
  setV(p, o + 6, pole[0] * side, pole[1], pole[2]);
}

/** Écrit une jambe ; valeurs données côté gauche, reflétées pour le côté droit. */
function setLeg(p: Float32Array, side: number, ankle: V3, foot: V3, pole: V3): void {
  const o = side > 0 ? CH.ankleL : CH.ankleR;
  setV(p, o, ankle[0] * side, ankle[1], ankle[2]);
  setV(p, o + 3, foot[0], foot[1] * side, foot[2] * side);
  setV(p, o + 6, pole[0] * side, pole[1], pole[2]);
}

// ────────────────────────────────────────────────────────────────────────────
//  POSES DE RÉACTION
// ────────────────────────────────────────────────────────────────────────────

function buildNeutral(): Float32Array {
  const p = new Float32Array(N);
  setV(p, CH.pelvisPos, 0, -0.02, 0);
  setArm(p, 1, [0, 0, 0], [0.275, 0.9, 0.055], [0.45, -0.1, -1]);
  setArm(p, -1, [0, 0, 0], [0.275, 0.9, 0.055], [0.45, -0.01, -1]);
  setLeg(p, 1, [0.1, 0.085, 0.008], [0, 0, 0], [0.26, 0, 1]);
  setLeg(p, -1, [0.1, 0.085, 0.008], [0, 0, 0], [0.26, 0, 1]);
  return p;
}
const NEUTRAL = buildNeutral();

/** Coup à la jambe : il plie le genou, décolle le pied blessé et agrippe sa cuisse à deux mains. */
function poseHurtLeg(side: 1 | -1): Float32Array {
  const s: 1 | -1 = side;
  const p = new Float32Array(NEUTRAL);
  setV(p, CH.pelvisPos, -0.055 * s, -0.17, -0.02);
  setV(p, CH.pelvisRot, 0.14, 0.06 * s, -0.11 * s);
  setV(p, CH.abdomen, 0.34, 0.05 * s, -0.07 * s);
  setV(p, CH.chest, 0.34, 0.06 * s, -0.09 * s);
  setV(p, CH.neck, 0.22, -0.03 * s, 0.03 * s);
  setV(p, CH.head, 0.18, -0.05 * s, 0.05 * s);
  setArm(p, s, [0.04, 0, 0], [0.20, 0.71, 0.42], [0.65, -0.3, -0.7]);
  setArm(p, -s, [0.04, 0, 0], [0.015, 0.70, 0.40], [0.40, -0.5, -0.8]);
  setLeg(p, s, [0.13, 0.30, 0.15], [0.30, 0, 0.06], [0.35, 0.1, 1.0]);
  setLeg(p, -s, [0.10, 0.085, 0.008], [0, 0, 0], [0.22, 0, 1]);
  return p;
}

/** Coup au bras : il ramène le bras blessé contre lui et le maintient de l'autre main. */
function poseHurtArm(side: 1 | -1): Float32Array {
  const s: 1 | -1 = side;
  const p = new Float32Array(NEUTRAL);
  setV(p, CH.pelvisPos, 0.02 * s, -0.07, -0.012);
  setV(p, CH.pelvisRot, 0.08, -0.10 * s, -0.06 * s);
  setV(p, CH.abdomen, 0.20, -0.08 * s, -0.03 * s);
  setV(p, CH.chest, 0.24, -0.14 * s, -0.06 * s);
  setV(p, CH.neck, 0.18, 0.05 * s, 0.02 * s);
  setV(p, CH.head, 0.16, 0.12 * s, 0.06 * s);
  setArm(p, s, [0.06, 0, 0], [0.035, 1.07, 0.25], [0.75, -0.55, -0.55]);
  setArm(p, -s, [0.04, 0, 0], [0.05, 1.16, 0.265], [0.75, -0.55, -0.55]);
  setLeg(p, s, [0.1, 0.085, 0.008], [0, 0, 0], [0.22, 0, 1]);
  setLeg(p, -s, [0.1, 0.085, 0.008], [0, 0, 0], [0.22, 0, 1]);
  return p;
}

/** Coup au torse : il se plie en avant, les bras croisés sur la poitrine / le ventre. */
function poseHurtTorso(): Float32Array {
  const p = new Float32Array(NEUTRAL);
  setV(p, CH.pelvisPos, 0, -0.10, -0.025);
  setV(p, CH.pelvisRot, 0.12, 0, 0.02);
  setV(p, CH.abdomen, 0.28, 0, 0);
  setV(p, CH.chest, 0.26, 0, 0);
  setV(p, CH.neck, 0.20, 0, 0);
  setV(p, CH.head, 0.12, 0, 0);
  setArm(p, 1, [0.05, 0, 0], [0.04, 1.07, 0.255], [0.75, -0.55, -0.55]);
  setArm(p, -1, [0.05, 0, 0], [0.04, 1.16, 0.265], [0.75, -0.55, -0.55]);
  setLeg(p, 1, [0.1, 0.085, 0.008], [0, 0, 0], [0.26, 0, 1]);
  setLeg(p, -1, [0.1, 0.085, 0.008], [0, 0, 0], [0.26, 0, 1]);
  return p;
}

/** Coup au bassin : genoux fléchis, mains sur le bas-ventre. */
function poseHurtPelvis(): Float32Array {
  const p = new Float32Array(NEUTRAL);
  setV(p, CH.pelvisPos, 0, -0.17, -0.03);
  setV(p, CH.pelvisRot, 0.20, 0, 0);
  setV(p, CH.abdomen, 0.26, 0, 0);
  setV(p, CH.chest, 0.24, 0, 0);
  setV(p, CH.neck, 0.22, 0, 0);
  setV(p, CH.head, 0.16, 0, 0);
  setArm(p, 1, [0.04, 0, 0], [0.065, 0.94, 0.205], [0.8, -0.35, -0.55]);
  setArm(p, -1, [0.04, 0, 0], [0.065, 0.95, 0.215], [0.8, -0.35, -0.55]);
  setLeg(p, 1, [0.1, 0.085, 0.008], [0, 0, 0], [0.34, 0, 1]);
  setLeg(p, -1, [0.1, 0.085, 0.008], [0, 0, 0], [0.34, 0, 1]);
  return p;
}

/** Coup à la tête : les deux mains sur le crâne, tête baissée. */
function poseHurtHead(): Float32Array {
  const p = new Float32Array(NEUTRAL);
  setV(p, CH.pelvisPos, 0, -0.09, -0.02);
  setV(p, CH.pelvisRot, 0.08, 0, 0.03);
  setV(p, CH.abdomen, 0.18, 0, 0);
  setV(p, CH.chest, 0.20, 0, 0);
  setV(p, CH.neck, 0.16, 0, 0);
  setV(p, CH.head, 0.12, 0, 0);
  setArm(p, 1, [0.12, 0.05, 0], [0.125, 1.56, 0.25], [1.0, 0.15, 0.3]);
  setArm(p, -1, [0.12, 0.05, 0], [0.125, 1.56, 0.25], [1.0, 0.15, 0.3]);
  setLeg(p, 1, [0.1, 0.085, 0.008], [0, 0, 0], [0.3, 0, 1]);
  setLeg(p, -1, [0.1, 0.085, 0.008], [0, 0, 0], [0.3, 0, 1]);
  return p;
}

/** Coup au cou : une main sur la gorge / la nuque, tête inclinée. */
function poseHurtNeck(): Float32Array {
  const p = new Float32Array(NEUTRAL);
  setV(p, CH.pelvisPos, 0, -0.07, -0.015);
  setV(p, CH.pelvisRot, 0.06, 0, 0.04);
  setV(p, CH.abdomen, 0.14, 0, 0.02);
  setV(p, CH.chest, 0.14, 0, 0.03);
  setV(p, CH.neck, 0.16, 0.12, 0.10);
  setV(p, CH.head, 0.10, 0.14, 0.08);
  setArm(p, 1, [0.06, 0, 0], [0.03, 1.52, 0.235], [0.8, -0.25, -0.55]);
  setArm(p, -1, [0.06, 0, 0], [0.03, 1.58, 0.24], [0.8, -0.1, -0.5]);
  setLeg(p, 1, [0.1, 0.085, 0.008], [0, 0, 0], [0.24, 0, 1]);
  setLeg(p, -1, [0.1, 0.085, 0.008], [0, 0, 0], [0.24, 0, 1]);
  return p;
}

function poseForSpec(spec: ReactionSpec): Float32Array {
  switch (spec.kind) {
    case 'leg': return poseHurtLeg(spec.side === 'R' ? -1 : 1);
    case 'arm': return poseHurtArm(spec.side === 'R' ? -1 : 1);
    case 'pelvis': return poseHurtPelvis();
    case 'head': return poseHurtHead();
    case 'neck': return poseHurtNeck();
    case 'torso':
    default: return poseHurtTorso();
  }
}

// ────────────────────────────────────────────────────────────────────────────
//  POSTURE DE PROTECTION AU SOL (cibles articulaires, ragdoll vivant)
// ────────────────────────────────────────────────────────────────────────────

/** Rotations relatives (Euler XYZ, radians) des articulations pour protéger la zone blessée. */
export function clutchTargetsFor(spec: ReactionSpec): [string, V3][] {
  const s = spec.side === 'R' ? -1 : 1;
  switch (spec.kind) {
    case 'leg': {
      const hurt = spec.side === 'R' ? 'R' : 'L';
      return [
        [`pelvis-thigh${hurt}`, [-1.15, 0.18 * s, -0.15 * s]],
        [`thigh${hurt}-shin${hurt}`, [1.55, 0, 0]],
        [`shin${hurt}-foot${hurt}`, [0.25, 0, 0]],
        ['pelvis-abdomen', [0.22, 0.10 * s, 0]],
        ['abdomen-chest', [0.28, 0.14 * s, 0]],
        ['chest-neck', [0.20, 0, 0]],
        ['neck-head', [0.16, 0, 0]],
        ['shoulderL-upperArmL', [-1.05, 0.25 * s, -0.50 * s]],
        ['upperArmL-forearmL', [-1.45, 0, 0]],
        ['shoulderR-upperArmR', [-1.20, 0.25 * s, -0.50 * s]],
        ['upperArmR-forearmR', [-1.30, 0, 0]],
      ];
    }
    case 'arm': {
      const hurtL = spec.side !== 'R';
      return [
        ['pelvis-abdomen', [0.20, -0.08 * s, 0]],
        ['abdomen-chest', [0.24, -0.12 * s, 0]],
        ['chest-neck', [0.14, 0, 0]],
        ['neck-head', [0.12, 0, 0]],
        ['shoulderL-upperArmL', hurtL ? [-0.60, 0, -0.30] : [-0.95, 0, -0.55]],
        ['upperArmL-forearmL', [-1.60, 0, 0]],
        ['shoulderR-upperArmR', !hurtL ? [-0.60, 0, 0.30] : [-0.95, 0, 0.55]],
        ['upperArmR-forearmR', [-1.60, 0, 0]],
        ['pelvis-thighL', [-0.28, 0, 0.06]],
        ['pelvis-thighR', [-0.28, 0, -0.06]],
        ['thighL-shinL', [0.65, 0, 0]],
        ['thighR-shinR', [0.65, 0, 0]],
      ];
    }
    case 'head':
    case 'neck': {
      return [
        ['pelvis-abdomen', [0.22, 0, 0]],
        ['abdomen-chest', [0.26, 0, 0]],
        ['chest-neck', [0.26, 0, 0]],
        ['neck-head', [0.20, 0, 0]],
        ['shoulderL-upperArmL', [-2.15, 0, -0.38]],
        ['upperArmL-forearmL', [-1.55, 0, 0]],
        ['shoulderR-upperArmR', [-2.15, 0, 0.38]],
        ['upperArmR-forearmR', [-1.55, 0, 0]],
        ['pelvis-thighL', [-0.40, 0, 0.05]],
        ['pelvis-thighR', [-0.40, 0, -0.05]],
        ['thighL-shinL', [0.85, 0, 0]],
        ['thighR-shinR', [0.85, 0, 0]],
      ];
    }
    case 'pelvis': {
      return [
        ['pelvis-abdomen', [0.30, 0, 0]],
        ['abdomen-chest', [0.32, 0, 0]],
        ['chest-neck', [0.22, 0, 0]],
        ['neck-head', [0.16, 0, 0]],
        ['shoulderL-upperArmL', [-0.55, 0, -0.42]],
        ['upperArmL-forearmL', [-1.05, 0, 0]],
        ['shoulderR-upperArmR', [-0.55, 0, 0.42]],
        ['upperArmR-forearmR', [-1.05, 0, 0]],
        ['pelvis-thighL', [-0.45, 0, 0.08]],
        ['pelvis-thighR', [-0.45, 0, -0.08]],
        ['thighL-shinL', [0.90, 0, 0]],
        ['thighR-shinR', [0.90, 0, 0]],
      ];
    }
    case 'torso':
    default:
      return [
        ['pelvis-abdomen', [0.34, 0, 0]],
        ['abdomen-chest', [0.32, 0, 0]],
        ['chest-neck', [0.22, 0, 0]],
        ['neck-head', [0.16, 0, 0]],
        ['shoulderL-upperArmL', [-0.80, 0, -0.42]],
        ['upperArmL-forearmL', [-1.60, 0, 0]],
        ['shoulderR-upperArmR', [-0.80, 0, 0.42]],
        ['upperArmR-forearmR', [-1.60, 0, 0]],
        ['pelvis-thighL', [-0.35, 0, 0.05]],
        ['pelvis-thighR', [-0.35, 0, -0.05]],
        ['thighL-shinL', [0.75, 0, 0]],
        ['thighR-shinR', [0.75, 0, 0]],
      ];
  }
}

// ────────────────────────────────────────────────────────────────────────────
//  CONTRÔLEUR : ressorts de pose + cinématique inverse (bras, jambes)
// ────────────────────────────────────────────────────────────────────────────

const ORDER: PartId[] = [
  'pelvis', 'abdomen', 'chest', 'neck', 'head',
  'shoulderL', 'upperArmL', 'forearmL', 'handL',
  'shoulderR', 'upperArmR', 'forearmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
];

interface JointInfo {
  parent: PartId;
  pivotA: THREE.Vector3;
  pivotB: THREE.Vector3;
}

/**
 * Anime le sujet vivant debout : chaque membre est piloté par une pose cible
 * (ressorts amortis) et les jambes / bras sont résolus par cinématique inverse
 * pour que les pieds restent au sol et que les mains rejoignent la zone blessée.
 */
export class AliveController {
  private readonly current = new Float32Array(N);
  private readonly target = new Float32Array(N);
  private readonly velocity = new Float32Array(N);
  private readonly work = new Float32Array(N);
  // Traction du grappin sur le sujet debout : bassin décalé, bras saisi tiré vers le pointeur.
  private readonly pull: V3 = [0, 0, 0];
  private readonly pullCur: V3 = [0, 0, 0];
  private pullArm: 0 | 1 | -1 = 0;
  private readonly handTarget = new THREE.Vector3();
  private readonly handCur = new THREE.Vector3();
  private reaction: Float32Array | null = null;
  private hold = 0;
  private time = 0;

  private readonly jointByChild = new Map<PartId, JointInfo>();
  private readonly pos = new Map<PartId, THREE.Vector3>();
  private readonly quat = new Map<PartId, THREE.Quaternion>();

  // Temporaires de calcul
  private readonly euler = new THREE.Euler();
  private readonly mat = new THREE.Matrix4();
  private readonly vS = new THREE.Vector3();
  private readonly vW = new THREE.Vector3();
  private readonly vD = new THREE.Vector3();
  private readonly vP = new THREE.Vector3();
  private readonly vE = new THREE.Vector3();
  private readonly vDir1 = new THREE.Vector3();
  private readonly vDir2 = new THREE.Vector3();
  private readonly vX = new THREE.Vector3();
  private readonly vY = new THREE.Vector3();
  private readonly vZ = new THREE.Vector3();
  private readonly vT = new THREE.Vector3();

  constructor(private readonly sink: AlivePoseSink) {
    for (const def of JOINT_DEFS) {
      this.jointByChild.set(def.child, {
        parent: def.parent,
        pivotA: new THREE.Vector3(...def.pivotA),
        pivotB: new THREE.Vector3(...def.pivotB),
      });
    }
    for (const id of ORDER) {
      const rest = REST_POSES[id];
      this.pos.set(id, new THREE.Vector3(rest[0], rest[1], rest[2]));
      this.quat.set(id, new THREE.Quaternion());
    }
    this.reset();
  }

  /** Retour à la posture neutre (debout), appliquée immédiatement. */
  reset(): void {
    this.current.set(NEUTRAL);
    this.target.set(NEUTRAL);
    this.velocity.fill(0);
    this.reaction = null;
    this.hold = 0;
    this.pull[0] = 0; this.pull[1] = 0; this.pull[2] = 0;
    this.pullCur[0] = 0; this.pullCur[1] = 0; this.pullCur[2] = 0;
    this.pullArm = 0;
    this.applyPose(this.current);
  }

  /** Grappin : décale le bassin vers (x, y, z) et, si un bras est saisi, tire sa main vers `hand`. */
  setPull(x: number, y: number, z: number, armSide: 0 | 1 | -1, hand: V3 | null): void {
    this.pull[0] = x;
    this.pull[1] = y;
    this.pull[2] = z;
    if (armSide !== 0 && hand) {
      if (this.pullArm !== armSide) this.handCur.set(hand[0], hand[1], hand[2]);
      this.handTarget.set(hand[0], hand[1], hand[2]);
      this.pullArm = armSide;
    } else {
      this.pullArm = 0;
    }
  }

  /** Relâche la traction : le sujet revient à sa posture sans à-coup. */
  clearPull(): void {
    this.pull[0] = 0; this.pull[1] = 0; this.pull[2] = 0;
    this.pullArm = 0;
  }

  /** Déclenche une réaction douloureuse (pose tenue `holdSeconds` avant de retomber en garde). */
  react(spec: ReactionSpec, holdSeconds: number): void {
    this.reaction = poseForSpec(spec);
    this.target.set(this.reaction);
    this.hold = holdSeconds;
  }

  /** Secousse d'impact : vitesse au bassin + couple (r × F) pour faire basculer le sujet. */
  addLurch(dir: V3, anchor: V3, impulse: number): void {
    const power = Math.min(Math.max(impulse, 0), 32);
    if (power <= 0) return;
    const lin = power * 0.055;
    this.velocity[0] += dir[0] * lin;
    this.velocity[1] += dir[1] * lin * 0.6;
    this.velocity[2] += dir[2] * lin;

    const rx = anchor[0] - (REST_POSES.pelvis[0] + this.current[0]);
    const ry = anchor[1] - (REST_POSES.pelvis[1] + this.current[1]);
    const rz = anchor[2] - (REST_POSES.pelvis[2] + this.current[2]);
    const tx = ry * dir[2] - rz * dir[1];
    const ty = rz * dir[0] - rx * dir[2];
    const tz = rx * dir[1] - ry * dir[0];
    const ang = power * 0.17;
    let wx = this.velocity[3] + tx * ang;
    let wy = this.velocity[4] + ty * ang * 0.6;
    let wz = this.velocity[5] + tz * ang;
    const mag = Math.hypot(wx, wy, wz);
    if (mag > 2.6) {
      const f = 2.6 / mag;
      wx *= f; wy *= f; wz *= f;
    }
    this.velocity[3] = wx;
    this.velocity[4] = wy;
    this.velocity[5] = wz;

    const lmag = Math.hypot(this.velocity[0], this.velocity[1], this.velocity[2]);
    if (lmag > 2.2) {
      const f = 2.2 / lmag;
      this.velocity[0] *= f;
      this.velocity[1] *= f;
      this.velocity[2] *= f;
    }
  }

  /** Avance les ressorts de pose et applique la posture aux membres. */
  update(dt: number): void {
    const d = clamp(dt, 0.001, 0.05);
    this.time += d;
    if (this.hold > 0) {
      this.hold -= d;
      if (this.hold <= 0 && this.reaction) {
        // La crispation retombe : il garde une posture endolorie (34 % de la pose).
        for (let i = 0; i < N; i++) {
          this.target[i] = NEUTRAL[i] + (this.reaction[i] - NEUTRAL[i]) * 0.34;
        }
      }
    }

    const steps = d > 0.02 ? 2 : 1;
    const h = d / steps;
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < N; i++) {
        const a = (this.target[i] - this.current[i]) * SPRING_K[i] - this.velocity[i] * SPRING_C[i];
        this.velocity[i] += a * h;
        this.current[i] += this.velocity[i] * h;
      }
    }

    // Traction du grappin : le corps et le bras saisi suivent le pointeur avec un léger retard.
    const follow = 1 - Math.exp(-18 * d);
    this.pullCur[0] += (this.pull[0] - this.pullCur[0]) * follow;
    this.pullCur[1] += (this.pull[1] - this.pullCur[1]) * follow;
    this.pullCur[2] += (this.pull[2] - this.pullCur[2]) * follow;
    if (this.pullArm !== 0) this.handCur.lerp(this.handTarget, 1 - Math.exp(-24 * d));

    // Respiration / petits mouvements de maintien
    const t = this.time;
    this.work.set(this.current);
    this.work[1] += Math.sin(t * 1.9) * 0.004;
    this.work[3] += Math.sin(t * 1.6 + 0.4) * 0.010;
    this.work[9] += Math.sin(t * 1.6 + 0.9) * 0.015;
    this.work[15] += Math.sin(t * 1.25) * 0.012;
    this.work[17] += Math.sin(t * 0.8) * 0.014;
    this.work[21] += Math.sin(t * 2.2) * 0.006;
    this.work[30] += Math.sin(t * 2.2 + 0.7) * 0.006;
    this.applyPose(this.work);
  }

  // ── Calcul de la pose ────────────────────────────────────────────────────

  private applyPose(v: Float32Array): void {
    // Bassin (racine) — bornes de sécurité pour éviter les poses impossibles
    const px = clamp(v[0] + this.pullCur[0], -0.44, 0.44);
    const py = clamp(v[1] + this.pullCur[1], -0.5, 0.16);
    const pz = clamp(v[2] + this.pullCur[2], -0.44, 0.44);
    // Inclinaison naturelle du buste vers le point de traction.
    const rx = clamp(v[3] + this.pullCur[2] * 1.1, -0.6, 0.95);
    const ry = clamp(v[4], -0.7, 0.7);
    const rz = clamp(v[5] - this.pullCur[0] * 1.2, -0.7, 0.7);
    const root = this.pos.get('pelvis')!;
    root.set(REST_POSES.pelvis[0] + px, REST_POSES.pelvis[1] + py, REST_POSES.pelvis[2] + pz);
    this.setEulerQuat(rx, ry, rz, this.quat.get('pelvis')!);

    // Colonne / tête : FK simple
    this.fk('abdomen', v[CH.abdomen], v[CH.abdomen + 1], v[CH.abdomen + 2]);
    this.fk('chest', v[CH.chest], v[CH.chest + 1], v[CH.chest + 2]);
    this.fk('neck', v[CH.neck], v[CH.neck + 1], v[CH.neck + 2]);
    this.fk('head', v[CH.head], v[CH.head + 1], v[CH.head + 2]);

    // Épaules (clavicules) : FK
    this.fk('shoulderL', v[CH.shoulderL], v[CH.shoulderL + 1], v[CH.shoulderL + 2]);
    this.fk('shoulderR', v[CH.shoulderR], v[CH.shoulderR + 1], v[CH.shoulderR + 2]);

    // Bras : IK vers la cible de main
    this.solveArm(v, 1);
    this.solveArm(v, -1);

    // Jambes : IK vers la cible de cheville (pieds au sol)
    this.solveLeg(v, 1);
    this.solveLeg(v, -1);

    for (const id of ORDER) {
      const p = this.pos.get(id)!;
      const q = this.quat.get(id)!;
      this.sink(id, p.x, p.y, p.z, q.x, q.y, q.z, q.w);
    }
  }

  private setEulerQuat(x: number, y: number, z: number, out: THREE.Quaternion): THREE.Quaternion {
    this.euler.set(x, y, z, 'XYZ');
    return out.setFromEuler(this.euler);
  }

  /** Cinématique directe : enfant = parent × rotation relative, pivots du squelette respectés. */
  private fk(child: PartId, x: number, y: number, z: number): void {
    const j = this.jointByChild.get(child)!;
    const pq = this.quat.get(j.parent)!;
    const q = this.quat.get(child)!;
    this.setEulerQuat(x, y, z, q);
    q.premultiply(pq);
    this.attach(j, child);
  }

  /** Place l'enfant pour que son pivot coïncide avec celui du parent (quaternion déjà fixé). */
  private attach(j: JointInfo, child: PartId): void {
    const pp = this.pos.get(j.parent)!;
    const pq = this.quat.get(j.parent)!;
    const q = this.quat.get(child)!;
    const p = this.pos.get(child)!;
    p.copy(pp)
      .add(this.vT.copy(j.pivotA).applyQuaternion(pq))
      .sub(this.vT.copy(j.pivotB).applyQuaternion(q));
  }

  /** Construit un quaternion à partir de l'axe X et de la direction du membre (Y = -direction). */
  private frameQuat(xAxis: THREE.Vector3, dir: THREE.Vector3, out: THREE.Quaternion): void {
    this.vY.copy(dir).negate();
    this.vZ.crossVectors(xAxis, this.vY).normalize();
    this.mat.makeBasis(xAxis, this.vY, this.vZ);
    out.setFromRotationMatrix(this.mat);
  }

  private solveArm(v: Float32Array, side: 1 | -1): void {
    const shoulderId: PartId = side > 0 ? 'shoulderL' : 'shoulderR';
    const upperId: PartId = side > 0 ? 'upperArmL' : 'upperArmR';
    const foreId: PartId = side > 0 ? 'forearmL' : 'forearmR';
    const handId: PartId = side > 0 ? 'handL' : 'handR';
    const o = side > 0 ? CH.wristL : CH.wristR;

    // Pivot d'épaule (jonction épaule → bras)
    const jUpper = this.jointByChild.get(upperId)!;
    const sp = this.pos.get(shoulderId)!;
    const sq = this.quat.get(shoulderId)!;
    this.vS.copy(sp).add(this.vT.copy(jUpper.pivotA).applyQuaternion(sq));

    if (this.pullArm === side) this.vW.copy(this.handCur);
    else this.vW.set(v[o], v[o + 1], v[o + 2]);
    this.vD.copy(this.vW).sub(this.vS);
    let dist = this.vD.length();
    if (dist < 1e-4) {
      this.vD.set(0, -1, 0);
      dist = 1;
    }
    this.vD.divideScalar(dist);
    const L1 = 0.32;
    const L2 = 0.29;
    dist = clamp(dist, 0.17, L1 + L2 - 0.006);
    this.vW.copy(this.vS).addScaledVector(this.vD, dist);

    // Pôle du coude
    this.vP.set(v[o + 3], v[o + 4], v[o + 5]);
    if (this.vP.lengthSq() < 1e-6) this.vP.set(side, 0, -1);
    this.vP.normalize();
    this.vP.addScaledVector(this.vD, -this.vP.dot(this.vD));
    if (this.vP.lengthSq() < 1e-6) {
      this.vP.set(0, -0.6, -1);
      this.vP.addScaledVector(this.vD, -this.vP.dot(this.vD));
    }
    this.vP.normalize();

    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    this.vE.copy(this.vS).addScaledVector(this.vD, a).addScaledVector(this.vP, h);

    this.vDir1.copy(this.vE).sub(this.vS).normalize();
    this.vDir2.copy(this.vW).sub(this.vE).normalize();
    // Axe de charnière du coude (le bras se plie vers l'avant : X = normale au plan de flexion)
    this.vX.crossVectors(this.vD, this.vP).normalize();

    this.frameQuat(this.vX, this.vDir1, this.quat.get(upperId)!);
    this.frameQuat(this.vX, this.vDir2, this.quat.get(foreId)!);
    this.quat.get(handId)!.copy(this.quat.get(foreId)!);

    this.attach(jUpper, upperId);
    this.attach(this.jointByChild.get(foreId)!, foreId);
    this.attach(this.jointByChild.get(handId)!, handId);
  }

  private solveLeg(v: Float32Array, side: 1 | -1): void {
    const thighId: PartId = side > 0 ? 'thighL' : 'thighR';
    const shinId: PartId = side > 0 ? 'shinL' : 'shinR';
    const footId: PartId = side > 0 ? 'footL' : 'footR';
    const o = side > 0 ? CH.ankleL : CH.ankleR;

    // Pivot de hanche
    const jThigh = this.jointByChild.get(thighId)!;
    const pp = this.pos.get('pelvis')!;
    const pq = this.quat.get('pelvis')!;
    this.vS.copy(pp).add(this.vT.copy(jThigh.pivotA).applyQuaternion(pq));

    this.vW.set(v[o], v[o + 1], v[o + 2]);
    this.vD.copy(this.vW).sub(this.vS);
    let dist = this.vD.length();
    if (dist < 1e-4) {
      this.vD.set(0, -1, 0);
      dist = 1;
    }
    this.vD.divideScalar(dist);
    const L1 = 0.4;
    const L2 = 0.42;
    dist = clamp(dist, 0.24, L1 + L2 - 0.008);
    this.vW.copy(this.vS).addScaledVector(this.vD, dist);

    // Pôle du genou (direction vers laquelle le genou pointe)
    this.vP.set(v[o + 6], v[o + 7], v[o + 8]);
    if (this.vP.lengthSq() < 1e-6) this.vP.set(0.25 * side, 0, 1);
    this.vP.normalize();
    this.vP.addScaledVector(this.vD, -this.vP.dot(this.vD));
    if (this.vP.lengthSq() < 1e-6) {
      this.vP.set(0, 0, 1);
      this.vP.addScaledVector(this.vD, -this.vP.dot(this.vD));
    }
    this.vP.normalize();

    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    this.vE.copy(this.vS).addScaledVector(this.vD, a).addScaledVector(this.vP, h);

    this.vDir1.copy(this.vE).sub(this.vS).normalize();
    this.vDir2.copy(this.vW).sub(this.vE).normalize();
    // Charnière du genou : X = -normale au plan de flexion (flexion positive)
    this.vX.crossVectors(this.vD, this.vP).normalize().negate();

    this.frameQuat(this.vX, this.vDir1, this.quat.get(thighId)!);
    this.frameQuat(this.vX, this.vDir2, this.quat.get(shinId)!);
    this.setEulerQuat(v[o + 3], v[o + 4], v[o + 5], this.quat.get(footId)!);

    this.attach(jThigh, thighId);
    this.attach(this.jointByChild.get(shinId)!, shinId);
    this.attach(this.jointByChild.get(footId)!, footId);
  }
}

export type { Quat };
