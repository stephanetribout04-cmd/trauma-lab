import * as THREE from 'three';
import type { BoneSnapshot, FocusRegion, PartId } from '../../core/contracts';

/** Positions de repos (sujet debout, face à +Z). */
export const REST_POSES: Record<PartId, [number, number, number]> = {
  head: [0, 1.76, 0.015],
  neck: [0, 1.595, 0.005],
  chest: [0, 1.4, 0],
  abdomen: [0, 1.17, 0],
  pelvis: [0, 0.975, 0],
  shoulderL: [0.225, 1.5, 0],
  shoulderR: [-0.225, 1.5, 0],
  upperArmL: [0.238, 1.325, 0],
  upperArmR: [-0.238, 1.325, 0],
  forearmL: [0.238, 1.02, 0],
  forearmR: [-0.238, 1.02, 0],
  handL: [0.238, 0.8, 0.012],
  handR: [-0.238, 0.8, 0.012],
  thighL: [0.1, 0.705, 0],
  thighR: [-0.1, 0.705, 0],
  shinL: [0.1, 0.295, 0],
  shinR: [-0.1, 0.295, 0],
  footL: [0.1, 0.05, 0.055],
  footR: [-0.1, 0.05, 0.055],
};

/** Masses (kg) et demi-boîtes de collision (m) de chaque membre. */
export const PART_PHYSICS: Record<PartId, { mass: number; half: [number, number, number] }> = {
  head: { mass: 4.4, half: [0.09, 0.115, 0.105] },
  neck: { mass: 1.0, half: [0.05, 0.052, 0.05] },
  chest: { mass: 17, half: [0.192, 0.14, 0.104] },
  abdomen: { mass: 11, half: [0.146, 0.093, 0.09] },
  pelvis: { mass: 12, half: [0.158, 0.086, 0.098] },
  shoulderL: { mass: 1.6, half: [0.07, 0.07, 0.07] },
  shoulderR: { mass: 1.6, half: [0.07, 0.07, 0.07] },
  upperArmL: { mass: 2.4, half: [0.054, 0.158, 0.054] },
  upperArmR: { mass: 2.4, half: [0.054, 0.158, 0.054] },
  forearmL: { mass: 1.6, half: [0.046, 0.143, 0.046] },
  forearmR: { mass: 1.6, half: [0.046, 0.143, 0.046] },
  handL: { mass: 0.6, half: [0.042, 0.072, 0.026] },
  handR: { mass: 0.6, half: [0.042, 0.072, 0.026] },
  thighL: { mass: 8.5, half: [0.08, 0.198, 0.083] },
  thighR: { mass: 8.5, half: [0.08, 0.198, 0.083] },
  shinL: { mass: 4.2, half: [0.056, 0.208, 0.058] },
  shinR: { mass: 4.2, half: [0.056, 0.208, 0.058] },
  footL: { mass: 1.3, half: [0.048, 0.05, 0.112] },
  footR: { mass: 1.3, half: [0.048, 0.05, 0.112] },
};

export type BoneGeometryKind =
  | 'skull' | 'cervical' | 'thoracic' | 'ribs' | 'lumbar' | 'pelvis'
  | 'clavicleL' | 'clavicleR' | 'humerusL' | 'humerusR' | 'forearmL' | 'forearmR'
  | 'handL' | 'handR' | 'femurL' | 'femurR' | 'patella' | 'tibiaL' | 'tibiaR' | 'foot';

export interface BoneDef {
  id: string;
  label: string;
  partId: PartId;
  focus: FocusRegion;
  maxHp: number;
  kind: BoneGeometryKind;
  /** Position locale du maillage osseux (dans le repère du membre). */
  basePos: [number, number, number];
  /** Décalage quand l'os sort de la peau. */
  protrude: [number, number, number];
  /** Point d'ouverture de la plaie sur la peau (repère membre). */
  openPoint: [number, number, number];
  /** Normale sortante de la plaie ouverte (repère membre). */
  openNormal: [number, number, number];
  /** Os influençant la rigidité de l'articulation (clé d'articulation gérée par le moteur). */
  jointBone?: string;
}

const mirror = (v: [number, number, number], side: 1 | -1): [number, number, number] => [v[0] * side, v[1], v[2]];

/** 22 os : crâne, colonne, cage thoracique, bassin, membres supérieurs et inférieurs. */
export const BONE_DEFS: BoneDef[] = [
  { id: 'crane', label: 'Crâne', partId: 'head', focus: 'head', maxHp: 130, kind: 'skull', basePos: [0, 0, 0.004], protrude: [0, -0.015, 0.1], openPoint: [0, -0.01, 0.096], openNormal: [0, -0.1, 1] },
  { id: 'colonne_cervicale', label: 'Colonne cervicale', partId: 'neck', focus: 'head', maxHp: 70, kind: 'cervical', basePos: [0, -0.005, -0.014], protrude: [0, 0.01, -0.062], openPoint: [0, 0, -0.05], openNormal: [0, 0, -1] },
  { id: 'colonne_thoracique', label: 'Rachis thoracique', partId: 'chest', focus: 'torso', maxHp: 95, kind: 'thoracic', basePos: [0, 0, -0.085], protrude: [0, 0.015, -0.052], openPoint: [0, 0.01, -0.104], openNormal: [0, 0, -1] },
  { id: 'cage_thoracique', label: 'Cage thoracique', partId: 'chest', focus: 'torso', maxHp: 75, kind: 'ribs', basePos: [0, 0, 0], protrude: [0.045, -0.03, 0.104], openPoint: [0.06, -0.035, 0.1], openNormal: [0.38, -0.2, 0.9] },
  { id: 'colonne_lombaire', label: 'Rachis lombaire', partId: 'abdomen', focus: 'torso', maxHp: 85, kind: 'lumbar', basePos: [0, 0, -0.07], protrude: [0, 0.015, -0.048], openPoint: [0, 0.01, -0.088], openNormal: [0, 0, -1] },
  { id: 'bassin', label: 'Bassin', partId: 'pelvis', focus: 'pelvis', maxHp: 120, kind: 'pelvis', basePos: [0, 0, 0], protrude: [0.09, 0, 0.068], openPoint: [0.115, 0, 0.066], openNormal: [0.68, 0, 0.73] },

  { id: 'clavicule_G', label: 'Clavicule gauche', partId: 'shoulderL', focus: 'torso', maxHp: 55, kind: 'clavicleL', basePos: [0, 0, 0], protrude: [0.012, 0.022, 0.06], openPoint: [-0.075, 0.028, 0.068], openNormal: [0, 0.25, 0.97] },
  { id: 'clavicule_D', label: 'Clavicule droite', partId: 'shoulderR', focus: 'torso', maxHp: 55, kind: 'clavicleR', basePos: [0, 0, 0], protrude: [-0.012, 0.022, 0.06], openPoint: [0.075, 0.028, 0.068], openNormal: [0, 0.25, 0.97] },
  { id: 'humerus_G', label: 'Humérus gauche', partId: 'upperArmL', focus: 'torso', maxHp: 92, kind: 'humerusL', basePos: [0, 0, 0], protrude: [0.062, 0.02, 0.02], openPoint: [0.052, 0.02, 0.024], openNormal: [0.92, 0.2, 0.33] },
  { id: 'humerus_D', label: 'Humérus droit', partId: 'upperArmR', focus: 'torso', maxHp: 92, kind: 'humerusR', basePos: [0, 0, 0], protrude: [-0.062, 0.02, 0.02], openPoint: [-0.052, 0.02, 0.024], openNormal: [-0.92, 0.2, 0.33] },
  { id: 'radius_cubitus_G', label: 'Radius / cubitus gauche', partId: 'forearmL', focus: 'torso', maxHp: 70, kind: 'forearmL', basePos: [0, 0, 0], protrude: [0.06, 0.015, 0.01], openPoint: [0.046, 0.015, 0.02], openNormal: [0.93, 0.1, 0.34] },
  { id: 'radius_cubitus_D', label: 'Radius / cubitus droit', partId: 'forearmR', focus: 'torso', maxHp: 70, kind: 'forearmR', basePos: [0, 0, 0], protrude: [-0.06, 0.015, 0.01], openPoint: [-0.046, 0.015, 0.02], openNormal: [-0.93, 0.1, 0.34] },
  { id: 'main_G', label: 'Main gauche', partId: 'handL', focus: 'torso', maxHp: 40, kind: 'handL', basePos: [0, 0, 0], protrude: [0.042, 0.02, 0.012], openPoint: [0.038, 0.02, 0.012], openNormal: [0.86, 0.2, 0.46] },
  { id: 'main_D', label: 'Main droite', partId: 'handR', focus: 'torso', maxHp: 40, kind: 'handR', basePos: [0, 0, 0], protrude: [-0.042, 0.02, 0.012], openPoint: [-0.038, 0.02, 0.012], openNormal: [-0.86, 0.2, 0.46] },

  { id: 'femur_G', label: 'Fémur gauche', partId: 'thighL', focus: 'thighs', maxHp: 130, kind: 'femurL', basePos: [0, 0.008, 0], protrude: [0.092, -0.015, 0.03], openPoint: [0.076, -0.008, 0.028], openNormal: [0.86, -0.06, 0.5] },
  { id: 'femur_D', label: 'Fémur droit', partId: 'thighR', focus: 'thighs', maxHp: 130, kind: 'femurR', basePos: [0, 0.008, 0], protrude: [-0.092, -0.015, 0.03], openPoint: [-0.076, -0.008, 0.028], openNormal: [-0.86, -0.06, 0.5] },
  { id: 'rotule_G', label: 'Rotule gauche', partId: 'shinL', focus: 'knees', maxHp: 55, kind: 'patella', basePos: [0, 0.202, 0.052], protrude: [0, 0.012, 0.034], openPoint: [0, 0.207, 0.068], openNormal: [0, 0.16, 0.98] },
  { id: 'rotule_D', label: 'Rotule droite', partId: 'shinR', focus: 'knees', maxHp: 55, kind: 'patella', basePos: [0, 0.202, 0.052], protrude: [0, 0.012, 0.034], openPoint: [0, 0.207, 0.068], openNormal: [0, 0.16, 0.98] },
  { id: 'tibia_G', label: 'Tibia gauche', partId: 'shinL', focus: 'shins', maxHp: 105, kind: 'tibiaL', basePos: [0, 0, -0.002], protrude: [0.074, -0.02, 0.022], openPoint: [0.056, -0.012, 0.026], openNormal: [0.86, -0.1, 0.49] },
  { id: 'tibia_D', label: 'Tibia droit', partId: 'shinR', focus: 'shins', maxHp: 105, kind: 'tibiaR', basePos: [0, 0, -0.002], protrude: [-0.074, -0.02, 0.022], openPoint: [-0.056, -0.012, 0.026], openNormal: [-0.86, -0.1, 0.49] },
  { id: 'pied_G', label: 'Pied gauche', partId: 'footL', focus: 'feet', maxHp: 48, kind: 'foot', basePos: [0, 0, 0], protrude: [0.045, 0.03, 0.06], openPoint: [0.04, 0.052, 0.07], openNormal: [0.55, 0.3, 0.78] },
  { id: 'pied_D', label: 'Pied droit', partId: 'footR', focus: 'feet', maxHp: 48, kind: 'foot', basePos: [0, 0, 0], protrude: [-0.045, 0.03, 0.06], openPoint: [-0.04, 0.052, 0.07], openNormal: [-0.55, 0.3, 0.78] },
];

export const ARTERY_DEFS: {
  id: string;
  label: string;
  partId: PartId;
  focus: FocusRegion;
  points: [number, number, number][];
  boneIds: string[];
}[] = [
  { id: 'carotide', label: 'Artère carotide', partId: 'neck', focus: 'head', points: [[0.032, -0.05, 0.024], [0.032, 0.0, 0.04], [0.02, 0.042, 0.03]], boneIds: ['colonne_cervicale', 'crane'] },
  { id: 'aorte', label: 'Aorte thoracique', partId: 'chest', focus: 'torso', points: [[0.0, 0.105, -0.02], [0.03, 0.058, -0.04], [0.02, -0.01, -0.046], [0.0, -0.11, -0.046]], boneIds: ['colonne_thoracique', 'cage_thoracique'] },
  { id: 'brachiale_G', label: 'Artère brachiale gauche', partId: 'upperArmL', focus: 'torso', points: [[-0.022, 0.135, 0.032], [-0.028, 0.0, 0.036], [-0.016, -0.135, 0.028]], boneIds: ['humerus_G'] },
  { id: 'brachiale_D', label: 'Artère brachiale droite', partId: 'upperArmR', focus: 'torso', points: [[0.022, 0.135, 0.032], [0.028, 0.0, 0.036], [0.016, -0.135, 0.028]], boneIds: ['humerus_D'] },
  { id: 'radiale_G', label: 'Artère radiale gauche', partId: 'forearmL', focus: 'torso', points: [[0.012, 0.12, 0.028], [0.016, 0.0, 0.034], [0.01, -0.125, 0.026]], boneIds: ['radius_cubitus_G'] },
  { id: 'radiale_D', label: 'Artère radiale droite', partId: 'forearmR', focus: 'torso', points: [[-0.012, 0.12, 0.028], [-0.016, 0.0, 0.034], [-0.01, -0.125, 0.026]], boneIds: ['radius_cubitus_D'] },
  { id: 'femorale_G', label: 'Artère fémorale gauche', partId: 'thighL', focus: 'thighs', points: [[-0.034, 0.165, 0.044], [-0.03, 0.05, 0.06], [-0.018, -0.08, 0.055], [-0.008, -0.165, 0.042]], boneIds: ['femur_G'] },
  { id: 'femorale_D', label: 'Artère fémorale droite', partId: 'thighR', focus: 'thighs', points: [[0.034, 0.165, 0.044], [0.03, 0.05, 0.06], [0.018, -0.08, 0.055], [0.008, -0.165, 0.042]], boneIds: ['femur_D'] },
  { id: 'tibiale_G', label: 'Artère tibiale gauche', partId: 'shinL', focus: 'shins', points: [[0.0, 0.17, -0.026], [0.006, 0.05, -0.014], [-0.004, -0.08, 0.004], [0.0, -0.17, 0.01]], boneIds: ['tibia_G', 'rotule_G'] },
  { id: 'tibiale_D', label: 'Artère tibiale droite', partId: 'shinR', focus: 'shins', points: [[0.0, 0.17, -0.026], [-0.006, 0.05, -0.014], [0.004, -0.08, 0.004], [0.0, -0.17, 0.01]], boneIds: ['tibia_D', 'rotule_D'] },
];

export interface JointDef {
  id: string;
  parent: PartId;
  child: PartId;
  pivotA: [number, number, number];
  pivotB: [number, number, number];
  type: 'ball' | 'hinge';
  axis?: [number, number, number];
  min?: number;
  max?: number;
  stiffness: number;
  damping: number;
  swingFactor?: number;
  /** Os dont la fracture rend l'articulation flasque. */
  bones: string[];
}

const sub = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Calcule les pivots locaux à partir de points d'articulation exprimés dans le repère du repos. */
function makeJoint(
  id: string, parent: PartId, child: PartId, worldPivot: [number, number, number],
  opts: Omit<JointDef, 'id' | 'parent' | 'child' | 'pivotA' | 'pivotB'>,
): JointDef {
  return {
    id, parent, child,
    pivotA: sub(worldPivot, REST_POSES[parent]),
    pivotB: sub(worldPivot, REST_POSES[child]),
    ...opts,
  };
}

export const JOINT_DEFS: JointDef[] = [
  makeJoint('pelvis-abdomen', 'pelvis', 'abdomen', [0, 1.065, 0], { type: 'ball', max: 0.62, stiffness: 72, damping: 9, bones: ['colonne_lombaire', 'bassin'] }),
  makeJoint('abdomen-chest', 'abdomen', 'chest', [0, 1.258, 0], { type: 'ball', max: 0.55, stiffness: 82, damping: 10, bones: ['colonne_thoracique', 'cage_thoracique', 'colonne_lombaire'] }),
  makeJoint('chest-neck', 'chest', 'neck', [0, 1.535, -0.006], { type: 'ball', max: 0.6, stiffness: 32, damping: 4.5, bones: ['colonne_cervicale', 'cage_thoracique'] }),
  makeJoint('neck-head', 'neck', 'head', [0, 1.652, 0.004], { type: 'ball', max: 0.72, stiffness: 36, damping: 5, bones: ['crane', 'colonne_cervicale'] }),

  makeJoint('chest-shoulderL', 'chest', 'shoulderL', [0.175, 1.5, 0], { type: 'ball', max: 0.38, stiffness: 52, damping: 7, bones: ['clavicule_G'] }),
  makeJoint('chest-shoulderR', 'chest', 'shoulderR', [-0.175, 1.5, 0], { type: 'ball', max: 0.38, stiffness: 52, damping: 7, bones: ['clavicule_D'] }),
  makeJoint('shoulderL-upperArmL', 'shoulderL', 'upperArmL', [0.238, 1.485, 0], { type: 'ball', max: 2.35, stiffness: 7.5, damping: 2.2, bones: ['humerus_G'] }),
  makeJoint('shoulderR-upperArmR', 'shoulderR', 'upperArmR', [-0.238, 1.485, 0], { type: 'ball', max: 2.35, stiffness: 7.5, damping: 2.2, bones: ['humerus_D'] }),
  makeJoint('upperArmL-forearmL', 'upperArmL', 'forearmL', [0.238, 1.165, 0], { type: 'hinge', axis: [1, 0, 0], min: -2.35, max: 0.06, stiffness: 8.5, damping: 1.9, swingFactor: 3.2, bones: ['humerus_G', 'radius_cubitus_G'] }),
  makeJoint('upperArmR-forearmR', 'upperArmR', 'forearmR', [-0.238, 1.165, 0], { type: 'hinge', axis: [1, 0, 0], min: -2.35, max: 0.06, stiffness: 8.5, damping: 1.9, swingFactor: 3.2, bones: ['humerus_D', 'radius_cubitus_D'] }),
  makeJoint('forearmL-handL', 'forearmL', 'handL', [0.238, 0.875, 0.008], { type: 'ball', max: 1.05, stiffness: 5.5, damping: 1.3, bones: ['radius_cubitus_G', 'main_G'] }),
  makeJoint('forearmR-handR', 'forearmR', 'handR', [-0.238, 0.875, 0.008], { type: 'ball', max: 1.05, stiffness: 5.5, damping: 1.3, bones: ['radius_cubitus_D', 'main_D'] }),

  makeJoint('pelvis-thighL', 'pelvis', 'thighL', [0.1, 0.905, 0], { type: 'ball', max: 1.65, stiffness: 14, damping: 3.2, bones: ['bassin', 'femur_G'] }),
  makeJoint('pelvis-thighR', 'pelvis', 'thighR', [-0.1, 0.905, 0], { type: 'ball', max: 1.65, stiffness: 14, damping: 3.2, bones: ['bassin', 'femur_D'] }),
  makeJoint('thighL-shinL', 'thighL', 'shinL', [0.1, 0.505, 0], { type: 'hinge', axis: [1, 0, 0], min: -0.04, max: 2.45, stiffness: 12.5, damping: 2.4, swingFactor: 3.4, bones: ['femur_G', 'tibia_G', 'rotule_G'] }),
  makeJoint('thighR-shinR', 'thighR', 'shinR', [-0.1, 0.505, 0], { type: 'hinge', axis: [1, 0, 0], min: -0.04, max: 2.45, stiffness: 12.5, damping: 2.4, swingFactor: 3.4, bones: ['femur_D', 'tibia_D', 'rotule_D'] }),
  makeJoint('shinL-footL', 'shinL', 'footL', [0.1, 0.085, 0.008], { type: 'hinge', axis: [1, 0, 0], min: -0.62, max: 0.72, stiffness: 10, damping: 1.9, swingFactor: 3.0, bones: ['tibia_G', 'pied_G'] }),
  makeJoint('shinR-footR', 'shinR', 'footR', [-0.1, 0.085, 0.008], { type: 'hinge', axis: [1, 0, 0], min: -0.62, max: 0.72, stiffness: 10, damping: 1.9, swingFactor: 3.0, bones: ['tibia_D', 'pied_D'] }),
];

// ────────────────────────────────────────────────────────────────────────────
//  GÉOMÉTRIE DES OS (visibles au scanner X-Ray ou en fracture ouverte)
// ────────────────────────────────────────────────────────────────────────────

type V3 = THREE.Vector3;

function mark(mesh: THREE.Mesh): THREE.Mesh {
  mesh.userData.boneMesh = true;
  return mesh;
}

function tube(points: [number, number, number][], radius: number, segments = 18, radial = 6, closed = false): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, 'catmullrom', 0.4);
  return new THREE.TubeGeometry(curve, segments, radius, radial, closed);
}

function longBone(length: number, shaftR: number, endR: number, mat: THREE.Material, yOffset = 0): THREE.Group {
  const g = new THREE.Group();
  const shaft = mark(new THREE.Mesh(new THREE.CylinderGeometry(shaftR * 0.82, shaftR, length, 10, 1, false), mat));
  shaft.position.y = yOffset;
  g.add(shaft);
  for (const sign of [-1, 1]) {
    const end = mark(new THREE.Mesh(new THREE.SphereGeometry(endR, 10, 8), mat));
    end.scale.set(1.05, 0.95, 1.0);
    end.position.set(0, yOffset + sign * (length / 2 - endR * 0.15), 0);
    g.add(end);
  }
  return g;
}

function stackedVertebrae(count: number, height: number, radius: number, zBack: number, mat: THREE.Material, withWings: boolean): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < count; i++) {
    const y = -height / 2 + (i / (count - 1)) * height;
    const body = mark(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.06, (height / count) * 0.68, 10), mat));
    body.position.y = y;
    g.add(body);
    const spinous = mark(new THREE.Mesh(new THREE.BoxGeometry(radius * 0.55, 0.011, 0.036), mat));
    spinous.position.set(0, y + 0.004, zBack - 0.016);
    spinous.rotation.x = -0.32;
    g.add(spinous);
    if (withWings) {
      const wing = mark(new THREE.Mesh(new THREE.BoxGeometry(radius * 2.2, 0.009, 0.011), mat));
      wing.position.set(0, y + 0.002, zBack + 0.008);
      g.add(wing);
    }
  }
  return g;
}

/** Construit le maillage d'un os (sans matériau définitif : appliqué par le moteur). */
export function buildBoneObject(kind: BoneGeometryKind, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  switch (kind) {
    case 'skull': {
      const cranium = mark(new THREE.Mesh(new THREE.SphereGeometry(0.083, 18, 14), mat));
      cranium.scale.set(0.93, 1.05, 1.0);
      cranium.position.set(0, 0.02, -0.004);
      g.add(cranium);
      const jaw = mark(new THREE.Mesh(new THREE.SphereGeometry(0.058, 14, 10), mat));
      jaw.scale.set(1.0, 0.72, 0.96);
      jaw.position.set(0, -0.058, 0.02);
      g.add(jaw);
      for (const s of [-1, 1]) {
        const cheek = mark(new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), mat));
        cheek.position.set(s * 0.05, -0.03, 0.042);
        g.add(cheek);
        // Orbites (décor sombre conservé même en X-Ray)
        const socket = new THREE.Mesh(new THREE.SphereGeometry(0.021, 10, 8), new THREE.MeshBasicMaterial({ color: 0x010409 }));
        socket.scale.set(1.0, 0.86, 0.42);
        socket.position.set(s * 0.031, 0.012, 0.076);
        g.add(socket);
      }
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.028, 3), new THREE.MeshBasicMaterial({ color: 0x010409 }));
      nose.rotation.x = Math.PI + 0.2;
      nose.position.set(0, -0.012, 0.084);
      g.add(nose);
      break;
    }
    case 'cervical':
      g.add(stackedVertebrae(5, 0.088, 0.021, 0, mat, false));
      break;
    case 'thoracic':
      g.add(stackedVertebrae(9, 0.22, 0.025, 0, mat, false));
      break;
    case 'lumbar':
      g.add(stackedVertebrae(5, 0.125, 0.027, 0, mat, true));
      break;
    case 'ribs': {
      for (let i = 0; i < 7; i++) {
        const yy = -0.085 + i * 0.03;
        const k = [0.86, 0.94, 1.0, 1.05, 1.04, 0.98, 0.9][i];
        for (const s of [-1, 1]) {
          const rib = mark(
            new THREE.Mesh(
              tube(
                [
                  [s * 0.016, yy + 0.006, -0.078],
                  [s * 0.105 * k, yy + 0.022, -0.052],
                  [s * 0.162 * k, yy + 0.006, 0.018],
                  [s * 0.136 * k, yy - 0.018, 0.079],
                  [s * 0.036, yy - 0.038, 0.102],
                ],
                0.0052, 16, 5,
              ),
              mat,
            ),
          );
          g.add(rib);
        }
      }
      const sternum = mark(
        new THREE.Mesh(
          tube([[0, 0.07, 0.102], [0, 0.015, 0.109], [0, -0.04, 0.103], [0, -0.07, 0.095]], 0.0095, 12, 6),
          mat,
        ),
      );
      g.add(sternum);
      break;
    }
    case 'pelvis': {
      const sacrum = mark(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.105, 0.03), mat));
      sacrum.position.set(0, -0.005, -0.074);
      sacrum.rotation.x = -0.12;
      g.add(sacrum);
      for (const s of [-1, 1]) {
        const wing = mark(
          new THREE.Mesh(
            tube(
              [
                [s * 0.02, 0.012, -0.074],
                [s * 0.076, 0.068, -0.056],
                [s * 0.142, 0.05, -0.006],
                [s * 0.128, -0.012, 0.05],
                [s * 0.074, -0.064, 0.068],
                [s * 0.024, -0.082, 0.042],
              ],
              0.0135, 22, 6,
            ),
            mat,
          ),
        );
        g.add(wing);
      }
      const pubis = mark(
        new THREE.Mesh(tube([[0.075, -0.064, 0.068], [0.03, -0.088, 0.07], [0, -0.094, 0.068], [-0.03, -0.088, 0.07], [-0.075, -0.064, 0.068]], 0.009, 14, 6), mat),
      );
      g.add(pubis);
      break;
    }
    case 'clavicleL':
    case 'clavicleR': {
      const s = kind === 'clavicleL' ? 1 : -1;
      const pts: [number, number, number][] = [
        [-s * 0.205, -0.002, 0.07],
        [-s * 0.15, 0.02, 0.086],
        [-s * 0.08, 0.024, 0.056],
        [-s * 0.025, 0.0, 0.018],
      ];
      g.add(mark(new THREE.Mesh(tube(pts, 0.0105, 14, 6), mat)));
      break;
    }
    case 'humerusL': {
      const b = longBone(0.29, 0.017, 0.026, mat);
      g.add(b);
      break;
    }
    case 'humerusR': {
      g.add(longBone(0.29, 0.017, 0.026, mat));
      break;
    }
    case 'forearmL':
    case 'forearmR': {
      const s = kind === 'forearmL' ? 1 : -1;
      const r1 = longBone(0.265, 0.0105, 0.018, mat);
      r1.position.x = -s * 0.013;
      const r2 = longBone(0.25, 0.0085, 0.016, mat);
      r2.position.x = s * 0.014;
      r2.position.y = 0.006;
      g.add(r1, r2);
      break;
    }
    case 'handL':
    case 'handR': {
      const s = kind === 'handL' ? 1 : -1;
      for (let i = 0; i < 4; i++) {
        const c = mark(new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), mat));
        c.position.set(-0.022 + i * 0.0145, 0.058, 0);
        g.add(c);
      }
      const fingersX = [-0.027, -0.009, 0.009, 0.027];
      const fingerL = [0.054, 0.062, 0.058, 0.046];
      fingersX.forEach((fx, i) => {
        const top = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.005, 0.042, 6), mat));
        top.position.set(fx, 0.015, 0.008);
        top.rotation.z = fx * 2.4;
        g.add(top);
        const low = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.0042, fingerL[i], 6), mat));
        low.position.set(fx + fx * 0.22, 0.015 - fingerL[i] * 0.5 - 0.018, 0.02);
        low.rotation.z = fx * 4.2;
        g.add(low);
      });
      const thumbTop = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.0055, 0.046, 6), mat));
      thumbTop.position.set(s * 0.043, 0.03, 0.014);
      thumbTop.rotation.z = s * 0.72;
      const thumbLow = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0045, 0.04, 6), mat));
      thumbLow.position.set(s * 0.066, -0.002, 0.022);
      thumbLow.rotation.z = s * 0.42;
      g.add(thumbTop, thumbLow);
      break;
    }
    case 'femurL':
    case 'femurR': {
      const s = kind === 'femurL' ? 1 : -1;
      const shaft = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.023, 0.34, 12), mat));
      shaft.position.set(0, -0.005, 0);
      g.add(shaft);
      const kneeCondyle = mark(new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 9), mat));
      kneeCondyle.scale.set(1.18, 0.82, 1.0);
      kneeCondyle.position.set(0, -0.182, 0);
      g.add(kneeCondyle);
      const neck = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.062, 8), mat));
      neck.position.set(-s * 0.02, 0.165, 0);
      neck.rotation.z = -s * 0.6;
      g.add(neck);
      const head = mark(new THREE.Mesh(new THREE.SphereGeometry(0.027, 10, 8), mat));
      head.position.set(-s * 0.038, 0.186, 0);
      g.add(head);
      const greaterTroch = mark(new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), mat));
      greaterTroch.position.set(s * 0.022, 0.168, -0.006);
      g.add(greaterTroch);
      break;
    }
    case 'patella': {
      const m = mark(new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), mat));
      m.scale.set(0.95, 1.12, 0.56);
      g.add(m);
      break;
    }
    case 'tibiaL':
    case 'tibiaR': {
      const s = kind === 'tibiaL' ? 1 : -1;
      const tibia = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.019, 0.35, 10), mat));
      tibia.position.set(0, 0.0, 0);
      g.add(tibia);
      const plateau = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.03, 0.022, 10), mat));
      plateau.position.set(0, 0.18, 0);
      g.add(plateau);
      const ankle = mark(new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 6), mat));
      ankle.scale.set(1.25, 0.85, 1.0);
      ankle.position.set(0, -0.182, 0);
      g.add(ankle);
      const fibula = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0085, 0.33, 7), mat));
      fibula.position.set(s * 0.028, 0.0, -0.01);
      g.add(fibula);
      const fibHead = mark(new THREE.Mesh(new THREE.SphereGeometry(0.013, 7, 5), mat));
      fibHead.position.set(s * 0.028, 0.168, -0.01);
      g.add(fibHead);
      break;
    }
    case 'foot': {
      const calcaneus = mark(new THREE.Mesh(new THREE.SphereGeometry(0.031, 10, 8), mat));
      calcaneus.position.set(0, 0.004, -0.078);
      g.add(calcaneus);
      const talus = mark(new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), mat));
      talus.position.set(0, 0.03, -0.036);
      g.add(talus);
      const xs = [-0.031, -0.016, 0.0, 0.016, 0.031];
      xs.forEach((x, i) => {
        const len = i === 0 ? 0.095 : i === 4 ? 0.1 : 0.11;
        const meta = mark(new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0065, len, 6), mat));
        meta.rotation.x = Math.PI / 2;
        meta.position.set(x, 0.022 - Math.abs(x) * 0.2, 0.0);
        g.add(meta);
        const toe = mark(new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 5), mat));
        toe.position.set(x, 0.02 - Math.abs(x) * 0.2, 0.018 + len / 2);
        g.add(toe);
      });
      break;
    }
  }
  return g;
}

/** Construit le maillage d'une artère à partir de points locaux. */
export function buildArteryGeometry(points: [number, number, number][]): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.4);
  return new THREE.TubeGeometry(curve, 18, 0.0046, 5, false);
}

export function boneSnapshot(def: BoneDef, hp: number, state: BoneSnapshot['state']): BoneSnapshot {
  return { id: def.id, label: def.label, partId: def.partId, region: def.focus, hp, maxHp: def.maxHp, state };
}

export { mirror };
