import * as THREE from 'three';
import type { EventBus } from '../../core/EventBus';
import type { GameEventMap } from '../../core/events';
import type {
  AppState,
  DamageOutcome,
  DamageRequest,
  PartId,
  RaycastHit,
  WeaponDefinition,
  WeaponId,
} from '../../core/contracts';
import { PART_LABELS } from '../../core/contracts';
import type { CameraRig } from '../../core/CameraRig';
import { WEAPON_ORDER, WEAPONS } from './weaponData';
import { WEAPON_ICONS } from './weaponIcons';
import { buildWeaponModel, type WeaponViewModel } from './weaponModels';

/** Port public du ragdoll (armes, grappin, dégâts). */
export interface ArsenalRagdollPort {
  raycast(raycaster: THREE.Raycaster): RaycastHit | null;
  applyDamage(req: DamageRequest): DamageOutcome;
  startGrapple(partId: PartId, localPoint: [number, number, number]): void;
  updateGrappleTarget(x: number, y: number, z: number): void;
  stopGrapple(): void;
  getGrappleWorldPoint(out: THREE.Vector3): boolean;
  readonly isGrappling: boolean;
  readonly stanceState: 'restrained' | 'alive' | 'down';
}

interface ViewConfig {
  pos: [number, number, number];
  rot: [number, number, number];
  scale: number;
}

const VIEW_CONFIG: Record<WeaponId, ViewConfig> = {
  hand: { pos: [0.3, -0.37, -0.56], rot: [0.2, 0.22, 0.55], scale: 0.92 },
  bat: { pos: [0.37, -0.47, -0.74], rot: [-0.28, 0.24, 0.62], scale: 0.8 },
  mace: { pos: [0.38, -0.46, -0.76], rot: [-0.3, 0.28, 0.6], scale: 0.84 },
  knife: { pos: [0.3, -0.3, -0.52], rot: [-0.12, 0.22, 0.34], scale: 1.0 },
  axe: { pos: [0.39, -0.46, -0.7], rot: [-0.25, 0.3, 0.52], scale: 0.78 },
  pistol: { pos: [0.235, -0.215, -0.46], rot: [0.02, 0.075, -0.02], scale: 1.0 },
  shotgun: { pos: [0.25, -0.235, -0.38], rot: [0.01, 0.075, 0.0], scale: 0.86 },
};

const SUBLABELS: Record<WeaponId, string> = {
  hand: 'Attraper · Projeter',
  bat: 'Contondant · Fracture',
  mace: 'Broyage osseux',
  knife: 'Incision profonde',
  axe: 'Plaie béante',
  pistol: '9 mm · Percutant',
  shotgun: '8 plombs · Recul',
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const rand = (a = 1, b = 0) => b + Math.random() * (a - b);

type PointerMode = 'camera' | 'pinch' | 'grapple' | 'ignored';

interface PointerInfo {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  mode: PointerMode;
  moved: boolean;
}

interface Tracer {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
}

const TRACER_COUNT = 8;

/**
 * Module 5 — WeaponArsenalManager
 * Sélection d'armes, modèles 3D de vue subjective, projectiles hitscan, recul,
 * mêlée, grappin et gestuelle tactile (1 doigt = action/orbite, pincement = zoom).
 */
export class WeaponArsenalManager {
  private readonly uiRoot: HTMLElement;
  private readonly rail: HTMLElement;
  private readonly railScroll: HTMLElement;
  private readonly railToggle: HTMLButtonElement;
  private readonly reticle: HTMLElement;
  private readonly hitmarker: HTMLElement;
  private readonly coarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  private readonly viewRoot = new THREE.Group();
  private readonly models = new Map<WeaponId, WeaponViewModel>();

  private readonly raycaster = new THREE.Raycaster();
  private readonly tmpNdc = new THREE.Vector2();
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();

  private readonly tracers: Tracer[] = [];
  private tracerCursor = 0;
  private readonly tether: THREE.Line;
  private readonly tetherMat: THREE.LineBasicMaterial;
  private readonly tetherGeo: THREE.BufferGeometry;

  private readonly pointers = new Map<number, PointerInfo>();
  private pinchDist = 0;
  private grabPointerId: number | null = null;
  private grabDepth = 3;
  private readonly grabRay = new THREE.Raycaster();
  private readonly grabTarget = new THREE.Vector3();

  private currentId: WeaponId | null = null;
  private enabled = false;
  private scannerActive = false;
  private cooldown = 0;
  private time = 0;
  private actionT = 1;
  private actionDuration = 1;
  private recoil = 0;
  private switchT = 0;
  private flashTimer = 0;
  private flashMax = 0.065;
  private hitmarkerTimer = 0;
  private readonly offs: (() => void)[] = [];
  private readonly disposed = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly dom: HTMLCanvasElement,
    private readonly ragdoll: ArsenalRagdollPort,
    private readonly cameraRig: CameraRig,
    private readonly bus: EventBus<GameEventMap>,
    uiHost: HTMLElement,
  ) {
    // La caméra doit être dans la scène pour afficher les modèles de vue subjective
    if (!camera.parent) scene.add(camera);
    this.viewRoot.name = 'weapon-viewmodels';
    camera.add(this.viewRoot);

    // ── Modèles 3D ────────────────────────────────────────────────────────
    for (const id of WEAPON_ORDER) {
      const model = buildWeaponModel(id);
      const cfg = VIEW_CONFIG[id];
      model.root.position.set(...cfg.pos);
      model.root.rotation.set(...cfg.rot);
      model.root.scale.setScalar(cfg.scale);
      model.root.visible = false;
      model.muzzleFlash.visible = false;
      model.flashLight.intensity = 0;
      this.viewRoot.add(model.root);
      this.models.set(id, model);
    }
    this.viewRoot.visible = false;

    // ── Interface (rail d'armes, réticule, hitmarker) ─────────────────────
    uiHost.innerHTML = this.template();
    this.uiRoot = uiHost.querySelector('#weapon-ui')!;
    this.rail = uiHost.querySelector('#weapon-rail')!;
    this.railScroll = uiHost.querySelector('#rail-scroll')!;
    this.railToggle = uiHost.querySelector<HTMLButtonElement>('#rail-toggle')!;
    this.reticle = uiHost.querySelector('#weapon-reticle')!;
    this.hitmarker = uiHost.querySelector('#weapon-hitmarker')!;
    // Sur téléphone (tactile, petit écran ou paysage bas), l'arsenal démarre replié.
    if (this.coarsePointer || window.innerWidth < 720 || window.innerHeight < 540) {
      this.rail.classList.add('is-collapsed');
      this.railToggle.setAttribute('aria-expanded', 'false');
    }

    this.railScroll.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-weapon]');
      if (!btn) return;
      e.preventDefault();
      this.bus.emit('audio:ui', { kind: 'click' });
      this.selectWeapon(btn.dataset.weapon as WeaponId);
      // Au doigt, on referme le panneau pour rendre la main au sujet.
      if (this.coarsePointer && !this.rail.classList.contains('is-collapsed')) {
        this.rail.classList.add('is-collapsed');
        this.railToggle.setAttribute('aria-expanded', 'false');
      }
    });
    this.railToggle.addEventListener('click', (e) => {
      e.preventDefault();
      const collapsed = this.rail.classList.toggle('is-collapsed');
      this.railToggle.setAttribute('aria-expanded', String(!collapsed));
      this.bus.emit('audio:ui', { kind: 'click' });
    });

    // ── Traînées de balles ────────────────────────────────────────────────
    for (let i = 0; i < TRACER_COUNT; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0xffd28a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      line.renderOrder = 15;
      scene.add(line);
      this.tracers.push({ line, mat, life: 0, maxLife: 0.09 });
    }

    // ── Ligne de grappin ──────────────────────────────────────────────────
    this.tetherGeo = new THREE.BufferGeometry();
    this.tetherGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.tetherMat = new THREE.LineBasicMaterial({
      color: 0x6feaff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.tether = new THREE.Line(this.tetherGeo, this.tetherMat);
    this.tether.frustumCulled = false;
    this.tether.visible = false;
    this.tether.renderOrder = 14;
    scene.add(this.tether);

    // ── Événements ────────────────────────────────────────────────────────
    this.offs.push(
      this.bus.on('app:state', ({ state }) => this.onAppState(state)),
    );
    this.offs.push(
      this.bus.on('scanner:active', ({ active }) => {
        this.scannerActive = active;
        this.uiRoot.classList.toggle('scanner-on', active);
        if (active) {
          this.cancelAllPointers();
          if (this.ragdoll.isGrappling || this.grabPointerId !== null) this.finishGrapple();
        }
        this.syncViewModelVisibility();
      }),
    );
    this.offs.push(
      this.bus.on('subject:reset', () => {
        this.cooldown = 0;
        this.recoil = 0;
        this.flashTimer = 0;
        this.cancelAllPointers();
        if (this.grabPointerId !== null) this.finishGrapple();
      }),
    );

    // ── Gestes tactiles / souris ──────────────────────────────────────────
    this.dom.addEventListener('pointerdown', this.onPointerDown, { passive: false });
    this.dom.addEventListener('pointermove', this.onPointerMove, { passive: false });
    this.dom.addEventListener('pointerup', this.onPointerUp, { passive: false });
    this.dom.addEventListener('pointercancel', this.onPointerCancel, { passive: false });
    this.dom.addEventListener('wheel', this.onWheel, { passive: false });
    this.dom.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onBlur);

    this.selectWeaponInternal('hand', true);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  TEMPLATE UI
  // ────────────────────────────────────────────────────────────────────────

  private template(): string {
    const groups: string[] = [];
    let lastCat = '';
    WEAPON_ORDER.forEach((id, idx) => {
      const def = WEAPONS[id];
      if (def.category !== lastCat) {
        if (lastCat) groups.push('</div>');
        groups.push(`<div class="weapon-group"><span class="weapon-group-label">${def.category}</span>`);
        lastCat = def.category;
      }
      groups.push(`
        <button type="button" class="weapon-item" data-weapon="${id}" title="${def.name} — ${def.hint}" aria-pressed="false">
          <span class="w-icon">${WEAPON_ICONS[id]}</span>
          <span class="w-label"><b>${def.shortName}</b><small>${SUBLABELS[id]}</small></span>
          <kbd>${idx + 1}</kbd>
        </button>
      `);
    });
    if (lastCat) groups.push('</div>');

    const pips = (stat: string) => `<div class="pips" data-stat="${stat}">${'<i></i>'.repeat(5)}</div>`;

    return `
      <div class="weapon-ui is-hidden" id="weapon-ui">
        <div class="weapon-reticle" id="weapon-reticle" aria-hidden="true">
          <i class="r-dot"></i><i class="r-t"></i><i class="r-r"></i><i class="r-b"></i><i class="r-l"></i>
        </div>
        <div class="weapon-hitmarker" id="weapon-hitmarker" aria-hidden="true">
          <i></i><i></i><i></i><i></i>
        </div>
        <aside class="weapon-rail" id="weapon-rail" aria-label="Arsenal">
          <div class="rail-head">
            <div class="rail-title">
              <span class="rail-kicker">ARSENAL</span>
              <strong>ÉQUIPEMENT</strong>
            </div>
            <em class="rail-count">07</em>
            <button type="button" class="rail-toggle" id="rail-toggle" aria-label="Réduire ou étendre l'arsenal" aria-expanded="true">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
            </button>
          </div>
          <div class="rail-scroll" id="rail-scroll">${groups.join('')}</div>
          <div class="rail-foot">
            <div class="rail-stat"><span>IMPACT</span>${pips('impact')}</div>
            <div class="rail-stat"><span>OS</span>${pips('bone')}</div>
            <div class="rail-stat"><span>SAIGNEMENT</span>${pips('bleed')}</div>
          </div>
        </aside>
      </div>
    `;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  ÉTAT / SÉLECTION
  // ────────────────────────────────────────────────────────────────────────

  get currentWeapon(): WeaponId {
    return this.currentId ?? 'hand';
  }

  get currentDefinition(): WeaponDefinition {
    return WEAPONS[this.currentWeapon];
  }

  private onAppState(state: AppState): void {
    const playing = state === 'playing';
    this.enabled = playing;
    this.uiRoot.classList.toggle('is-hidden', !playing);
    if (!playing) {
      this.cancelAllPointers();
      if (this.ragdoll.isGrappling || this.grabPointerId !== null) this.finishGrapple();
      this.flashTimer = 0;
      for (const m of this.models.values()) {
        m.muzzleFlash.visible = false;
        m.flashLight.intensity = 0;
      }
      this.hitmarker.classList.remove('is-show', 'is-kill');
    }
    this.syncViewModelVisibility();
  }

  private syncViewModelVisibility(): void {
    this.viewRoot.visible = this.enabled && !this.scannerActive;
    this.uiRoot.classList.toggle('scanner-on', this.scannerActive);
  }

  selectWeapon(id: WeaponId): void {
    if (this.scannerActive) {
      this.bus.emit('scanner:toggle-requested', {});
    }
    this.selectWeaponInternal(id, false);
  }

  private selectWeaponInternal(id: WeaponId, initial: boolean): void {
    if (!initial && this.currentId === id) return;
    if (this.ragdoll.isGrappling || this.grabPointerId !== null) this.finishGrapple();
    this.currentId = id;
    this.cooldown = 0;
    this.actionT = 1;
    this.recoil = 0;
    this.switchT = 1;
    this.flashTimer = 0;

    for (const [wid, m] of this.models) {
      const active = wid === id;
      m.root.visible = active;
      if (!active) {
        m.muzzleFlash.visible = false;
        m.flashLight.intensity = 0;
      }
    }
    this.uiRoot.dataset.weapon = id;

    this.railScroll.querySelectorAll<HTMLButtonElement>('button[data-weapon]').forEach((btn) => {
      const on = btn.dataset.weapon === id;
      btn.classList.toggle('is-selected', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    this.updateStats(WEAPONS[id]);

    this.bus.emit('weapon:selected', { weapon: WEAPONS[id] });
    this.bus.emit('hint:changed', { text: WEAPONS[id].hint });
  }

  private updateStats(def: WeaponDefinition): void {
    const p = def.pellets;
    const values: Record<string, number> = {
      impact: clamp(Math.round((def.impulse + def.tissueDamage * p * 0.1) / 4.4), 0, 5),
      bone: clamp(Math.round((def.boneDamage * p * (def.isRanged ? 0.8 : 1)) / 24), 0, 5),
      bleed: def.bleedRate <= 0
        ? (def.woundProfile === 'blunt' ? 0 : clamp(Math.round(def.tissueDamage * p / 30), 0, 3))
        : clamp(Math.round(def.bleedRate * p * 42 + (def.woundProfile === 'cut' ? 1 : 0)), 0, 5),
    };
    this.uiRoot.querySelectorAll<HTMLElement>('.pips').forEach((pips) => {
      const value = values[pips.dataset.stat ?? 'impact'] ?? 0;
      Array.from(pips.children).forEach((pip, i) => pip.classList.toggle('on', i < value));
    });
  }

  // ────────────────────────────────────────────────────────────────────────
  //  GESTES TACTILES
  // ────────────────────────────────────────────────────────────────────────

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      this.dom.setPointerCapture(e.pointerId);
    } catch {
      /* certains navigateurs mobiles refusent la capture */
    }
    // Le premier doigt (ou le clic) place le réticule sous le point touché.
    if (this.pointers.size === 0) this.setAimPoint(e.clientX, e.clientY);
    const info: PointerInfo = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      mode: 'camera',
      moved: false,
    };
    this.pointers.set(e.pointerId, info);

    if (this.grabPointerId !== null) {
      info.mode = 'ignored';
      return;
    }

    // Le pointeur courant (mode « camera ») est déjà enregistré : on le retire du décompte.
    const cameraPointers = this.countCameraPointers() - 1;
    if (cameraPointers === 0) {
      // Premier doigt : grappin si outil Main et membre touché, sinon caméra
      if (!this.scannerActive && this.currentWeapon === 'hand') {
        const found = this.findHitAt(e.clientX, e.clientY, 26);
        if (found) {
          info.mode = 'grapple';
          info.moved = true;
          this.beginGrapple(e.pointerId, found.hit);
          return;
        }
      }
      info.mode = 'camera';
    } else if (cameraPointers === 1) {
      // Deuxième doigt : pincement pour zoomer
      for (const p of this.pointers.values()) {
        if (p.mode === 'camera' || p.mode === 'pinch') {
          p.mode = 'pinch';
          p.moved = true;
        }
      }
      this.pinchDist = 0;
      this.updatePinch();
    } else {
      info.mode = 'ignored';
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const info = this.pointers.get(e.pointerId);
    if (!info) {
      if (this.enabled && e.pointerType === 'mouse') this.setAimPoint(e.clientX, e.clientY);
      return;
    }
    if (!this.enabled) return;
    const dx = e.clientX - info.x;
    const dy = e.clientY - info.y;
    info.x = e.clientX;
    info.y = e.clientY;

    if (info.mode === 'grapple') {
      info.moved = true;
      this.updateGrappleDrag(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }
    if (info.mode === 'pinch') {
      this.updatePinch();
      e.preventDefault();
      return;
    }
    if (info.mode === 'camera') {
      if (!info.moved) {
        // Tolérance de 12 px : un léger tremblement du doigt reste un appui.
        if (Math.hypot(e.clientX - info.startX, e.clientY - info.startY) <= 12) {
          e.preventDefault();
          return;
        }
        info.moved = true;
      }
      this.cameraRig.orbitBy(dx, dy);
      if (this.pointers.size > 0) e.preventDefault();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const info = this.pointers.get(e.pointerId);
    if (!info) return;
    this.pointers.delete(e.pointerId);
    try {
      this.dom.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    if (info.mode === 'grapple') {
      this.finishGrapple();
      return;
    }
    if (info.mode === 'pinch') {
      this.pinchDist = 0;
      const remainingPinch = Array.from(this.pointers.values()).filter((p) => p.mode === 'pinch');
      if (remainingPinch.length === 1) {
        remainingPinch[0].mode = 'camera';
        remainingPinch[0].moved = true;
      }
      return;
    }
    if (info.mode === 'camera' && !info.moved) {
      // Un appui sans glissement est un tap, sans limite de durée : un appareil
      // lent peut traiter le relâchement plusieurs centaines de ms après l'appui.
      const remainingCamera = this.countCameraPointers();
      if (remainingCamera === 0) {
        this.handleTap(e.clientX, e.clientY);
      }
    }
  };

  private onPointerCancel = (e: PointerEvent): void => {
    const info = this.pointers.get(e.pointerId);
    if (!info) return;
    this.pointers.delete(e.pointerId);
    if (info.mode === 'grapple') this.finishGrapple();
    if (this.pointers.size === 0) this.pinchDist = 0;
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    this.cameraRig.zoomBy(e.deltaY > 0 ? 1.1 : 0.9);
  };

  private onContextMenu = (e: Event): void => {
    // Pas de menu contextuel sur appui long.
    e.preventDefault();
  };

  /** Place le réticule et le marqueur d'impact sous le doigt ou le curseur. */
  private setAimPoint(clientX: number, clientY: number): void {
    const rect = this.dom.getBoundingClientRect();
    const x = clamp(clientX - rect.left, 0, rect.width);
    const y = clamp(clientY - rect.top, 0, rect.height);
    const xs = `${x.toFixed(1)}px`;
    const ys = `${y.toFixed(1)}px`;
    this.reticle.style.left = xs;
    this.reticle.style.top = ys;
    this.hitmarker.style.left = xs;
    this.hitmarker.style.top = ys;
  }

  private onBlur = (): void => {
    if (!this.enabled) return;
    this.cancelAllPointers();
    if (this.ragdoll.isGrappling || this.grabPointerId !== null) this.finishGrapple();
  };

  private countCameraPointers(): number {
    let n = 0;
    for (const p of this.pointers.values()) {
      if (p.mode === 'camera' || p.mode === 'pinch') n++;
    }
    return n;
  }

  private activePinchPointers(): PointerInfo[] {
    return Array.from(this.pointers.values()).filter((p) => p.mode === 'pinch' || p.mode === 'camera');
  }

  private updatePinch(): void {
    const arr = this.activePinchPointers();
    if (arr.length < 2) return;
    const dist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
    if (this.pinchDist > 0 && dist > 4) {
      const ratio = this.pinchDist / Math.max(dist, 1);
      this.cameraRig.zoomBy(clamp(ratio, 0.75, 1.35));
    }
    this.pinchDist = dist;
  }

  private cancelAllPointers(): void {
    for (const id of Array.from(this.pointers.keys())) {
      try {
        this.dom.releasePointerCapture(id);
      } catch {
        /* ignore */
      }
    }
    this.pointers.clear();
    this.pinchDist = 0;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  GRAPPIN
  // ────────────────────────────────────────────────────────────────────────

  private beginGrapple(pointerId: number, hit: RaycastHit): void {
    this.grabPointerId = pointerId;
    const point = new THREE.Vector3(...hit.point);
    // Profondeur fixe sous le curseur : la cible reste sous le doigt même
    // quand la caméra suit le ragdoll qui tombe.
    this.grabDepth = Math.max(1.2, this.camera.position.distanceTo(point));
    this.grabTarget.copy(point);
    this.ragdoll.startGrapple(hit.partId, hit.localPoint);

    this.actionT = 0;
    this.actionDuration = 0.3;
    this.bus.emit('grapple:started', { partLabel: PART_LABELS[hit.partId] });
    const standing = this.ragdoll.stanceState !== 'down';
    this.bus.emit('hint:changed', {
      text: standing
        ? 'Tirez pour l’entraîner · Secouez fort pour le faire chuter'
        : 'Glissez pour soulever et secouer · Relâchez pour projeter le membre',
    });
  }

  private updateGrappleDrag(clientX: number, clientY: number): void {
    if (this.grabPointerId === null) return;
    const ndc = this.toNdc(clientX, clientY, this.tmpNdc);

    this.grabRay.setFromCamera(ndc, this.camera);
    const ray = this.grabRay.ray;
    this.grabTarget.copy(ray.origin).addScaledVector(ray.direction, this.grabDepth);
    this.ragdoll.updateGrappleTarget(this.grabTarget.x, this.grabTarget.y, this.grabTarget.z);
  }

  private finishGrapple(): void {
    const wasActive = this.grabPointerId !== null || this.ragdoll.isGrappling;
    if (this.ragdoll.isGrappling) this.ragdoll.stopGrapple();
    this.grabPointerId = null;
    if (wasActive) {
      this.actionT = 1;
      this.bus.emit('grapple:ended', {});
      this.bus.emit('hint:changed', { text: this.currentDefinition.hint });
    }
  }

  // ────────────────────────────────────────────────────────────────────────
  //  RAYCAST & TIRS
  // ────────────────────────────────────────────────────────────────────────

  private toNdc(clientX: number, clientY: number, out: THREE.Vector2): THREE.Vector2 {
    const rect = this.dom.getBoundingClientRect();
    out.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    return out;
  }

  private castAt(clientX: number, clientY: number): { hit: RaycastHit; dir: THREE.Vector3 } | null {
    const ndc = this.toNdc(clientX, clientY, this.tmpNdc);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.ragdoll.raycast(this.raycaster);
    if (!hit) return null;
    return { hit, dir: this.raycaster.ray.direction.clone() };
  }

  /** Raycast avec tolérance tactile (rayons secondaires autour du doigt). */
  private findHitAt(clientX: number, clientY: number, assistPx: number): { hit: RaycastHit; dir: THREE.Vector3 } | null {
    const direct = this.castAt(clientX, clientY);
    if (direct || assistPx <= 0) return direct;
    let best: { hit: RaycastHit; dir: THREE.Vector3 } | null = null;
    const radii = [assistPx * 0.55, assistPx];
    const angles = 8;
    for (const r of radii) {
      for (let i = 0; i < angles; i++) {
        const a = (i / angles) * Math.PI * 2;
        const res = this.castAt(clientX + Math.cos(a) * r, clientY + Math.sin(a) * r);
        if (res && (!best || res.hit.distance < best.hit.distance)) best = res;
      }
    }
    return best;
  }

  private rayEnd(origin: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    let t = 14;
    const test = (dist: number) => {
      if (dist > 0.2 && dist < t) t = dist;
    };
    if (dir.x > 1e-5) test((4.18 - origin.x) / dir.x);
    else if (dir.x < -1e-5) test((-4.18 - origin.x) / dir.x);
    if (dir.z > 1e-5) test((4.48 - origin.z) / dir.z);
    else if (dir.z < -1e-5) test((-4.48 - origin.z) / dir.z);
    if (dir.y > 1e-5) test((3.56 - origin.y) / dir.y);
    else if (dir.y < -1e-5) test((0.015 - origin.y) / dir.y);
    return origin.clone().addScaledVector(dir, t);
  }

  private beginAction(def: WeaponDefinition): void {
    this.cooldown = def.cooldown;
    this.actionT = 0;
    this.actionDuration = Math.max(0.1, def.swingTime);
  }

  private handleTap(clientX: number, clientY: number): void {
    if (this.scannerActive || this.cooldown > 0) return;
    const def = this.currentDefinition;
    if (def.id === 'hand') return;
    if (def.isRanged) this.triggerRanged(def, clientX, clientY);
    else this.triggerMelee(def, clientX, clientY);
  }

  private triggerMelee(def: WeaponDefinition, clientX: number, clientY: number): void {
    this.beginAction(def);
    this.bus.emit('audio:swing', { heavy: def.id === 'mace' || def.id === 'axe' });

    const found = this.findHitAt(clientX, clientY, def.autoTargetPx);
    if (!found) {
      this.bus.emit('weapon:missed', { weapon: def });
      this.cameraRig.addShake(def.shake * 0.35);
      return;
    }
    const { hit, dir } = found;
    const outcome = this.ragdoll.applyDamage({
      partId: hit.partId,
      localPoint: hit.localPoint,
      localNormal: hit.localNormal,
      worldDir: [dir.x, dir.y, dir.z],
      worldPoint: hit.point,
      impulse: def.impulse,
      tissueDamage: def.tissueDamage,
      boneDamage: def.boneDamage,
      woundProfile: def.woundProfile,
      weaponName: def.name,
      bleedRate: def.bleedRate,
      woundSize: def.woundSize,
      pellets: 1,
    });
    this.bus.emit('audio:flesh', { kind: def.woundProfile === 'cut' ? 'cut' : 'blunt' });
    this.cameraRig.addShake(def.shake);
    this.showHitmarker(outcome.killed || outcome.wounds.some((w) => w.severity === 3));
    this.bus.emit('weapon:hit', {
      weapon: def,
      wounds: outcome.wounds,
      boneStates: outcome.boneStates,
      killed: outcome.killed,
    });
  }

  private triggerRanged(def: WeaponDefinition, clientX: number, clientY: number): void {
    this.beginAction(def);
    this.recoil = 1;
    this.flashTimer = 0.065;
    this.flashMax = 0.065;
    const model = this.models.get(def.id);
    if (model) {
      model.muzzleFlash.rotation.z = rand(6.28);
    }
    this.bus.emit('audio:shot', { kind: def.sound === 'shotgun' ? 'shotgun' : 'pistol' });
    this.cameraRig.addShake(def.shake);

    const ndc = this.toNdc(clientX, clientY, this.tmpNdc);
    this.raycaster.setFromCamera(ndc, this.camera);
    const origin = this.camera.position.clone();
    const baseDir = this.raycaster.ray.direction.clone().normalize();
    const right = new THREE.Vector3().crossVectors(baseDir, this.camera.up).normalize();
    const up = new THREE.Vector3().crossVectors(right, baseDir).normalize();

    // Point de départ des traînées : bouche du canon
    const muzzlePos = new THREE.Vector3();
    if (model) {
      this.viewRoot.updateMatrixWorld(true);
      model.muzzle.getWorldPosition(muzzlePos);
    } else {
      muzzlePos.copy(origin);
    }

    const perPart = new Map<PartId, { count: number; hit: RaycastHit; dir: THREE.Vector3 }>();
    const tracerTargets: THREE.Vector3[] = [];
    let anyHit = false;

    const pelletCount = Math.max(1, def.pellets);
    for (let i = 0; i < pelletCount; i++) {
      const dir = baseDir.clone();
      if (def.spread > 0) {
        const ang = rand(Math.PI * 2);
        const rad = Math.sqrt(Math.random()) * def.spread * (pelletCount > 1 ? 1 : 0.6);
        dir.addScaledVector(right, Math.cos(ang) * rad).addScaledVector(up, Math.sin(ang) * rad).normalize();
      }
      this.raycaster.set(origin, dir);
      const hit = this.ragdoll.raycast(this.raycaster);
      const end = hit ? new THREE.Vector3(...hit.point) : this.rayEnd(origin, dir);
      if (i === 0 || (pelletCount > 1 && (i === Math.floor(pelletCount / 3) || i === Math.floor((pelletCount * 2) / 3)))) {
        tracerTargets.push(end);
      }
      if (hit) {
        anyHit = true;
        const g = perPart.get(hit.partId);
        if (g) g.count++;
        else perPart.set(hit.partId, { count: 1, hit, dir: dir.clone() });
      }
    }

    for (const target of tracerTargets) {
      this.spawnTracer(muzzlePos, target);
    }

    const allWounds: DamageOutcome['wounds'] = [];
    const allBones: DamageOutcome['boneStates'] = [];
    let killed = false;
    for (const [partId, g] of perPart) {
      const count = g.count;
      const woundSize = clamp(def.woundSize * (count > 1 ? 1 + 0.07 * (count - 1) : 1), 0.5, 2.2);
      const outcome = this.ragdoll.applyDamage({
        partId,
        localPoint: g.hit.localPoint,
        localNormal: g.hit.localNormal,
        worldDir: [g.dir.x, g.dir.y, g.dir.z],
        worldPoint: g.hit.point,
        impulse: def.impulse * count,
        tissueDamage: def.tissueDamage * count,
        boneDamage: def.boneDamage * count,
        woundProfile: def.woundProfile,
        weaponName: def.name,
        bleedRate: def.bleedRate * count,
        woundSize,
        pellets: count,
      });
      allWounds.push(...outcome.wounds);
      allBones.push(...outcome.boneStates);
      killed = killed || outcome.killed;
    }

    if (anyHit) {
      this.bus.emit('audio:flesh', { kind: 'ballistic' });
      this.cameraRig.addShake(def.shake * 0.2);
      this.showHitmarker(killed || allWounds.some((w) => w.severity === 3));
      this.bus.emit('weapon:hit', {
        weapon: def,
        wounds: allWounds,
        boneStates: allBones,
        killed,
      });
    } else {
      this.bus.emit('weapon:missed', { weapon: def });
    }
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const tracer = this.tracers[this.tracerCursor % this.tracers.length];
    this.tracerCursor++;
    const pos = tracer.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    arr[0] = from.x + rand(0.03, -0.03);
    arr[1] = from.y + rand(0.02, -0.02);
    arr[2] = from.z + rand(0.03, -0.03);
    arr[3] = to.x;
    arr[4] = to.y;
    arr[5] = to.z;
    pos.needsUpdate = true;
    tracer.life = tracer.maxLife = 0.095;
    tracer.mat.opacity = 0.9;
    tracer.line.visible = true;
  }

  private showHitmarker(critical: boolean): void {
    this.hitmarker.classList.remove('is-show', 'is-kill');
    // Redémarre l'animation CSS
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('is-show');
    if (critical) this.hitmarker.classList.add('is-kill');
    this.hitmarkerTimer = 0.24;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  BOUCLE DE MISE À JOUR
  // ────────────────────────────────────────────────────────────────────────

  update(dt: number): void {
    if (this.disposed) return;
    this.time += dt;

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) this.hitmarker.classList.remove('is-show', 'is-kill');
    }

    // Traînées de projectiles
    for (const tracer of this.tracers) {
      if (!tracer.line.visible) continue;
      tracer.life -= dt;
      if (tracer.life <= 0) {
        tracer.line.visible = false;
      } else {
        tracer.mat.opacity = clamp(tracer.life / tracer.maxLife, 0, 1) * 0.9;
      }
    }

    // Ligne de grappin
    if (this.ragdoll.isGrappling && this.enabled && !this.scannerActive) {
      const p = this.tmpV1;
      if (this.ragdoll.getGrappleWorldPoint(p)) {
        this.cameraRig.getEmitterWorldPosition(this.tmpV2);
        const attr = this.tetherGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        arr[0] = this.tmpV2.x; arr[1] = this.tmpV2.y; arr[2] = this.tmpV2.z;
        arr[3] = p.x; arr[4] = p.y; arr[5] = p.z;
        attr.needsUpdate = true;
        this.tetherMat.opacity = 0.62 + 0.25 * Math.sin(this.time * 16);
        this.tether.visible = true;
      } else {
        this.tether.visible = false;
      }
    } else {
      this.tether.visible = false;
    }

    this.updateViewModel(dt);
  }

  private updateViewModel(dt: number): void {
    this.syncViewModelVisibility();
    const id = this.currentId;
    if (!id || !this.enabled) return;
    const model = this.models.get(id)!;
    const def = WEAPONS[id];
    const cfg = VIEW_CONFIG[id];

    if (this.actionT < 1) {
      this.actionT = Math.min(1, this.actionT + dt / this.actionDuration);
    }
    this.recoil *= Math.exp(-dt * 13);
    if (this.recoil < 0.001) this.recoil = 0;
    this.switchT = Math.max(0, this.switchT - dt * 4.4);

    let px = cfg.pos[0];
    let py = cfg.pos[1];
    let pz = cfg.pos[2];
    let rx = cfg.rot[0];
    let ry = cfg.rot[1];
    let rz = cfg.rot[2];

    // Respiration / inertie
    px += Math.sin(this.time * 1.35) * 0.004;
    py += Math.sin(this.time * 2.05) * 0.0035;

    const sw = this.actionT < 1 ? Math.sin(Math.PI * clamp(this.actionT, 0, 1)) : 0;

    if (id === 'hand') {
      if (this.grabPointerId !== null) {
        const pulse = Math.sin(this.time * 10) * 0.006;
        px -= 0.085 + pulse;
        py += 0.028;
        pz -= 0.02;
        rz -= 0.2;
        ry -= 0.16;
        rx += 0.12;
      }
      px -= sw * 0.06;
      py += sw * 0.03;
    } else if (id === 'bat') {
      px -= sw * 0.25;
      py += sw * 0.07;
      pz -= sw * 0.08;
      rz += sw * 0.85;
      rx -= sw * 0.5;
      ry += sw * 0.25;
    } else if (id === 'mace') {
      px -= sw * 0.23;
      py -= sw * 0.03;
      pz -= sw * 0.1;
      rz += sw * 0.6;
      rx -= sw * 0.95;
      ry += sw * 0.2;
    } else if (id === 'knife') {
      px -= sw * 0.14;
      py += sw * 0.03;
      pz -= sw * 0.07;
      rx -= sw * 0.75;
      rz -= sw * 0.62;
      ry += sw * 0.22;
    } else if (id === 'axe') {
      px -= sw * 0.16;
      py -= sw * 0.1;
      pz -= sw * 0.1;
      rx -= sw * 1.35;
      rz += sw * 0.3;
      ry += sw * 0.2;
    } else {
      const r = this.recoil;
      const k = id === 'shotgun' ? 1.85 : 1;
      pz += r * 0.062 * k;
      py += r * 0.024 * k;
      rx -= r * 0.11 * k;
      rz += r * 0.022 * k;
      px += r * 0.006;
      if (model.slide) model.slide.position.z = r * 0.038;
      if (model.pump) model.pump.position.z = r * 0.075 * (id === 'shotgun' ? 1 : 0);
    }

    // Animation de changement d'arme
    const st = this.switchT;
    py -= st * st * 0.3;
    rz += st * 0.42;
    rx += st * 0.12;

    // En portrait, le champ horizontal est étroit : on rapproche le modèle du
    // centre pour que l'arme reste visible au bord droit de l'écran.
    const aspect = this.camera.aspect;
    const narrow = clamp(aspect / 1.5, 0.25, 1);
    px *= narrow;
    const modelScale = cfg.scale * (aspect < 0.8 ? 0.92 : 1);

    model.root.position.set(px, py, pz);
    model.root.rotation.set(rx, ry, rz);
    model.root.scale.setScalar(modelScale);

    // Flash de bouche + lumière
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      const k = clamp(this.flashTimer / this.flashMax, 0, 1);
      const base = id === 'shotgun' ? 0.42 : 0.24;
      model.muzzleFlash.visible = true;
      const s = base * (0.9 + 0.3 * (1 - k));
      model.muzzleFlash.scale.set(s, s, 1);
      model.flashLight.intensity = 34 * k;
    } else {
      model.muzzleFlash.visible = false;
      model.flashLight.intensity = 0;
    }
    void def;
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.dom.removeEventListener('pointerdown', this.onPointerDown);
    this.dom.removeEventListener('pointermove', this.onPointerMove);
    this.dom.removeEventListener('pointerup', this.onPointerUp);
    this.dom.removeEventListener('pointercancel', this.onPointerCancel);
    this.dom.removeEventListener('wheel', this.onWheel);
    this.dom.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('blur', this.onBlur);
    this.scene.remove(this.tether);
    for (const t of this.tracers) this.scene.remove(t.line);
  }
}
