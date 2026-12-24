import * as THREE from 'three';
import type { EventBus } from '../../core/EventBus';
import type { GameEventMap } from '../../core/events';
import type { GameSettings, PartId, QualityLevel, Vitals, WoundData } from '../../core/contracts';
import { createGoreTextures, type GoreTextures } from './goreTextures';

/** Port étroit vers le moteur ragdoll (aucune dépendance interne au module 2). */
export interface GoreRagdollPort {
  getPartAnchor(partId: PartId): THREE.Object3D | null;
  getVitals(): Vitals;
}

interface FlowData {
  mesh: THREE.Mesh;
  length: number;
  maxLength: number;
  width: number;
  speed: number;
}

interface WoundVisual {
  wound: WoundData;
  partGroup: THREE.Object3D;
  localBase: THREE.Vector3;
  normal: THREE.Vector3;
  meshes: THREE.Mesh[];
  flow: FlowData | null;
  emitAcc: number;
  isHemorrhage: boolean;
  isOpenFracture: boolean;
}

interface Drop {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  volume: number;
  splatter: boolean;
}

interface Puddle {
  mesh: THREE.Mesh;
  active: boolean;
  radius: number;
  targetRadius: number;
  maxRadius: number;
  x: number;
  z: number;
  rotation: number;
  variant: number;
  fading: boolean;
}

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const FLOOR_HIT_Y = 0.023;
const PUDDLE_Y = 0.0205;
const MAX_DROPS = 420;
const MAX_PUDDLES = 56;

/** Demi-dimensions des boîtes physiques, utiles pour placer les plaies de sortie. */
const PART_HALF: Record<PartId, [number, number, number]> = {
  head: [0.09, 0.115, 0.105], neck: [0.05, 0.052, 0.05], chest: [0.192, 0.14, 0.104],
  abdomen: [0.146, 0.093, 0.09], pelvis: [0.158, 0.086, 0.098],
  shoulderL: [0.07, 0.07, 0.07], shoulderR: [0.07, 0.07, 0.07],
  upperArmL: [0.054, 0.158, 0.054], upperArmR: [0.054, 0.158, 0.054],
  forearmL: [0.046, 0.143, 0.046], forearmR: [0.046, 0.143, 0.046],
  handL: [0.042, 0.072, 0.026], handR: [0.042, 0.072, 0.026],
  thighL: [0.08, 0.198, 0.083], thighR: [0.08, 0.198, 0.083],
  shinL: [0.056, 0.208, 0.058], shinR: [0.056, 0.208, 0.058],
  footL: [0.048, 0.05, 0.112], footR: [0.048, 0.05, 0.112],
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const rand = (a = 1, b = 0) => b + Math.random() * (a - b);

/**
 * Module 3 — GoreAndBloodSystem
 * Plaies 3D persistantes, gonflements, sang fluide (gouttes instanciées),
 * traînées sur le corps, projections directionnelles et flaques au sol.
 */
export class GoreAndBloodSystem {
  private readonly textures: GoreTextures;
  private readonly decalGeo = new THREE.PlaneGeometry(1, 1);
  private readonly sphereGeo = new THREE.SphereGeometry(1, 16, 12);
  private readonly decalMats: Record<string, THREE.MeshStandardMaterial>;
  private readonly streakMat: THREE.MeshStandardMaterial;
  private readonly bumpMat: THREE.MeshStandardMaterial;
  private readonly cavityMat: THREE.MeshStandardMaterial;
  private readonly puddleMats: THREE.MeshStandardMaterial[];

  private readonly visuals = new Map<number, WoundVisual>();

  // Gouttes instanciées
  private readonly drops: Drop[] = [];
  private readonly freeDropIndices: number[] = [];
  private activeDrops = 0;
  private readonly dropMesh: THREE.InstancedMesh;
  private readonly dropMaterial: THREE.MeshStandardMaterial;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  // Flaques
  private readonly puddleRoot = new THREE.Group();
  private readonly puddles: Puddle[] = [];

  // Réglages & état
  private bloodMult = 1;
  private qualityHigh = true;
  private xrayActive = false;
  private emitBudget = 0;
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly ragdoll: GoreRagdollPort,
    private readonly bus: EventBus<GameEventMap>,
    settings: GameSettings,
  ) {
    this.bloodMult = settings.bloodAmount;
    this.qualityHigh = settings.quality === 'high';
    this.textures = createGoreTextures();

    const decal = (tex: THREE.Texture, emissive = 0x260406, intensity = 0.4) =>
      new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        roughness: 0.34,
        metalness: 0.06,
        emissive,
        emissiveIntensity: intensity,
        emissiveMap: tex,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

    this.decalMats = {
      bruise: decal(this.textures.bruise, 0x1c0714, 0.3),
      cut: decal(this.textures.cut),
      gunshotEntry: decal(this.textures.gunshotEntry),
      gunshotExit: decal(this.textures.gunshotExit),
      openFracture: decal(this.textures.openFracture),
    };
    this.streakMat = new THREE.MeshStandardMaterial({
      map: this.textures.streak,
      transparent: true,
      depthWrite: false,
      roughness: 0.16,
      metalness: 0.12,
      emissive: 0x260406,
      emissiveIntensity: 0.35,
      emissiveMap: this.textures.streak,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.bumpMat = new THREE.MeshStandardMaterial({
      color: 0xc48072,
      roughness: 0.62,
      metalness: 0.02,
      transparent: true,
      opacity: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.cavityMat = new THREE.MeshStandardMaterial({
      color: 0x240105,
      roughness: 0.14,
      metalness: 0.15,
      emissive: 0x180002,
      emissiveIntensity: 0.7,
    });

    this.puddleMats = this.textures.puddles.map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          opacity: 0.96,
          depthWrite: false,
          roughness: 0.07,
          metalness: 0.22,
          emissive: 0x200104,
          emissiveIntensity: 0.5,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
    );

    // ── Flaques au sol ────────────────────────────────────────────────────
    this.puddleRoot.name = 'blood-floor-layer';
    scene.add(this.puddleRoot);
    const puddleGeo = new THREE.PlaneGeometry(1, 1);
    puddleGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_PUDDLES; i++) {
      const mesh = new THREE.Mesh(puddleGeo, this.puddleMats[0]);
      mesh.visible = false;
      mesh.frustumCulled = true;
      mesh.renderOrder = 1;
      mesh.position.set(0, PUDDLE_Y + i * 0.00035, 0);
      this.puddleRoot.add(mesh);
      this.puddles.push({
        mesh,
        active: false,
        radius: 0,
        targetRadius: 0,
        maxRadius: 0.5,
        x: 0,
        z: 0,
        rotation: 0,
        variant: 0,
        fading: false,
      });
    }

    // ── Gouttes instanciées ───────────────────────────────────────────────
    this.dropMaterial = new THREE.MeshStandardMaterial({
      color: 0x840911,
      roughness: 0.14,
      metalness: 0.06,
      emissive: 0x2e0004,
      emissiveIntensity: 0.6,
    });
    const dropGeo = new THREE.IcosahedronGeometry(1, 1);
    this.dropMesh = new THREE.InstancedMesh(dropGeo, this.dropMaterial, MAX_DROPS);
    this.dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dropMesh.frustumCulled = false;
    this.dropMesh.castShadow = false;
    this.dropMesh.count = 0;
    this.dropMesh.name = 'blood-droplets';
    scene.add(this.dropMesh);
    for (let i = 0; i < MAX_DROPS; i++) {
      this.drops.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        radius: 0.01,
        volume: 1,
        splatter: false,
      });
      this.freeDropIndices.push(i);
    }
    // La pile se vide par la fin : indices dans l'ordre croissant
    this.freeDropIndices.reverse();

    // ── Écoute des événements ─────────────────────────────────────────────
    this.offs.push(this.bus.on('wound:added', ({ wound }) => this.onWoundAdded(wound)));
    this.offs.push(
      this.bus.on('vitals:heartbeat', ({ alive }) => {
        if (alive) this.onHeartbeat();
      }),
    );
    this.offs.push(this.bus.on('subject:reset', () => this.clearAll()));
    this.offs.push(
      this.bus.on('scanner:active', ({ active }) => {
        this.xrayActive = active;
        this.applyXrayVisibility();
      }),
    );
    this.offs.push(
      this.bus.on('settings:changed', (s) => {
        this.bloodMult = s.bloodAmount;
        this.qualityHigh = s.quality === 'high';
      }),
    );
  }

  setBloodAmount(mult: number): void {
    this.bloodMult = clamp(mult, 0.5, 2);
  }

  setQuality(quality: QualityLevel): void {
    this.qualityHigh = quality === 'high';
  }

  private get dropCap(): number {
    return this.qualityHigh ? MAX_DROPS : 190;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  CRÉATION DES PLAIES
  // ────────────────────────────────────────────────────────────────────────

  private onWoundAdded(wound: WoundData): void {
    const partGroup = this.ragdoll.getPartAnchor(wound.partId);
    if (!partGroup) return;
    partGroup.updateWorldMatrix(true, false);

    const normal = new THREE.Vector3(...wound.localNormal).normalize();
    const localBase = new THREE.Vector3(...wound.localPoint);

    // Plaie de sortie : la repositionner sur la face opposée du membre
    if (wound.kind === 'gunshot_exit') {
      const half = PART_HALF[wound.partId];
      const support = Math.abs(normal.x) * half[0] + Math.abs(normal.y) * half[1] + Math.abs(normal.z) * half[2];
      localBase.addScaledVector(normal, 2 * support - 0.008);
    }

    const visual: WoundVisual = {
      wound,
      partGroup,
      localBase,
      normal,
      meshes: [],
      flow: null,
      emitAcc: 0,
      isHemorrhage: wound.kind === 'hemorrhage',
      isOpenFracture: wound.kind === 'open_fracture',
    };
    this.visuals.set(wound.id, visual);

    const register = (mesh: THREE.Mesh): THREE.Mesh => {
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      partGroup.add(mesh);
      visual.meshes.push(mesh);
      mesh.visible = !this.xrayActive;
      return mesh;
    };

    switch (wound.kind) {
      case 'bruise': {
        const r = clamp(wound.size, 0.04, 0.08);
        // Gonflement / ecchymose en relief
        const bump = new THREE.Mesh(this.sphereGeo, this.bumpMat);
        bump.quaternion.copy(this.alignToNormal(normal, 0));
        bump.position.copy(localBase).addScaledVector(normal, r * 0.06);
        bump.scale.set(r * 0.98, r * 0.82, r * 0.24);
        register(bump);
        const decal = this.makeDecal(this.decalMats.bruise, localBase, normal, rand(6.28), r * 2.15, r * 1.85, r * 0.27 + 0.004);
        register(decal);
        break;
      }
      case 'cut': {
        const s = clamp(wound.size, 0.6, 1.9);
        const w = 0.088 * s;
        const h = w * 0.5;
        const rot = rand(1.1, -1.1) + (Math.random() > 0.5 ? 0.4 : -0.4);
        // Creux sombre et humide
        const cavity = new THREE.Mesh(this.sphereGeo, this.cavityMat);
        cavity.quaternion.copy(this.alignToNormal(normal, rot));
        cavity.position.copy(localBase).addScaledVector(normal, 0.001);
        cavity.scale.set(w * 0.33, h * 0.24, 0.012 * s);
        register(cavity);
        register(this.makeDecal(this.decalMats.cut, localBase, normal, rot, w, h, 0.007));
        this.createFlow(visual, w * 0.3, 0.15 + 0.1 * s, 0.028 + wound.bleedRate * 0.35, register);
        break;
      }
      case 'gunshot_entry': {
        const s = clamp(wound.size, 0.55, 1.9);
        const w = 0.062 * s * (wound.pellets > 1 ? 1.22 : 1);
        const rot = rand(6.28);
        const cavity = new THREE.Mesh(this.sphereGeo, this.cavityMat);
        cavity.quaternion.copy(this.alignToNormal(normal, rot));
        cavity.position.copy(localBase).addScaledVector(normal, -0.001);
        cavity.scale.set(w * 0.27, w * 0.27, 0.012 * s);
        register(cavity);
        register(this.makeDecal(this.decalMats.gunshotEntry, localBase, normal, rot, w, w, 0.0065));
        this.createFlow(visual, w * 0.25, 0.13 + 0.08 * s, 0.03 + wound.bleedRate * 0.25, register);
        break;
      }
      case 'gunshot_exit': {
        const s = clamp(wound.size, 0.6, 2.0);
        const w = 0.108 * s;
        const rot = rand(6.28);
        const cavity = new THREE.Mesh(this.sphereGeo, this.cavityMat);
        cavity.quaternion.copy(this.alignToNormal(normal, rot));
        cavity.position.copy(localBase).addScaledVector(normal, -0.002);
        cavity.scale.set(w * 0.3, w * 0.28, 0.018 * s);
        register(cavity);
        register(this.makeDecal(this.decalMats.gunshotExit, localBase, normal, rot, w, w, 0.008));
        this.createFlow(visual, w * 0.3, 0.16 + 0.09 * s, 0.034 + wound.bleedRate * 0.25, register);
        break;
      }
      case 'open_fracture': {
        const s = clamp(wound.size, 1.0, 2.1);
        const w = 0.098 * s;
        const rot = rand(0.8, -0.8);
        const cavity = new THREE.Mesh(this.sphereGeo, this.cavityMat);
        cavity.quaternion.copy(this.alignToNormal(normal, rot));
        cavity.position.copy(localBase).addScaledVector(normal, -0.004);
        cavity.scale.set(w * 0.34, w * 0.32, 0.02 * s);
        register(cavity);
        register(this.makeDecal(this.decalMats.openFracture, localBase, normal, rot, w, w, 0.007));
        this.createFlow(visual, w * 0.3, 0.18 + 0.1 * s, 0.04 + wound.bleedRate * 0.25, register);
        break;
      }
      case 'hemorrhage':
      default:
        // Hémorragie : pas de décalque, le sang jaillit par pulsations cardiaques.
        break;
    }
    if (this.xrayActive) this.applyXrayVisibility();
    this.spawnInitialBurst(visual);
  }

  private alignToNormal(normal: THREE.Vector3, rotation: number): THREE.Quaternion {
    const qAlign = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, normal);
    if (rotation !== 0) {
      const qRot = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, rotation);
      qAlign.multiply(qRot);
    }
    return qAlign;
  }

  private makeDecal(
    material: THREE.Material, localBase: THREE.Vector3, normal: THREE.Vector3,
    rotation: number, width: number, height: number, offset: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.decalGeo, material);
    mesh.quaternion.copy(this.alignToNormal(normal, rotation));
    mesh.position.copy(localBase).addScaledVector(normal, offset);
    mesh.scale.set(width, height, 1);
    return mesh;
  }

  private createFlow(
    visual: WoundVisual, width: number, maxLength: number, speed: number,
    register: (mesh: THREE.Mesh) => THREE.Mesh,
  ): void {
    const mesh = new THREE.Mesh(this.decalGeo, this.streakMat);
    mesh.position.copy(visual.localBase).addScaledVector(visual.normal, 0.0045);
    const length = 0.025;
    mesh.scale.set(width, length, 1);
    register(mesh);
    visual.flow = { mesh, length, maxLength, width, speed };
    this.updateFlow(visual, 0);
  }

  private applyXrayVisibility(): void {
    for (const v of this.visuals.values()) {
      for (const mesh of v.meshes) mesh.visible = !this.xrayActive;
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  //  PROJECTIONS & SAIGNEMENTS
  // ────────────────────────────────────────────────────────────────────────

  private woundWorld(visual: WoundVisual): { pos: THREE.Vector3; normal: THREE.Vector3 } {
    visual.partGroup.updateWorldMatrix(true, false);
    const pos = visual.localBase.clone().addScaledVector(visual.normal, 0.014);
    visual.partGroup.localToWorld(pos);
    const normal = visual.normal.clone().transformDirection(visual.partGroup.matrixWorld).normalize();
    return { pos, normal };
  }

  private spawnDrop(pos: THREE.Vector3, vel: THREE.Vector3, radius: number, volume: number, splatter: boolean): void {
    if (this.activeDrops >= this.dropCap || this.freeDropIndices.length === 0) return;
    const idx = this.freeDropIndices.pop()!;
    const d = this.drops[idx];
    d.active = true;
    d.pos.copy(pos);
    d.vel.copy(vel);
    d.radius = radius;
    d.volume = volume;
    d.splatter = splatter;
    this.activeDrops++;
  }

  private randomUnit(out: THREE.Vector3): THREE.Vector3 {
    const z = rand(2, -2);
    const a = rand(6.283);
    const r = Math.sqrt(Math.max(0, 1 - (z * z) / 4));
    return out.set(Math.cos(a) * r, Math.sin(a) * r, z / 2).normalize();
  }

  private spawnInitialBurst(visual: WoundVisual): void {
    const w = visual.wound;
    const { pos, normal } = this.woundWorld(visual);
    const impact = w.impactDir ? new THREE.Vector3(...w.impactDir).normalize() : normal.clone();
    const s = clamp(w.size, 0.6, 1.9);
    let count = 0;
    switch (w.kind) {
      case 'cut': count = Math.round((5 + 5 * s) * this.bloodMult); break;
      case 'gunshot_entry': count = Math.round((9 + 3 * Math.min(w.pellets, 6)) * this.bloodMult); break;
      case 'gunshot_exit': count = Math.round(13 * this.bloodMult); break;
      case 'open_fracture': count = Math.round(13 * s * this.bloodMult); break;
      case 'hemorrhage': count = Math.round(12 * this.bloodMult); break;
      default: return;
    }
    count = Math.min(count, 26);
    const rv = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      this.randomUnit(rv);
      const dir = new THREE.Vector3();
      let speed = 2;
      if (w.kind === 'cut') {
        dir.copy(normal).multiplyScalar(0.7).addScaledVector(UP, 0.6).addScaledVector(impact, 0.25).addScaledVector(rv, 0.75);
        speed = rand(3.1, 0.9);
      } else if (w.kind === 'gunshot_entry') {
        dir.copy(impact).multiplyScalar(-0.55).addScaledVector(normal, 0.95).addScaledVector(rv, 0.6).addScaledVector(UP, 0.35);
        speed = rand(4.6, 1.2);
      } else if (w.kind === 'gunshot_exit') {
        dir.copy(impact).multiplyScalar(1.0).addScaledVector(normal, 0.85).addScaledVector(rv, 0.7).addScaledVector(UP, 0.3);
        speed = rand(5.8, 1.8);
      } else if (w.kind === 'open_fracture') {
        dir.copy(normal).multiplyScalar(1.0).addScaledVector(UP, 0.5).addScaledVector(impact, 0.4).addScaledVector(rv, 0.7);
        speed = rand(4.8, 1.4) * Math.min(1.35, s);
      } else {
        dir.copy(normal).multiplyScalar(1.1).addScaledVector(UP, 0.35).addScaledVector(rv, 0.65);
        speed = rand(3.8, 1.2);
      }
      if (dir.lengthSq() < 1e-4) dir.copy(normal);
      dir.normalize();
      const vel = dir.multiplyScalar(speed);
      const radius = rand(0.026, 0.011) * clamp(s, 0.8, 1.55);
      this.spawnDrop(pos, vel, radius, 0.75 + s * 0.55, true);
    }
  }

  private onHeartbeat(): void {
    const vitals = this.ragdoll.getVitals();
    if (!vitals.alive) return;
    const rv = new THREE.Vector3();
    for (const v of this.visuals.values()) {
      const w = v.wound;
      if (!w.pulse || w.currentBleed <= 0.0005) continue;
      const { pos, normal } = this.woundWorld(v);
      const count = clamp(Math.round(w.currentBleed * 62 * this.bloodMult + 2), 2, 15);
      for (let i = 0; i < count; i++) {
        this.randomUnit(rv);
        const dir = normal.clone().multiplyScalar(rand(3.1, 1.5)).addScaledVector(UP, rand(1.6, 0.35)).addScaledVector(rv, 0.95);
        dir.normalize().multiplyScalar(rand(5.2, 2.6));
        this.spawnDrop(pos, dir, rand(0.028, 0.013), 1.1 + w.size * 0.45, true);
      }
    }
  }

  private emitOozeDrop(visual: WoundVisual): void {
    const w = visual.wound;
    const { pos, normal } = this.woundWorld(visual);
    const rv = this.randomUnit(new THREE.Vector3());
    const dir = new THREE.Vector3();
    if (visual.isHemorrhage) {
      dir.copy(normal).multiplyScalar(rand(1.6, 0.7)).addScaledVector(UP, 0.25).addScaledVector(rv, 0.45);
    } else {
      dir.copy(normal).multiplyScalar(rand(0.45, 0.1)).addScaledVector(rv, 0.18);
      dir.y -= 0.25;
    }
    const speed = visual.isHemorrhage ? rand(2.4, 1.0) : rand(1.0, 0.2);
    dir.normalize().multiplyScalar(speed);
    const radius = visual.isHemorrhage ? rand(0.02, 0.011) : rand(0.015, 0.007) * clamp(w.size, 0.75, 1.5);
    this.spawnDrop(pos, dir, radius, (0.55 + w.size * 0.35) * (visual.isHemorrhage ? 1.3 : 1), visual.isHemorrhage);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  MISE À JOUR
  // ────────────────────────────────────────────────────────────────────────

  update(dt: number, simulationActive: boolean): void {
    this.updatePuddles(dt);
    if (!simulationActive) return;

    const vitals = this.ragdoll.getVitals();
    const clampedDt = Math.min(dt, 0.05);

    // 1. Écoulement sur la peau + émission continue
    this.emitBudget = Math.min(this.emitBudget + clampedDt * 60, 4);
    for (const v of this.visuals.values()) {
      const w = v.wound;
      const bleeding = w.bleedRate > 0 && w.currentBleed > 0.0003 && vitals.alive;
      if (v.flow) this.updateFlow(v, clampedDt);
      if (!bleeding) continue;

      const ratePerSec = v.isHemorrhage
        ? w.currentBleed * 4.5 * this.bloodMult
        : w.currentBleed * (v.isOpenFracture ? 22 : 28) * this.bloodMult;
      v.emitAcc += ratePerSec * clampedDt;
      let guard = 0;
      while (v.emitAcc >= 1 && guard < 6) {
        v.emitAcc -= 1;
        this.emitOozeDrop(v);
        guard++;
      }
    }

    // 2. Physique des gouttes
    let rendered = 0;
    for (let i = 0; i < MAX_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      d.vel.y -= 9.81 * clampedDt;
      d.vel.multiplyScalar(Math.exp(-clampedDt * 0.28));
      d.pos.addScaledVector(d.vel, clampedDt);

      if (d.pos.y <= FLOOR_HIT_Y) {
        this.addFloorHit(d.pos.x, d.pos.z, d.volume, d.splatter);
        d.active = false;
        this.activeDrops--;
        this.freeDropIndices.push(i);
        continue;
      }
      if (Math.abs(d.pos.x) > 4.16 || Math.abs(d.pos.z) > 4.46 || d.pos.y > 3.55) {
        d.active = false;
        this.activeDrops--;
        this.freeDropIndices.push(i);
        continue;
      }

      // Rendu instancié : étirement léger selon la vitesse
      const speed = d.vel.length();
      this.dummy.position.copy(d.pos);
      if (speed > 0.4) {
        this.tmpVec.copy(d.vel).multiplyScalar(1 / speed);
        this.dummy.quaternion.setFromUnitVectors(UP, this.tmpVec);
      } else {
        this.dummy.quaternion.identity();
      }
      const stretch = 1 + Math.min(1.9, speed * 0.22);
      this.dummy.scale.set(d.radius, d.radius * stretch, d.radius);
      this.dummy.updateMatrix();
      this.dropMesh.setMatrixAt(rendered, this.dummy.matrix);
      rendered++;
    }
    this.dropMesh.count = rendered;
    if (rendered > 0 || this.dropMesh.userData.wasNonZero) {
      this.dropMesh.instanceMatrix.needsUpdate = true;
      this.dropMesh.userData.wasNonZero = rendered > 0;
    }
  }

  private updateFlow(visual: WoundVisual, dt: number): void {
    const flow = visual.flow;
    if (!flow) return;
    const w = visual.wound;
    const vitals = this.ragdoll.getVitals();
    if (dt > 0 && w.bleedRate > 0 && w.currentBleed > 0.0005 && vitals.alive) {
      flow.length = Math.min(flow.maxLength, flow.length + flow.speed * dt);
    }

    // Direction de la gravité projetée dans le repère local du membre
    const group = visual.partGroup;
    group.getWorldQuaternion(this.tmpQuat).invert();
    const gLocal = this.tmpVec.set(0, -1, 0).applyQuaternion(this.tmpQuat);
    const N = visual.normal;
    const tangent = this.tmpVec2.copy(gLocal).addScaledVector(N, -gLocal.dot(N));
    if (tangent.lengthSq() < 0.01) {
      tangent.set(0, -1, 0).addScaledVector(N, N.y);
    }
    if (tangent.lengthSq() < 1e-4) {
      tangent.set(1, 0, 0).addScaledVector(N, -N.x);
    }
    if (tangent.lengthSq() < 1e-4) tangent.set(0, 0, 1);
    tangent.normalize();

    const Y = tangent.clone().negate();
    const Z = N;
    const X = new THREE.Vector3().crossVectors(Y, Z).normalize();
    Y.crossVectors(Z, X).normalize();
    const basis = new THREE.Matrix4().makeBasis(X, Y, Z);
    flow.mesh.quaternion.setFromRotationMatrix(basis);
    flow.mesh.position
      .copy(visual.localBase)
      .addScaledVector(tangent, flow.length / 2)
      .addScaledVector(N, 0.0052);
    flow.mesh.scale.set(flow.width * (0.55 + 0.45 * Math.min(1, flow.length / Math.max(0.05, flow.maxLength))), flow.length, 1);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  FLAQUES AU SOL
  // ────────────────────────────────────────────────────────────────────────

  private allocatePuddle(x: number, z: number, targetRadius: number, maxRadius: number): Puddle | null {
    const cx = clamp(x, -4.05, 4.05);
    const cz = clamp(z, -4.38, 4.38);
    let chosen: Puddle | null = null;
    for (const p of this.puddles) {
      if (!p.active) { chosen = p; break; }
    }
    if (!chosen) {
      // Recyclage : la plus petite flaque suffisamment éloignée
      let smallest: Puddle | null = null;
      for (const p of this.puddles) {
        if (Math.hypot(p.x - cx, p.z - cz) < 0.55) continue;
        if (!smallest || p.targetRadius < smallest.targetRadius) smallest = p;
      }
      if (!smallest || smallest.targetRadius > targetRadius * 1.4) return null;
      chosen = smallest;
    }
    chosen.active = true;
    chosen.fading = false;
    chosen.x = cx;
    chosen.z = cz;
    chosen.variant = Math.floor(rand(this.puddleMats.length, 0));
    chosen.rotation = rand(6.283);
    chosen.radius = targetRadius * 0.3;
    chosen.targetRadius = targetRadius;
    chosen.maxRadius = maxRadius;
    chosen.mesh.material = this.puddleMats[chosen.variant];
    chosen.mesh.position.set(cx, PUDDLE_Y + this.puddles.indexOf(chosen) * 0.00035, cz);
    chosen.mesh.rotation.y = chosen.rotation;
    chosen.mesh.visible = true;
    return chosen;
  }

  private addFloorHit(x: number, z: number, volume: number, splatter: boolean): void {
    if (Math.abs(x) > 4.2 || Math.abs(z) > 4.5) return;
    let best: Puddle | null = null;
    let bestDist = Infinity;
    for (const p of this.puddles) {
      if (!p.active || p.fading) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < p.targetRadius * 1.25 + 0.17 && d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    const growth = 0.0062 * volume * this.bloodMult;
    if (best) {
      best.targetRadius = Math.min(best.maxRadius, best.targetRadius + growth);
      if (splatter && Math.random() < 0.34) {
        const a = rand(6.283);
        const dist = best.targetRadius + rand(0.18, 0.04);
        const r = clamp(0.022 + volume * 0.012, 0.022, 0.06);
        this.allocatePuddle(x + Math.cos(a) * dist, z + Math.sin(a) * dist, r, r + 0.12);
      }
      return;
    }
    const baseR = clamp(0.04 + volume * 0.02 * this.bloodMult, 0.045, 0.15) * (splatter ? 0.85 : 1);
    this.allocatePuddle(x, z, baseR, 0.34 + rand(0.42, 0.08));
  }

  private updatePuddles(dt: number): void {
    for (const p of this.puddles) {
      if (!p.active) continue;
      if (p.fading) {
        p.radius += (0 - p.radius) * (1 - Math.exp(-dt * 13));
        if (p.radius < 0.006) {
          p.active = false;
          p.radius = 0;
          p.mesh.visible = false;
          continue;
        }
      } else {
        p.radius += (p.targetRadius - p.radius) * (1 - Math.exp(-dt * 4.8));
      }
      const s = p.radius * 2.35;
      p.mesh.scale.set(s, 1, s);
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  //  NETTOYAGE / RESET
  // ────────────────────────────────────────────────────────────────────────

  clearAll(): void {
    for (const v of this.visuals.values()) {
      for (const mesh of v.meshes) {
        mesh.parent?.remove(mesh);
      }
    }
    this.visuals.clear();

    for (let i = 0; i < MAX_DROPS; i++) {
      const d = this.drops[i];
      d.active = false;
    }
    this.freeDropIndices.length = 0;
    for (let i = 0; i < MAX_DROPS; i++) this.freeDropIndices.push(i);
    this.activeDrops = 0;
    this.dropMesh.count = 0;
    this.dropMesh.instanceMatrix.needsUpdate = true;

    for (const p of this.puddles) {
      if (!p.active) continue;
      p.fading = true;
      p.targetRadius = 0;
    }
  }

  dispose(): void {
    this.clearAll();
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.scene.remove(this.dropMesh);
    this.scene.remove(this.puddleRoot);
  }
}
