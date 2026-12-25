import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import type { EventBus } from '../../core/EventBus';
import type { GameEventMap } from '../../core/events';
import type {
  ArterySnapshot,
  BodyStatusKey,
  BoneSnapshot,
  BoneState,
  DamageOutcome,
  DamageRequest,
  FocusRegion,
  InjuryEntry,
  PartId,
  RaycastHit,
  SchematicState,
  SchematicZone,
  Vitals,
  WoundData,
  WoundKind,
} from '../../core/contracts';
import { PART_LABELS } from '../../core/contracts';
import {
  ARTERY_DEFS,
  BONE_DEFS,
  JOINT_DEFS,
  PART_PHYSICS,
  REST_POSES,
  buildArteryGeometry,
  buildBoneObject,
  type BoneDef,
  type JointDef,
} from './anatomy';
import { createBodyMaterials, createBodyVisuals, type BodyMaterials, type BodyVisual } from './HumanBodyVisual';
import {
  AliveController,
  COLLAPSE_BONES,
  clutchTargetsFor,
  reactionSpecFor,
  type ReactionSpec,
} from './AliveController';

type V3 = [number, number, number];

interface PartRuntime {
  id: PartId;
  body: CANNON.Body;
  group: THREE.Group;
  meshes: THREE.Mesh[];
  lastCollisionDamage: number;
}

interface BoneRuntime {
  def: BoneDef;
  hp: number;
  state: BoneState;
  group: THREE.Group;
}

interface ArteryRuntime {
  def: (typeof ARTERY_DEFS)[number];
  mesh: THREE.Mesh;
  severed: boolean;
}

interface JointRuntime {
  def: JointDef;
  parent: PartRuntime;
  child: PartRuntime;
  constraint: CANNON.PointToPointConstraint;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ── Petites opérations quaternion / vecteur (sans allocation lourde) ───────
type Quat = [number, number, number, number];
const qMul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const qRotate = (q: Quat, v: V3): V3 => {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
};
/** Côté du bras saisi par le grappin (0 si le membre saisi n'est pas un bras). */
const armSideOf = (partId: PartId): 0 | 1 | -1 => {
  if (partId === 'handL' || partId === 'forearmL' || partId === 'upperArmL') return 1;
  if (partId === 'handR' || partId === 'forearmR' || partId === 'upperArmR') return -1;
  return 0;
};

/**
 * Module 2 — RagdollPhysicsEngine
 * Monde Cannon-es, mannequin 19 membres, 22 os, 10 artères, 18 articulations motorisées.
 * Gère aussi l'anatomie (PV osseux, fractures, hémorragies) et les constantes vitales.
 */
export class RagdollPhysicsEngine {
  private readonly world: CANNON.World;
  private readonly bodyMaterial: CANNON.Material;
  private readonly envMaterial: CANNON.Material;
  private readonly root = new THREE.Group();
  private readonly bodyRoot = new THREE.Group();

  private readonly materials: BodyMaterials;
  private readonly parts = new Map<PartId, PartRuntime>();
  private readonly hitMeshes: THREE.Mesh[] = [];
  private readonly bones = new Map<string, BoneRuntime>();
  private readonly arteries = new Map<string, ArteryRuntime>();
  private readonly joints: JointRuntime[] = [];
  private readonly jointMap = new Map<string, JointRuntime>();

  private readonly xrayBoneMats: Record<BoneState, THREE.MeshBasicMaterial>;
  private readonly bloodyBoneMat: THREE.MeshStandardMaterial;
  private readonly arteryHealthyMat: THREE.MeshBasicMaterial;
  private readonly arteryBleedMat: THREE.MeshBasicMaterial;

  // État anatomique
  private readonly wounds: WoundData[] = [];
  private woundSeq = 1;
  private pain = 0;
  private alive = true;
  private bpm = 72;
  private bloodLiters = 5;
  private readonly bloodMaxLiters = 5;
  private heartPhase = 0;
  private totalBleedRate = 0;
  private statusKey: BodyStatusKey = 'stable';
  private statusLabel = 'STABLE';
  private deathCause = '';

  // État simulation
  private restrained = true;
  private xray = false;

  // État « vivant » : debout et réactif (cinématique), puis ragdoll au sol.
  private stance: 'restrained' | 'alive' | 'down' = 'restrained';
  private stagger = 0;
  private hurtSpec: ReactionSpec | null = null;
  private aliveDt = 1 / 60;
  private clutchKey = '';
  private readonly alivePull = { x: 0, y: 0, z: 0 };
  private readonly jointTargets = new Map<string, Quat>();
  private readonly prevAlivePos = new Map<PartId, { x: number; y: number; z: number }>();
  private readonly life: AliveController;
  private accumulator = 0;
  private simElapsed = 0;
  private visualTime = 0;
  private disposed = false;

  // Grappin
  private grapple: { partId: PartId; localPoint: CANNON.Vec3; target: CANNON.Vec3; prevTarget: CANNON.Vec3; targetVel: CANNON.Vec3 } | null = null;

  private readonly tmpV1 = new CANNON.Vec3();
  private readonly tmpV2 = new CANNON.Vec3();
  private readonly tmpV3 = new CANNON.Vec3();
  private readonly tmpQ = new THREE.Quaternion();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly bus: EventBus<GameEventMap>,
  ) {
    // Sujet vivant debout : les corps restent cinématiques et suivent une pose animée.
    this.life = new AliveController((id, x, y, z, qx, qy, qz, qw) => {
      const part = this.parts.get(id);
      if (!part) return;
      part.body.position.set(x, y, z);
      part.body.quaternion.set(qx, qy, qz, qw);
      part.body.aabbNeedsUpdate = true;
    });
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
    const solver = this.world.solver as CANNON.GSSolver;
    solver.iterations = 36;
    solver.tolerance = 0.001;
    this.bodyMaterial = new CANNON.Material('ragdoll');
    this.envMaterial = new CANNON.Material('environment');
    this.world.defaultContactMaterial.friction = 0.58;
    this.world.defaultContactMaterial.restitution = 0.04;
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.bodyMaterial, this.envMaterial, {
        friction: 0.64,
        restitution: 0.05,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3.5,
      }),
    );

    this.xrayBoneMats = {
      intact: new THREE.MeshBasicMaterial({ color: 0xe6fff1, toneMapped: false }),
      hairline: new THREE.MeshBasicMaterial({ color: 0xffa62b, toneMapped: false }),
      fracture: new THREE.MeshBasicMaterial({ color: 0xff3a41, toneMapped: false, transparent: true, opacity: 1 }),
      open: new THREE.MeshBasicMaterial({ color: 0xff1b2c, toneMapped: false, transparent: true, opacity: 1 }),
    };
    this.bloodyBoneMat = new THREE.MeshStandardMaterial({
      color: 0xe8d8be,
      roughness: 0.48,
      metalness: 0.02,
      emissive: 0x2a0507,
      emissiveIntensity: 0.45,
    });
    this.arteryHealthyMat = new THREE.MeshBasicMaterial({ color: 0x46dfff, toneMapped: false });
    this.arteryBleedMat = new THREE.MeshBasicMaterial({ color: 0xff2437, toneMapped: false, transparent: true, opacity: 1 });

    this.materials = createBodyMaterials();
    this.root.name = 'ragdoll-root';
    this.root.add(this.bodyRoot);
    this.scene.add(this.root);

    this.buildEnvironmentColliders();
    this.buildRagdoll();
    this.resetSubject(false);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  CONSTRUCTION
  // ────────────────────────────────────────────────────────────────────────

  private addStaticPlane(position: V3, euler: V3): void {
    const body = new CANNON.Body({ mass: 0, material: this.envMaterial, shape: new CANNON.Plane() });
    body.position.set(...position);
    body.quaternion.setFromEuler(euler[0], euler[1], euler[2]);
    body.collisionFilterGroup = 1;
    body.collisionFilterMask = 2;
    this.world.addBody(body);
  }

  private buildEnvironmentColliders(): void {
    // Sol, plafond et quatre murs : le ragdoll reste dans la salle.
    this.addStaticPlane([0, 0, 0], [-Math.PI / 2, 0, 0]);
    this.addStaticPlane([0, 3.58, 0], [Math.PI / 2, 0, 0]);
    this.addStaticPlane([0, 0, -4.52], [0, 0, 0]);
    this.addStaticPlane([0, 0, 4.52], [0, Math.PI, 0]);
    this.addStaticPlane([-4.22, 0, 0], [0, Math.PI / 2, 0]);
    this.addStaticPlane([4.22, 0, 0], [0, -Math.PI / 2, 0]);
  }

  private buildRagdoll(): void {
    const visuals = createBodyVisuals(this.materials);

    // 1. Corps physiques + groupes visuels + peaux
    (Object.keys(REST_POSES) as PartId[]).forEach((id) => {
      const rest = REST_POSES[id];
      const phys = PART_PHYSICS[id];
      const body = new CANNON.Body({
        mass: phys.mass,
        material: this.bodyMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(...phys.half)),
        position: new CANNON.Vec3(...rest),
        linearDamping: 0.045,
        angularDamping: 0.2,
        allowSleep: true,
        sleepSpeedLimit: 0.16,
        sleepTimeLimit: 0.85,
        collisionFilterGroup: 2,
        collisionFilterMask: 1,
      });
      body.type = CANNON.Body.KINEMATIC;
      body.updateMassProperties();
      this.world.addBody(body);

      const visual: BodyVisual = visuals[id];
      this.bodyRoot.add(visual.group);
      for (const mesh of visual.meshes) {
        mesh.userData.partId = id;
        mesh.userData.baseMaterial = mesh.material;
        mesh.userData.baseCastShadow = mesh.castShadow;
        this.hitMeshes.push(mesh);
      }
      const part: PartRuntime = { id, body, group: visual.group, meshes: visual.meshes, lastCollisionDamage: -10 };
      this.parts.set(id, part);

      body.addEventListener('collide', (event: { contact?: CANNON.ContactEquation; body?: CANNON.Body }) => {
        this.onBodyCollide(part, event);
      });
    });

    // 2. Articulations (point-à-point + moteurs angulaires dans fixedStep)
    for (const def of JOINT_DEFS) {
      const parent = this.parts.get(def.parent)!;
      const child = this.parts.get(def.child)!;
      const constraint = new CANNON.PointToPointConstraint(
        parent.body,
        new CANNON.Vec3(...def.pivotA),
        child.body,
        new CANNON.Vec3(...def.pivotB),
        1e6,
      );
      constraint.collideConnected = false;
      this.world.addConstraint(constraint);
      const joint: JointRuntime = { def, parent, child, constraint };
      this.joints.push(joint);
      this.jointMap.set(def.id, joint);
    }

    // 3. Squelette interne (caché, révélé par X-Ray ou fracture ouverte)
    for (const def of BONE_DEFS) {
      const part = this.parts.get(def.partId)!;
      const group = buildBoneObject(def.kind, this.xrayBoneMats.intact);
      group.position.set(...def.basePos);
      group.visible = false;
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.userData.boneMesh) {
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.renderOrder = 1;
        }
      });
      part.group.add(group);
      this.bones.set(def.id, { def, hp: def.maxHp, state: 'intact', group });
    }

    // 4. Artères
    for (const def of ARTERY_DEFS) {
      const part = this.parts.get(def.partId)!;
      const mesh = new THREE.Mesh(buildArteryGeometry(def.points), this.arteryHealthyMat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      part.group.add(mesh);
      this.arteries.set(def.id, { def, mesh, severed: false });
    }

    this.syncVisuals();
  }

  // ────────────────────────────────────────────────────────────────────────
  //  API PUBLIQUE — SIMULATION
  // ────────────────────────────────────────────────────────────────────────

  get isRestrained(): boolean {
    return this.restrained;
  }

  releaseRestraints(reason: 'impact' | 'grapple' | 'explosion'): void {
    if (this.stance === 'down') {
      for (const part of this.parts.values()) part.body.wakeUp();
      return;
    }
    // Sujet vivant : un choc ou le grappin ne le couche pas. Il reste debout et réagit.
    if (this.alive && reason !== 'explosion') {
      this.enterAliveMode(reason === 'grapple' ? 'grapple' : 'impact');
      return;
    }
    this.collapse(reason);
  }

  /** État de posture : contentions, debout réactif, ou ragdoll au sol. */
  get stanceState(): 'restrained' | 'alive' | 'down' {
    return this.stance;
  }

  /** Jauge d'équilibre : au-delà de 100, le sujet s'effondre. */
  get staggerLevel(): number {
    return this.stagger;
  }

  /** Le sujet sort des contentions mais reste debout : il réagit à la douleur. */
  private enterAliveMode(reason: 'impact' | 'grapple' = 'impact'): void {
    if (this.stance !== 'restrained') return;
    this.stance = 'alive';
    this.restrained = false;
    this.stagger = 0;
    this.hurtSpec = null;
    this.alivePull.x = 0; this.alivePull.y = 0; this.alivePull.z = 0;
    for (const part of this.parts.values()) {
      const body = part.body;
      body.velocity.setZero();
      body.angularVelocity.setZero();
      body.force.setZero();
      body.torque.setZero();
    }
    this.life.reset();
    this.captureAlivePositions();
    this.bus.emit('subject:released', { reason });
    this.bus.emit('audio:release', {});
  }

  /** Perte d'équilibre (ou grappin / mort) : le ragdoll dynamique prend le relais. */
  private collapse(
    reason: 'impact' | 'grapple' | 'explosion' | 'buckling',
    push?: { dir: V3; impulse: number },
  ): void {
    if (this.stance === 'down') {
      this.refreshClutchTargets(true);
      return;
    }
    const wasRestrained = this.stance === 'restrained';
    if (this.stance === 'alive') this.handoffToPhysics();
    this.life.clearPull();
    this.alivePull.x = 0; this.alivePull.y = 0; this.alivePull.z = 0;
    this.stance = 'down';
    this.restrained = false;
    for (const part of this.parts.values()) {
      const body = part.body;
      body.type = CANNON.Body.DYNAMIC;
      body.updateMassProperties();
      body.wakeUp();
      body.aabbNeedsUpdate = true;
    }
    if (push && push.impulse > 0) {
      const f = Math.min(push.impulse, 32) * 0.05;
      for (const part of this.parts.values()) {
        const body = part.body;
        body.velocity.x += push.dir[0] * f;
        body.velocity.y += push.dir[1] * f * 0.5;
        body.velocity.z += push.dir[2] * f;
      }
    }
    this.refreshClutchTargets(true);
    if (wasRestrained) {
      this.bus.emit('subject:released', { reason: reason === 'buckling' ? 'impact' : reason });
      this.bus.emit('audio:release', {});
    }
  }

  /** Mémorise la position des membres pour dériver leur vitesse au passage en ragdoll. */
  private captureAlivePositions(): void {
    for (const part of this.parts.values()) {
      let prev = this.prevAlivePos.get(part.id);
      if (!prev) {
        prev = { x: 0, y: 0, z: 0 };
        this.prevAlivePos.set(part.id, prev);
      }
      prev.x = part.body.position.x;
      prev.y = part.body.position.y;
      prev.z = part.body.position.z;
    }
  }

  /** Transmet l'élan de la pose animée aux corps dynamiques (transition douce vers la chute). */
  private handoffToPhysics(): void {
    const dt = Math.max(0.008, this.aliveDt);
    for (const part of this.parts.values()) {
      const body = part.body;
      const prev = this.prevAlivePos.get(part.id);
      if (prev) {
        body.velocity.set(
          clamp((body.position.x - prev.x) / dt, -2.6, 2.6),
          clamp((body.position.y - prev.y) / dt, -2.6, 2.6),
          clamp((body.position.z - prev.z) / dt, -2.6, 2.6),
        );
      } else {
        body.velocity.setZero();
      }
      body.angularVelocity.setZero();
      body.force.setZero();
      body.torque.setZero();
      body.previousPosition.copy(body.position);
      body.interpolatedPosition.copy(body.position);
      body.previousQuaternion.copy(body.quaternion);
      body.interpolatedQuaternion.copy(body.quaternion);
    }
  }

  /** Cibles articulaires de protection quand le sujet vit au sol (mains sur la zone blessée). */
  private refreshClutchTargets(force = false): void {
    const active = this.stance === 'down' && this.alive && this.hurtSpec !== null;
    const key = active && this.hurtSpec ? `${this.hurtSpec.kind}:${this.hurtSpec.side ?? ''}` : '';
    if (!force && key === this.clutchKey) return;
    this.clutchKey = key;
    this.jointTargets.clear();
    if (!active || !this.hurtSpec) return;
    for (const [jointId, euler] of clutchTargetsFor(this.hurtSpec)) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(euler[0], euler[1], euler[2], 'XYZ'));
      this.jointTargets.set(jointId, [q.x, q.y, q.z, q.w]);
    }
  }

  /** Avance la simulation (pas fixe 60 Hz, 3 sous-pas max). */
  update(dt: number, simulationActive: boolean): void {
    if (this.disposed) return;
    this.visualTime += dt;
    this.materials.ghost.uniforms.uTime.value = this.visualTime;
    this.updateXrayBlink();

    if (simulationActive) {
      this.accumulator += Math.min(dt, 0.06);
      const h = 1 / 120;
      if (this.stance === 'alive') {
        // Sujet debout et vivant : pas de ragdoll dynamique. On avance les constantes
        // vitales puis l'animation de réaction (les corps restent cinématiques).
        let steps = 0;
        while (this.accumulator >= h && steps < 6) {
          this.simElapsed += h;
          this.updateVitals(h);
          this.accumulator -= h;
          steps++;
        }
        if (steps === 6) this.accumulator = 0;
        if (this.stance === 'alive') this.updateAlive(dt);
      } else {
        // Pas fixe à 120 Hz : meilleure convergence des articulations sous charge.
        let steps = 0;
        while (this.accumulator >= h && steps < 6) {
          this.fixedStep(h);
          this.accumulator -= h;
          steps++;
        }
        if (steps === 6) this.accumulator = 0;
      }
    }
    this.syncVisuals();
  }

  private fixedStep(h: number): void {
    this.simElapsed += h;
    if (this.stance === 'down') {
      this.applyJointMotors();
      this.applyGrappleForce(h);
    }
    this.world.step(h);
    this.updateVitals(h);
  }

  /** Sujet vivant debout : jauge d'équilibre, syncope, grappin, puis pose de réaction animée. */
  private updateAlive(dt: number): void {
    const d = Math.max(0.001, Math.min(dt, 0.05));
    this.aliveDt = d;
    this.stagger = Math.max(0, this.stagger - d * 5.5);
    // Syncope par perte de sang : les jambes lâchent et le corps s'effondre.
    if (this.alive && this.bloodLiters / this.bloodMaxLiters < 0.45) {
      this.collapse('buckling');
      return;
    }
    this.captureAlivePositions();
    if (this.applyAliveGrapple(d)) return;
    this.life.update(d);
  }

  /**
   * Grappin sur le sujet debout : il est tiré vers le pointeur et résiste.
   * Tant que la traction reste dans ce qu'il peut encaisser, il tient debout.
   * S'il est secoué au-delà, la jauge d'équilibre monte et il finit par chuter.
   */
  private applyAliveGrapple(d: number): boolean {
    const g = this.grapple;
    if (!g) {
      this.life.clearPull();
      this.alivePull.x = 0; this.alivePull.y = 0; this.alivePull.z = 0;
      return false;
    }
    const part = this.parts.get(g.partId);
    if (!part) return false;
    const p = this.tmpV1;
    part.body.pointToWorldFrame(g.localPoint, p);
    const dx = g.target.x - p.x;
    const dy = g.target.y - p.y;
    const dz = g.target.z - p.z;
    const dist = Math.hypot(dx, dy, dz);
    // Le bassin suit le pointeur dans la limite de ce qu'il peut encaisser.
    this.alivePull.x = clamp(this.alivePull.x + dx, -0.34, 0.34);
    this.alivePull.y = clamp(this.alivePull.y + dy, -0.3, 0.14);
    this.alivePull.z = clamp(this.alivePull.z + dz, -0.34, 0.34);
    const armSide = armSideOf(g.partId);
    this.life.setPull(
      this.alivePull.x, this.alivePull.y, this.alivePull.z,
      armSide, armSide !== 0 ? [g.target.x, g.target.y, g.target.z] : null,
    );
    // Au-delà de ce qu'il peut suivre, la traction le déséquilibre.
    const excess = Math.max(0, dist - 0.06);
    if (excess > 0) {
      this.stagger = Math.min(150, this.stagger + Math.min(95, excess * 130) * d);
      if (this.stagger >= 100) {
        this.collapse('buckling');
        return true;
      }
    }
    return false;
  }

  /** Réinitialise complètement le sujet (os, sang, plaies, articulations). */
  resetSubject(emit = true): void {
    this.wounds.length = 0;
    this.woundSeq = 1;
    this.pain = 0;
    this.alive = true;
    this.bpm = 72;
    this.bloodLiters = this.bloodMaxLiters;
    this.heartPhase = 0;
    this.totalBleedRate = 0;
    this.deathCause = '';
    this.accumulator = 0;
    this.simElapsed = 0;
    this.grapple = null;
    this.restrained = true;
    this.stance = 'restrained';
    this.stagger = 0;
    this.hurtSpec = null;
    this.alivePull.x = 0; this.alivePull.y = 0; this.alivePull.z = 0;
    this.jointTargets.clear();
    this.clutchKey = '';
    this.statusKey = 'stable';
    this.statusLabel = 'STABLE';
    this.life.reset();

    for (const bone of this.bones.values()) {
      bone.hp = bone.def.maxHp;
      bone.state = 'intact';
      this.refreshBoneVisual(bone);
    }
    for (const artery of this.arteries.values()) {
      artery.severed = false;
      this.refreshArteryVisual(artery);
    }
    for (const part of this.parts.values()) {
      const body = part.body;
      body.type = CANNON.Body.KINEMATIC;
      body.position.set(...REST_POSES[part.id]);
      body.quaternion.set(0, 0, 0, 1);
      body.velocity.setZero();
      body.angularVelocity.setZero();
      body.force.setZero();
      body.torque.setZero();
      body.previousPosition.copy(body.position);
      body.interpolatedPosition.copy(body.position);
      body.previousQuaternion.copy(body.quaternion);
      body.interpolatedQuaternion.copy(body.quaternion);
      body.updateMassProperties();
      body.aabbNeedsUpdate = true;
      part.lastCollisionDamage = -10;
    }
    this.syncVisuals();
    if (emit) this.bus.emit('subject:reset', {});
  }

  // ────────────────────────────────────────────────────────────────────────
  //  INTERACTION — RAYCAST, GRAPPIN, DÉGÂTS
  // ────────────────────────────────────────────────────────────────────────

  raycast(raycaster: THREE.Raycaster): RaycastHit | null {
    const hits = raycaster.intersectObjects(this.hitMeshes, false);
    for (const hit of hits) {
      const partId = hit.object.userData.partId as PartId | undefined;
      if (!partId) continue;
      const part = this.parts.get(partId);
      if (!part) continue;
      part.group.updateWorldMatrix(true, false);
      const local = part.group.worldToLocal(hit.point.clone());

      // Normale sortante dans le repère monde
      let worldNormal = new THREE.Vector3(0, 0, 1);
      if (hit.face) {
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
        worldNormal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
      }
      if (worldNormal.dot(raycaster.ray.direction) > 0) worldNormal.negate();
      const partQuat = part.group.getWorldQuaternion(this.tmpQ);
      const localNormal = worldNormal.clone().applyQuaternion(partQuat.clone().invert()).normalize();

      return {
        partId,
        point: [hit.point.x, hit.point.y, hit.point.z],
        localPoint: [local.x, local.y, local.z],
        localNormal: [localNormal.x, localNormal.y, localNormal.z],
        distance: hit.distance,
      };
    }
    return null;
  }

  startGrapple(partId: PartId, localPoint: V3): void {
    const part = this.parts.get(partId);
    if (!part) return;
    this.releaseRestraints('grapple');
    const local = new CANNON.Vec3(...localPoint);
    const world = new CANNON.Vec3();
    part.body.pointToWorldFrame(local, world);
    this.grapple = {
      partId,
      localPoint: local,
      target: world.clone(),
      prevTarget: world.clone(),
      targetVel: new CANNON.Vec3(),
    };
    part.body.wakeUp();
  }

  updateGrappleTarget(x: number, y: number, z: number): void {
    if (!this.grapple) return;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    this.grapple.target.set(clamp(x, -3.9, 3.9), clamp(y, 0.12, 3.2), clamp(z, -4.1, 4.1));
  }

  stopGrapple(): void {
    const g = this.grapple;
    if (!g) return;
    const part = this.parts.get(g.partId);
    if (part && part.body.type === CANNON.Body.DYNAMIC) {
      const body = part.body;
      const speed = g.targetVel.length();
      const factor = speed > 8.5 ? 8.5 / speed : 1;
      const impulse = new CANNON.Vec3(
        g.targetVel.x * factor * body.mass * 0.34,
        g.targetVel.y * factor * body.mass * 0.34,
        g.targetVel.z * factor * body.mass * 0.34,
      );
      const worldPoint = this.tmpV1;
      body.pointToWorldFrame(g.localPoint, worldPoint);
      const rel = worldPoint.vsub(body.position);
      body.applyImpulse(impulse, rel);
    }
    this.grapple = null;
  }

  get isGrappling(): boolean {
    return this.grapple !== null;
  }

  getGrappleWorldPoint(out: THREE.Vector3): boolean {
    if (!this.grapple) return false;
    const part = this.parts.get(this.grapple.partId);
    if (!part) return false;
    const p = this.tmpV1;
    part.body.pointToWorldFrame(this.grapple.localPoint, p);
    out.set(p.x, p.y, p.z);
    return true;
  }

  getGrapplePart(): PartId | null {
    return this.grapple?.partId ?? null;
  }

  private applyGrappleForce(h: number): void {
    const g = this.grapple;
    if (!g) return;
    const part = this.parts.get(g.partId);
    if (!part) return;
    const body = part.body;
    if (body.type !== CANNON.Body.DYNAMIC) return;

    // Vitesse lissée de la cible (pour le lancer au relâchement)
    const dx = g.target.x - g.prevTarget.x;
    const dy = g.target.y - g.prevTarget.y;
    const dz = g.target.z - g.prevTarget.z;
    let vx = dx / h;
    let vy = dy / h;
    let vz = dz / h;
    const speed = Math.hypot(vx, vy, vz);
    if (speed > 11) {
      const f = 11 / speed;
      vx *= f; vy *= f; vz *= f;
    }
    const a = 0.32;
    g.targetVel.set(
      g.targetVel.x + (vx - g.targetVel.x) * a,
      g.targetVel.y + (vy - g.targetVel.y) * a,
      g.targetVel.z + (vz - g.targetVel.z) * a,
    );
    g.prevTarget.copy(g.target);

    const worldPoint = this.tmpV1;
    body.pointToWorldFrame(g.localPoint, worldPoint);
    const rel = worldPoint.vsub(body.position);
    const pointVel = body.angularVelocity.cross(rel, new CANNON.Vec3()).vadd(body.velocity);
    const delta = g.target.vsub(worldPoint);

    // 1. Champ d'accélération uniforme : tout le sujet est tiré vers la cible.
    //    Les articulations ne subissent presque aucun effort différentiel,
    //    le ragdoll reste donc entier même lorsqu'on le soulève par un membre.
    const kp = 46;
    const kd = 11;
    let ax = delta.x * kp - pointVel.x * kd;
    let ay = delta.y * kp - pointVel.y * kd;
    let az = delta.z * kp - pointVel.z * kd;
    const amag = Math.hypot(ax, ay, az);
    const maxAcc = 30;
    if (amag > maxAcc) {
      const f = maxAcc / amag;
      ax *= f; ay *= f; az *= f;
    }
    for (const p of this.parts.values()) {
      const b = p.body;
      if (b.type !== CANNON.Body.DYNAMIC) continue;
      b.wakeUp();
      b.force.x += ax * b.mass;
      b.force.y += ay * b.mass;
      b.force.z += az * b.mass;
    }

    // 2. Légère traction locale sur le membre saisi pour qu'il mène le geste.
    const localKp = 55;
    const localKd = 9;
    const force = new CANNON.Vec3(
      (delta.x * localKp - pointVel.x * localKd) * body.mass,
      (delta.y * localKp - pointVel.y * localKd) * body.mass,
      (delta.z * localKp - pointVel.z * localKd) * body.mass,
    );
    const maxF = 240;
    if (force.length() > maxF) force.scale(maxF / force.length(), force);
    body.wakeUp();
    body.applyForce(force, rel);
  }

  /** Applique une frappe / balle / impact et met à jour anatomie, os et plaies. */
  applyDamage(req: DamageRequest): DamageOutcome {
    const part = this.parts.get(req.partId);
    const outcome: DamageOutcome = { woundIds: [], wounds: [], boneStates: [], killed: false };
    if (!part) return outcome;

    if (this.stance === 'restrained') {
      this.releaseRestraints('impact');
    } else if (this.stance === 'down') {
      part.body.wakeUp();
    }

    // Impulsion physique localisée (ragdoll) ou bascule animée (sujet encore debout)
    const dirV = normalize(req.worldDir);
    const dir = new CANNON.Vec3(...dirV);
    if (req.impulse > 0) {
      const body = part.body;
      const worldPoint = new CANNON.Vec3();
      if (req.worldPoint) {
        worldPoint.set(req.worldPoint[0], req.worldPoint[1], req.worldPoint[2]);
      } else {
        body.pointToWorldFrame(new CANNON.Vec3(...req.localPoint), worldPoint);
      }
      if (this.stance === 'down') {
        const rel = worldPoint.vsub(body.position);
        const impulse = dir.scale(req.impulse, new CANNON.Vec3());
        body.applyImpulse(impulse, rel);
      } else {
        this.life.addLurch(dirV, [worldPoint.x, worldPoint.y, worldPoint.z], req.impulse);
      }
    }

    // 1. Os touché
    let newBoneState: BoneState = 'intact';
    const boneId = this.resolvePrimaryBone(req.partId, req.localPoint);
    if (boneId && req.boneDamage > 0) {
      const bone = this.bones.get(boneId);
      if (bone) {
        const changed = this.damageBone(bone, req.boneDamage, req.woundProfile);
        if (changed) {
          outcome.boneStates.push({ boneId, state: bone.state });
        }
        newBoneState = bone.state;
      }
    }

    // 2. Tissus mous / plaies
    const localNormal = normalize(req.localNormal);
    let entryWound: WoundData | null = null;
    if (req.woundProfile === 'blunt') {
      const severity: 1 | 2 | 3 = req.tissueDamage >= 58 ? 2 : 1;
      entryWound = this.addWound({
        kind: 'bruise',
        partId: req.partId,
        title: PART_LABELS[req.partId],
        status: req.tissueDamage >= 52 ? 'HÉMATOME' : 'CONTUSION',
        severity,
        bleedRate: 0,
        pulse: false,
        clotSeconds: 1,
        localPoint: req.localPoint,
        localNormal,
        impactDir: req.worldDir,
        impactSpeed: req.impulse,
        pellets: 1,
        size: clamp(0.045 + req.tissueDamage * 0.0012, 0.045, 0.11),
      });
      this.pain += req.tissueDamage * 0.13;
    } else if (req.woundProfile === 'cut') {
      const severe = req.bleedRate >= 0.07;
      entryWound = this.addWound({
        kind: 'cut',
        partId: req.partId,
        title: PART_LABELS[req.partId],
        status: severe ? 'PLAIE PROFONDE' : 'PLAIE TRANCHANTE',
        severity: severe ? 3 : 2,
        bleedRate: req.bleedRate,
        pulse: false,
        clotSeconds: severe ? 15 : 24,
        localPoint: req.localPoint,
        localNormal,
        impactDir: req.worldDir,
        impactSpeed: req.impulse,
        pellets: 1,
        size: clamp(req.woundSize, 0.6, 2.2),
      });
      this.pain += req.tissueDamage * 0.22;
    } else {
      const pellets = Math.max(1, req.pellets);
      const closedFracture = newBoneState === 'fracture' || newBoneState === 'open';
      entryWound = this.addWound({
        kind: 'gunshot_entry',
        partId: req.partId,
        title: PART_LABELS[req.partId],
        status: pellets > 1 ? 'IMPACT BALISTIQUE' : 'PLAIE PAR BALLE (ENTRÉE)',
        severity: pellets > 1 || closedFracture ? 3 : 2,
        bleedRate: req.bleedRate,
        pulse: false,
        clotSeconds: 42,
        localPoint: req.localPoint,
        localNormal,
        impactDir: req.worldDir,
        impactSpeed: req.impulse,
        pellets,
        size: clamp(req.woundSize * (pellets > 1 ? 1.25 : 1), 0.55, 2.2),
      });
      this.pain += req.tissueDamage * 0.24;

      // Trou de sortie : plombs multiples, fracture, ou balle très énergétique
      if (pellets > 1 || closedFracture || req.boneDamage >= 56) {
        const exitLocal: V3 = [
          req.localPoint[0] - localNormal[0] * 0.1,
          req.localPoint[1] - localNormal[1] * 0.1,
          req.localPoint[2] - localNormal[2] * 0.1,
        ];
        const exitWound = this.addWound({
          kind: 'gunshot_exit',
          partId: req.partId,
          title: PART_LABELS[req.partId],
          status: 'PLAIE PAR BALLE (SORTIE)',
          severity: 3,
          bleedRate: req.bleedRate * 0.55,
          pulse: false,
          clotSeconds: 38,
          localPoint: exitLocal,
          localNormal: [-localNormal[0], -localNormal[1], -localNormal[2]],
          impactDir: [-req.worldDir[0], -req.worldDir[1], -req.worldDir[2]],
          impactSpeed: req.impulse * 0.7,
          pellets,
          size: clamp(req.woundSize * (pellets > 1 ? 1.7 : 1.35), 0.6, 2.3),
        });
        if (exitWound) {
          outcome.woundIds.push(exitWound.id);
          outcome.wounds.push(exitWound);
        }
      }
    }
    if (entryWound) {
      outcome.woundIds.push(entryWound.id);
      outcome.wounds.push(entryWound);
    }

    this.pain = clamp(this.pain, 0, 190);
    if (this.alive) this.registerReaction(req, outcome);
    outcome.killed = !this.alive;
    return outcome;
  }

  /** Réaction douloureuse : posture de protection, jauge d'équilibre et chute éventuelle. */
  private registerReaction(req: DamageRequest, outcome: DamageOutcome): void {
    const spec = reactionSpecFor(req.partId);
    this.hurtSpec = spec;

    if (this.stance !== 'alive') {
      this.refreshClutchTargets();
      return;
    }

    // Chaque coup déséquilibre un peu : il faut plusieurs coups appuyés (ou un choc
    // majeur : masse, fusil à bout portant) pour le faire chuter.
    let added = req.tissueDamage * 0.3 + req.boneDamage * 0.22 + req.impulse * 0.55;
    if (spec.kind === 'leg') added *= 1.25;
    else if (spec.kind === 'head') added *= 1.15;
    let buckle = false;
    for (const b of outcome.boneStates) {
      if (b.state === 'hairline') added += 6;
      else if (b.state === 'fracture') added += 16;
      else if (b.state === 'open') added += 32;
      if ((b.state === 'fracture' || b.state === 'open') && COLLAPSE_BONES.has(b.boneId)) buckle = true;
    }
    this.stagger = Math.min(150, this.stagger + added);

    if (buckle || this.stagger >= 100) {
      // Choc trop violent ou os porteur qui lâche : chute en ragdoll.
      this.collapse('buckling', { dir: normalize(req.worldDir), impulse: req.impulse });
      return;
    }
    const hold = clamp(1.7 + added * 0.01, 1.8, 3.0);
    this.life.react(spec, hold);
  }

  private resolvePrimaryBone(partId: PartId, localPoint: V3): string | null {
    switch (partId) {
      case 'head': return 'crane';
      case 'neck': return 'colonne_cervicale';
      case 'chest': return 'cage_thoracique';
      case 'abdomen': return 'colonne_lombaire';
      case 'pelvis': return 'bassin';
      case 'shoulderL': return 'clavicule_G';
      case 'shoulderR': return 'clavicule_D';
      case 'upperArmL': return 'humerus_G';
      case 'upperArmR': return 'humerus_D';
      case 'forearmL': return 'radius_cubitus_G';
      case 'forearmR': return 'radius_cubitus_D';
      case 'handL': return 'main_G';
      case 'handR': return 'main_D';
      case 'thighL': return localPoint[1] < -0.135 ? 'rotule_G' : 'femur_G';
      case 'thighR': return localPoint[1] < -0.135 ? 'rotule_D' : 'femur_D';
      case 'shinL': return localPoint[1] > 0.145 ? 'rotule_G' : 'tibia_G';
      case 'shinR': return localPoint[1] > 0.145 ? 'rotule_D' : 'tibia_D';
      case 'footL': return 'pied_G';
      case 'footR': return 'pied_D';
      default: return null;
    }
  }

  private damageBone(bone: BoneRuntime, amount: number, cause: string): boolean {
    const max = bone.def.maxHp;
    const previous = bone.state;
    bone.hp = Math.max(-max * 0.65, bone.hp - amount);
    const ratio = bone.hp / max;
    const next: BoneState = bone.hp <= 0 ? 'open' : ratio <= 0.15 ? 'fracture' : ratio <= 0.45 ? 'hairline' : 'intact';
    bone.state = next;

    if (next !== previous) {
      this.pain += next === 'hairline' ? 10 : next === 'fracture' ? 26 : 42;
      this.refreshBoneVisual(bone);
      const snapshot: BoneSnapshot = {
        id: bone.def.id,
        label: bone.def.label,
        partId: bone.def.partId,
        region: bone.def.focus,
        hp: bone.hp,
        maxHp: max,
        state: next,
      };
      this.bus.emit('bone:fractured', {
        bone: snapshot,
        previous,
        cause,
      });
    }
    if (next === 'open' && previous !== 'open') {
      this.handleOpenFracture(bone);
    }
    return next !== previous;
  }

  private handleOpenFracture(bone: BoneRuntime): void {
    const def = bone.def;
    const artery = ARTERY_DEFS.find((a) => a.boneIds.includes(def.id));
    if (artery) {
      this.severArtery(artery.id);
    } else if (def.id === 'bassin') {
      // Hémorragie pelvienne interne (pas d'artère nommée)
      this.addWound({
        kind: 'hemorrhage',
        partId: 'pelvis',
        title: 'Bassin',
        status: 'HÉMORRAGIE INTERNE',
        severity: 3,
        bleedRate: 0.12,
        pulse: true,
        clotSeconds: 999,
        localPoint: def.openPoint,
        localNormal: normalize(def.openNormal),
        impactDir: null,
        impactSpeed: 0,
        pellets: 1,
        size: 1.4,
      });
    }

    this.addWound({
      kind: 'open_fracture',
      partId: def.partId,
      title: def.label,
      status: 'FRACTURE OUVERTE',
      severity: 3,
      bleedRate: def.partId.startsWith('thigh') || def.partId.startsWith('shin') ? 0.095 : 0.075,
      pulse: false,
      clotSeconds: 26,
      localPoint: def.openPoint,
      localNormal: normalize(def.openNormal),
      impactDir: null,
      impactSpeed: 0,
      pellets: 1,
      size: def.partId.startsWith('thigh') || def.focus === 'pelvis' ? 2.0 : 1.65,
    });

    // Lésions létales : boîte crânienne ouverte ou rupture de la colonne cervicale.
    if (def.id === 'crane') this.die('Traumatisme crânien');
    else if (def.id === 'colonne_cervicale') this.die('Rupture médullaire');
  }

  private severArtery(arteryId: string): void {
    const artery = this.arteries.get(arteryId);
    if (!artery || artery.severed) return;
    artery.severed = true;
    this.refreshArteryVisual(artery);
    const snap: ArterySnapshot = {
      id: artery.def.id,
      label: artery.def.label,
      partId: artery.def.partId,
      region: artery.def.focus,
      severed: true,
    };
    this.bus.emit('artery:severed', { artery: snap });
    const rates: Record<string, number> = {
      carotide: 0.135, aorte: 0.15, brachiale_G: 0.13, brachiale_D: 0.13,
      radiale_G: 0.085, radiale_D: 0.085, femorale_G: 0.125, femorale_D: 0.125,
      tibiale_G: 0.075, tibiale_D: 0.075,
    };
    const pts = artery.def.points;
    const mid = pts[Math.floor(pts.length / 2)];
    this.addWound({
      kind: 'hemorrhage',
      partId: artery.def.partId,
      title: artery.def.label,
      status: 'HÉMORRAGIE',
      severity: 3,
      bleedRate: rates[arteryId] ?? 0.11,
      pulse: true,
      clotSeconds: 999,
      localPoint: mid,
      localNormal: [0, 0.1, 1],
      impactDir: null,
      impactSpeed: 0,
      pellets: 1,
      size: 1.2,
    });
    this.pain += 22;
  }

  private onBodyCollide(part: PartRuntime, event: { contact?: CANNON.ContactEquation }): void {
    if (this.restrained || !this.alive) return;
    const contact = event.contact;
    if (!contact) return;
    const impact = Math.abs(contact.getImpactVelocityAlongNormal());
    // Seuil élevé : seules les chutes / projections violentes blessent.
    if (impact < 8.8) return;
    if (this.simElapsed - part.lastCollisionDamage < 0.5) return;
    part.lastCollisionDamage = this.simElapsed;

    const body = part.body;
    const isI = contact.bi === body;
    const ri = isI ? contact.ri : contact.rj;
    const normal = isI ? contact.ni : contact.ni.negate();
    const worldPoint = new CANNON.Vec3(body.position.x + ri.x, body.position.y + ri.y, body.position.z + ri.z);
    const local = body.pointToLocalFrame(worldPoint, new CANNON.Vec3());
    const massFactor = Math.sqrt(body.mass / 6);
    const boneDamage = Math.max(0, (impact - 8.2) * 3.9 * massFactor);
    const tissueDamage = Math.max(0, (impact - 6.6) * 3.0 * massFactor);
    if (tissueDamage < 4 && boneDamage < 1) return;

    const req: DamageRequest = {
      partId: part.id,
      localPoint: [local.x, local.y, local.z],
      localNormal: [normal.x, normal.y, normal.z],
      worldDir: [normal.x * 0.3, -normal.y, normal.z * 0.3],
      impulse: 0,
      tissueDamage,
      boneDamage,
      woundProfile: 'blunt',
      weaponName: 'Impact / chute',
      bleedRate: 0,
      woundSize: 0.06,
      pellets: 1,
    };
    // Impact externe : pas de nouvelle impulsion, pas de libération (déjà dynamique)
    this.applyCollisionDamage(req);
  }

  /** Variante interne : évite l'émission « weapon:hit » et l'impulsion. */
  private applyCollisionDamage(req: DamageRequest): void {
    const boneId = this.resolvePrimaryBone(req.partId, req.localPoint);
    if (boneId) {
      const bone = this.bones.get(boneId);
      if (bone) this.damageBone(bone, req.boneDamage, 'fall');
    }
    if (req.tissueDamage >= 6) {
      this.addWound({
        kind: 'bruise',
        partId: req.partId,
        title: PART_LABELS[req.partId],
        status: 'CONTUSION',
        severity: req.tissueDamage > 45 ? 2 : 1,
        bleedRate: 0,
        pulse: false,
        clotSeconds: 1,
        localPoint: req.localPoint,
        localNormal: normalize(req.localNormal),
        impactDir: req.worldDir,
        impactSpeed: 0,
        pellets: 1,
        size: clamp(0.045 + req.tissueDamage * 0.0012, 0.045, 0.11),
      });
      this.pain = clamp(this.pain + req.tissueDamage * 0.1, 0, 190);
    }
  }

  private addWound(input: {
    kind: WoundKind;
    partId: PartId;
    title: string;
    status: string;
    severity: 1 | 2 | 3;
    bleedRate: number;
    pulse: boolean;
    clotSeconds: number;
    localPoint: V3;
    localNormal: V3;
    impactDir: V3 | null;
    impactSpeed: number;
    pellets: number;
    size: number;
  }): WoundData | null {
    if (this.wounds.length >= 90) return null;
    const wound: WoundData = {
      id: this.woundSeq++,
      kind: input.kind,
      partId: input.partId,
      title: input.title,
      status: input.status,
      severity: input.severity,
      bleedRate: input.bleedRate,
      currentBleed: input.bleedRate,
      pulse: input.pulse,
      age: 0,
      clotSeconds: input.clotSeconds,
      localPoint: [input.localPoint[0], input.localPoint[1], input.localPoint[2]],
      localNormal: normalize(input.localNormal),
      impactDir: input.impactDir,
      impactSpeed: input.impactSpeed,
      pellets: input.pellets,
      size: input.size,
    };
    this.wounds.push(wound);
    this.bus.emit('wound:added', { wound });
    return wound;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  CONSTANTES VITALES
  // ────────────────────────────────────────────────────────────────────────

  private updateVitals(h: number): void {
    let total = 0;
    for (const w of this.wounds) {
      w.age += h;
      if (w.bleedRate > 0 && this.alive) {
        const clot = w.pulse || w.kind === 'hemorrhage' ? 1 : clamp(1 - w.age / Math.max(1, w.clotSeconds), 0.16, 1);
        w.currentBleed = w.bleedRate * clot;
      } else {
        w.currentBleed = 0;
      }
      total += w.currentBleed;
    }
    this.totalBleedRate = total;

    if (this.alive) {
      this.bloodLiters = Math.max(0, this.bloodLiters - total * h);
      if (this.bloodLiters <= 0.0005) {
        this.bloodLiters = 0;
        this.die('Exsanguination');
      }
    }

    this.pain = Math.max(0, this.pain - 1.3 * h);
    const frac = this.bloodLiters / this.bloodMaxLiters;

    let targetBpm = 72 + Math.min(72, this.pain * 1.15);
    if (!this.alive) {
      targetBpm = 0;
    } else {
      if (frac < 0.74) targetBpm += (0.74 - frac) * 120;
      if (frac < 0.46) targetBpm -= (0.46 - frac) * 360;
      if (frac < 0.24) targetBpm -= (0.24 - frac) * 520;
      targetBpm = clamp(targetBpm, 0, 188);
    }

    const speed = this.alive ? 1.35 : 2.6;
    this.bpm += (targetBpm - this.bpm) * (1 - Math.exp(-h * speed));
    if (this.alive) {
      this.bpm = clamp(this.bpm + Math.sin(this.simElapsed * 2.1) * h * 0.45, 1, 190);
      this.heartPhase += (this.bpm / 60) * h;
      if (this.heartPhase >= 1) {
        this.heartPhase -= Math.floor(this.heartPhase);
        this.bus.emit('vitals:heartbeat', { bpm: this.bpm, alive: true });
      }
    } else {
      this.heartPhase = 0;
      this.bpm *= Math.exp(-h * 1.8);
      if (this.bpm < 0.4) this.bpm = 0;
    }

    // Statut dérivé
    const fractCount = this.countFractures();
    if (!this.alive) {
      this.statusKey = 'dead';
      this.statusLabel = 'DÉCÉDÉ';
    } else if (frac < 0.38 || this.bpm < 48 || this.bpm > 162) {
      this.statusKey = 'critical';
      this.statusLabel = 'CRITIQUE';
    } else if (frac < 0.72 || fractCount > 0 || this.pain > 62) {
      this.statusKey = 'unstable';
      this.statusLabel = 'INSTABLE';
    } else {
      this.statusKey = 'stable';
      this.statusLabel = 'STABLE';
    }
  }

  private countFractures(): number {
    let n = 0;
    for (const b of this.bones.values()) if (b.state === 'fracture' || b.state === 'open') n++;
    return n;
  }

  private die(cause: string): void {
    if (!this.alive) return;
    this.alive = false;
    this.deathCause = cause;
    this.statusKey = 'dead';
    this.statusLabel = 'DÉCÉDÉ';
    this.totalBleedRate = 0;
    for (const w of this.wounds) w.currentBleed = 0;
    if (this.stance !== 'down') this.collapse('buckling');
    this.refreshClutchTargets(true);
    this.bus.emit('subject:died', { cause });
    this.bus.emit('audio:death', {});
  }

  // ────────────────────────────────────────────────────────────────────────
  //  MOTEURS ARTICULAIRES
  // ────────────────────────────────────────────────────────────────────────

  private jointTone(def: JointDef): number {
    let tone: number;
    if (!this.alive) {
      tone = 0.24;
    } else if (this.stance === 'down') {
      // Vivant au sol : il perd de la force avec la douleur et la perte de sang.
      const frac = this.bloodLiters / this.bloodMaxLiters;
      tone = clamp(0.95 - this.pain * 0.0018 - (1 - frac) * 0.55, 0.42, 0.95);
    } else {
      tone = 1;
    }
    for (const boneId of def.bones) {
      const bone = this.bones.get(boneId);
      if (!bone) continue;
      if (bone.state === 'hairline') tone *= 0.62;
      else if (bone.state === 'fracture') tone *= 0.2;
      else if (bone.state === 'open') tone *= 0.055;
    }
    return clamp(tone, 0.02, 1);
  }

  private applyJointMotors(): void {
    for (const joint of this.joints) {
      const parent = joint.parent.body;
      const child = joint.child.body;
      if (parent.type !== CANNON.Body.DYNAMIC || child.type !== CANNON.Body.DYNAMIC) continue;
      const pSleep = parent.sleepState === CANNON.Body.SLEEPING;
      const cSleep = child.sleepState === CANNON.Body.SLEEPING;
      if (pSleep && cSleep) continue;
      if (pSleep) parent.wakeUp();
      if (cSleep) child.wakeUp();

      const def = joint.def;
      const tone = this.jointTone(def);
      const floppy = tone < 0.2;
      // Raideur et amortissement exprimés en fréquence angulaire (rad/s) puis
      // mis à l'échelle de l'inertie réduite de l'articulation : les petits
      // segments (mains, pieds, épaules) restent stables à 60 Hz.
      const ip = Math.max(1e-4, (parent.inertia.x + parent.inertia.y + parent.inertia.z) / 3);
      const ic = Math.max(1e-4, (child.inertia.x + child.inertia.y + child.inertia.z) / 3);
      const inertia = (ip * ic) / (ip + ic);
      const omega = clamp(2.1 * Math.sqrt(def.stiffness) * Math.sqrt(tone), 2.4, 22);
      const k = inertia * omega * omega;
      const zeta = def.type === 'hinge' ? 0.8 : 1.0;
      const damp = Math.min(2 * zeta * inertia * omega * (floppy ? 0.85 : 1), inertia * 26);

      const qp: Quat = [parent.quaternion.x, parent.quaternion.y, parent.quaternion.z, parent.quaternion.w];
      const qc: Quat = [child.quaternion.x, child.quaternion.y, child.quaternion.z, child.quaternion.w];
      let qRel = qMul(qConj(qp), qc);
      const target = this.jointTargets.get(def.id);
      if (target) qRel = qMul(qConj(target), qRel);
      if (qRel[3] < 0) qRel = [-qRel[0], -qRel[1], -qRel[2], -qRel[3]];
      const sinHalf = Math.hypot(qRel[0], qRel[1], qRel[2]);
      const e: V3 = [0, 0, 0];
      if (sinHalf > 1e-6) {
        const angle = 2 * Math.atan2(sinHalf, Math.min(1, qRel[3]));
        const f = angle / sinHalf;
        e[0] = qRel[0] * f;
        e[1] = qRel[1] * f;
        e[2] = qRel[2] * f;
      }
      const wRelWorld: V3 = [
        child.angularVelocity.x - parent.angularVelocity.x,
        child.angularVelocity.y - parent.angularVelocity.y,
        child.angularVelocity.z - parent.angularVelocity.z,
      ];
      const wRel = qRotate(qConj(qp), wRelWorld);
      const torque: V3 = [0, 0, 0];

      if (def.type === 'ball') {
        const angle = Math.hypot(e[0], e[1], e[2]);
        const maxAngle = (def.max ?? 1.2) * (floppy ? 2.15 : tone < 0.65 ? 1.35 : 1);
        const excess = Math.max(0, angle - maxAngle);
        const gain = k + excess * k * 16;
        const d = damp * (1 + Math.min(2.5, excess * 6));
        torque[0] = -gain * e[0] - d * wRel[0];
        torque[1] = -gain * e[1] - d * wRel[1];
        torque[2] = -gain * e[2] - d * wRel[2];
      } else {
        const ax = normalize(def.axis ?? [1, 0, 0]);
        const stretch = floppy ? 2.15 : tone < 0.65 ? 1.32 : 1;
        const lo = (def.min ?? -1) * stretch;
        const hi = (def.max ?? 1) * stretch;
        const eAxis = dot(e, ax);
        const ePerp: V3 = [e[0] - eAxis * ax[0], e[1] - eAxis * ax[1], e[2] - eAxis * ax[2]];
        const wAxis = dot(wRel, ax);
        const wPerp: V3 = [wRel[0] - wAxis * ax[0], wRel[1] - wAxis * ax[1], wRel[2] - wAxis * ax[2]];
        const swingBase = def.swingFactor ?? 3;
        const kSwing = k * (floppy ? 0.45 : swingBase);
        const dampPerp = damp * (floppy ? 0.8 : swingBase);

        let axisForce = -k * eAxis - damp * wAxis;
        if (eAxis > hi) axisForce += -(eAxis - hi) * k * 18 - damp * wAxis * 1.5;
        else if (eAxis < lo) axisForce += -(eAxis - lo) * k * 18 - damp * wAxis * 1.5;

        for (let i = 0; i < 3; i++) {
          torque[i] = -kSwing * ePerp[i] - dampPerp * wPerp[i] + axisForce * ax[i];
        }
      }

      // Limitation de sécurité pour éviter toute explosion numérique
      const mag = Math.hypot(torque[0], torque[1], torque[2]);
      if (mag > 115) {
        const f = 115 / mag;
        torque[0] *= f; torque[1] *= f; torque[2] *= f;
      }
      const tw = qRotate(qp, torque);
      child.torque.x += tw[0];
      child.torque.y += tw[1];
      child.torque.z += tw[2];
      parent.torque.x -= tw[0];
      parent.torque.y -= tw[1];
      parent.torque.z -= tw[2];
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  //  X-RAY & VISUELS
  // ────────────────────────────────────────────────────────────────────────

  setXrayMode(active: boolean): void {
    if (this.xray === active) return;
    this.xray = active;
    for (const part of this.parts.values()) {
      for (const mesh of part.meshes) {
        if (active) {
          mesh.material = this.materials.ghost;
          mesh.castShadow = false;
          mesh.renderOrder = 2;
        } else {
          mesh.material = mesh.userData.baseMaterial as THREE.Material;
          mesh.castShadow = Boolean(mesh.userData.baseCastShadow);
          mesh.renderOrder = 0;
        }
      }
    }
    for (const bone of this.bones.values()) this.refreshBoneVisual(bone);
    for (const artery of this.arteries.values()) this.refreshArteryVisual(artery);
  }

  get isXray(): boolean {
    return this.xray;
  }

  private refreshBoneVisual(bone: BoneRuntime): void {
    const def = bone.def;
    let material: THREE.Material;
    if (this.xray) {
      material = this.xrayBoneMats[bone.state] as THREE.Material;
    } else {
      material = this.bloodyBoneMat;
    }
    bone.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.userData.boneMesh) mesh.material = material;
    });

    if (this.xray) {
      bone.group.visible = true;
      bone.group.position.set(def.basePos[0], def.basePos[1], def.basePos[2]);
      bone.group.scale.setScalar(1);
    } else if (bone.state === 'open') {
      bone.group.visible = true;
      bone.group.position.set(
        def.basePos[0] + def.protrude[0],
        def.basePos[1] + def.protrude[1],
        def.basePos[2] + def.protrude[2],
      );
      bone.group.scale.setScalar(1.12);
    } else {
      bone.group.visible = false;
      bone.group.position.set(def.basePos[0], def.basePos[1], def.basePos[2]);
      bone.group.scale.setScalar(1);
    }
  }

  private refreshArteryVisual(artery: ArteryRuntime): void {
    artery.mesh.visible = this.xray;
    artery.mesh.material = artery.severed ? this.arteryBleedMat : this.arteryHealthyMat;
  }

  private updateXrayBlink(): void {
    if (!this.xray) return;
    const t = this.visualTime;
    this.xrayBoneMats.fracture.opacity = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(t * 11.5));
    this.xrayBoneMats.open.opacity = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 14.5 + 0.8));
    this.arteryBleedMat.opacity = Math.sin(t * 15.5) > 0.05 ? 1 : 0.22;
  }

  private syncVisuals(): void {
    for (const part of this.parts.values()) {
      const b = part.body;
      part.group.position.set(b.position.x, b.position.y, b.position.z);
      part.group.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  //  LECTURE D'ÉTAT (HUD, SCANNER, GORE)
  // ────────────────────────────────────────────────────────────────────────

  getVitals(): Vitals {
    return {
      bpm: this.bpm,
      bloodLiters: this.bloodLiters,
      bloodMaxLiters: this.bloodMaxLiters,
      bloodPercent: (this.bloodLiters / this.bloodMaxLiters) * 100,
      statusKey: this.statusKey,
      statusLabel: this.statusLabel,
      alive: this.alive,
      totalBleedRate: this.totalBleedRate,
      heartPhase: this.heartPhase,
    };
  }

  getDeathCause(): string {
    return this.deathCause;
  }

  getWounds(): readonly WoundData[] {
    return this.wounds;
  }

  getBones(): BoneSnapshot[] {
    return Array.from(this.bones.values()).map((b) => ({
      id: b.def.id,
      label: b.def.label,
      partId: b.def.partId,
      region: b.def.focus,
      hp: b.hp,
      maxHp: b.def.maxHp,
      state: b.state,
    }));
  }

  getArteries(): ArterySnapshot[] {
    return Array.from(this.arteries.values()).map((a) => ({
      id: a.def.id,
      label: a.def.label,
      partId: a.def.partId,
      region: a.def.focus,
      severed: a.severed,
    }));
  }

  /** Liste consolidée des blessures actives pour le HUD télémétrie. */
  getInjuryList(): InjuryEntry[] {
    const entries: InjuryEntry[] = [];
    for (const b of this.bones.values()) {
      if (b.state === 'intact') continue;
      entries.push({
        id: `bone-${b.def.id}`,
        title: b.def.label,
        status: b.state === 'hairline' ? 'FÊLURE' : b.state === 'fracture' ? 'FRACTURE' : 'FRACTURE OUVERTE',
        severity: b.state === 'open' ? 3 : b.state === 'fracture' ? 2 : 1,
        bleeding: false,
        source: 'bone',
      });
    }
    const bruiseCounts = new Map<PartId, number>();
    for (const w of this.wounds) {
      if (w.kind === 'bruise') {
        bruiseCounts.set(w.partId, (bruiseCounts.get(w.partId) ?? 0) + 1);
        continue;
      }
      if (w.kind === 'open_fracture') continue; // déjà couvert par l'os
      entries.push({
        id: `wound-${w.id}`,
        title: w.title,
        status: w.status,
        severity: w.severity,
        bleeding: w.currentBleed > 0.002 || (w.kind === 'hemorrhage' && this.alive),
        source: 'wound',
      });
    }
    for (const [partId, count] of bruiseCounts) {
      entries.push({
        id: `bruise-${partId}`,
        title: PART_LABELS[partId],
        status: count > 1 ? `CONTUSIONS ×${count}` : 'CONTUSION',
        severity: 1,
        bleeding: false,
        source: 'wound',
      });
    }
    const order = { 3: 0, 2: 1, 1: 2 } as const;
    entries.sort((a, b) => order[a.severity] - order[b.severity] || Number(b.bleeding) - Number(a.bleeding));
    return entries;
  }

  /** État temps réel des zones pour le schéma anatomique du scanner. */
  getSchematicState(): SchematicState {
    const zones: SchematicZone[] = [
      'head', 'neck', 'torso', 'pelvis', 'shoulderL', 'shoulderR', 'upperArmL', 'upperArmR',
      'forearmL', 'forearmR', 'handL', 'handR', 'thighL', 'thighR', 'kneeL', 'kneeR',
      'shinL', 'shinR', 'footL', 'footR',
    ];
    const state = {} as SchematicState;
    for (const z of zones) state[z] = { level: 0, bleeding: false };

    const raise = (zone: SchematicZone, level: 0 | 1 | 2 | 3, bleeding = false) => {
      const cur = state[zone];
      if (level > cur.level) cur.level = level;
      if (bleeding) cur.bleeding = true;
    };

    const boneZone: Record<string, { zone: SchematicZone; side?: 'L' | 'R' }> = {
      crane: { zone: 'head' }, colonne_cervicale: { zone: 'neck' },
      colonne_thoracique: { zone: 'torso' }, cage_thoracique: { zone: 'torso' }, colonne_lombaire: { zone: 'torso' },
      bassin: { zone: 'pelvis' },
      clavicule_G: { zone: 'shoulderL' }, clavicule_D: { zone: 'shoulderR' },
      humerus_G: { zone: 'upperArmL' }, humerus_D: { zone: 'upperArmR' },
      radius_cubitus_G: { zone: 'forearmL' }, radius_cubitus_D: { zone: 'forearmR' },
      main_G: { zone: 'handL' }, main_D: { zone: 'handR' },
      femur_G: { zone: 'thighL' }, femur_D: { zone: 'thighR' },
      rotule_G: { zone: 'kneeL' }, rotule_D: { zone: 'kneeR' },
      tibia_G: { zone: 'shinL' }, tibia_D: { zone: 'shinR' },
      pied_G: { zone: 'footL' }, pied_D: { zone: 'footR' },
    };
    for (const b of this.bones.values()) {
      if (b.state === 'intact') continue;
      const target = boneZone[b.def.id];
      if (!target) continue;
      raise(target.zone, b.state === 'open' ? 3 : b.state === 'fracture' ? 2 : 1, b.state === 'open');
    }

    const partZone: Record<PartId, SchematicZone> = {
      head: 'head', neck: 'neck', chest: 'torso', abdomen: 'torso', pelvis: 'pelvis',
      shoulderL: 'shoulderL', shoulderR: 'shoulderR', upperArmL: 'upperArmL', upperArmR: 'upperArmR',
      forearmL: 'forearmL', forearmR: 'forearmR', handL: 'handL', handR: 'handR',
      thighL: 'thighL', thighR: 'thighR', shinL: 'shinL', shinR: 'shinR', footL: 'footL', footR: 'footR',
    };
    for (const w of this.wounds) {
      if (w.kind === 'open_fracture') continue;
      const zone = partZone[w.partId];
      const bleeding = w.currentBleed > 0.002 || (w.kind === 'hemorrhage' && this.alive);
      if (w.kind === 'bruise') raise(zone, 1, false);
      else if (w.kind === 'hemorrhage') raise(zone, 3, bleeding);
      else raise(zone, w.severity >= 3 ? 3 : 2, bleeding);
    }
    return state;
  }

  /** Ancre visuelle d'un membre (pour attacher plaies, traînées et projections de sang). */
  getPartAnchor(partId: PartId): THREE.Group | null {
    return this.parts.get(partId)?.group ?? null;
  }

  getPartWorldPoint(partId: PartId, local: V3 = [0, 0, 0], out = new THREE.Vector3()): THREE.Vector3 {
    const part = this.parts.get(partId);
    if (!part) return out.set(0, 0, 0);
    const p = this.tmpV1;
    part.body.pointToWorldFrame(new CANNON.Vec3(...local), p);
    return out.set(p.x, p.y, p.z);
  }

  getGrappleTargetWorld(out = new THREE.Vector3()): THREE.Vector3 | null {
    if (!this.grapple) return null;
    return out.set(this.grapple.target.x, this.grapple.target.y, this.grapple.target.z);
  }

  getPartIdAtWorld(x: number, y: number, z: number, radius = 0.12): PartId | null {
    let best: PartId | null = null;
    let bestD = radius * radius;
    for (const part of this.parts.values()) {
      const dx = part.body.position.x - x;
      const dy = part.body.position.y - y;
      const dz = part.body.position.z - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = part.id;
      }
    }
    return best;
  }

  getBodyCenter(out = new THREE.Vector3()): THREE.Vector3 {
    const chest = this.parts.get('chest')!.body.position;
    const pelvis = this.parts.get('pelvis')!.body.position;
    return out.set((chest.x * 0.6 + pelvis.x * 0.4), (chest.y * 0.6 + pelvis.y * 0.4), (chest.z * 0.6 + pelvis.z * 0.4));
  }

  getRegionCenter(region: FocusRegion, out = new THREE.Vector3()): THREE.Vector3 {
    const pos = (id: PartId): THREE.Vector3 => {
      const p = this.parts.get(id)!.body.position;
      return new THREE.Vector3(p.x, p.y, p.z);
    };
    switch (region) {
      case 'head': return this.getPartWorldPoint('head', [0, 0.02, 0.02], out);
      case 'torso': return pos('chest').lerp(pos('abdomen'), 0.25);
      case 'pelvis': return pos('pelvis');
      case 'thighs': return pos('thighL').add(pos('thighR')).multiplyScalar(0.5);
      case 'knees': {
        const l = this.getPartWorldPoint('shinL', [0, 0.205, 0.02]);
        const r = this.getPartWorldPoint('shinR', [0, 0.205, 0.02]);
        return out.copy(l).add(r).multiplyScalar(0.5);
      }
      case 'shins': {
        const l = this.getPartWorldPoint('shinL', [0, -0.03, 0]);
        const r = this.getPartWorldPoint('shinR', [0, -0.03, 0]);
        return out.copy(l).add(r).multiplyScalar(0.5);
      }
      case 'feet': {
        const l = this.getPartWorldPoint('footL', [0, 0.02, 0.03]);
        const r = this.getPartWorldPoint('footR', [0, 0.02, 0.03]);
        return out.copy(l).add(r).multiplyScalar(0.5);
      }
      case 'all':
      default:
        return this.getBodyCenter(out);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.scene.remove(this.root);
  }
}
