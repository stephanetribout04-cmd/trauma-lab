import * as THREE from 'three';
import { EventBus } from './EventBus';
import type { GameEventMap } from './events';
import type { AppState, GameSettings } from './contracts';
import { SettingsStore } from './SettingsStore';
import { AudioEngine } from './AudioEngine';
import { CameraRig } from './CameraRig';
import { RenderPipeline } from './RenderPipeline';
import { LabEnvironment } from './LabEnvironment';
import { RagdollPhysicsEngine } from '../modules/RagdollPhysicsEngine/RagdollPhysicsEngine';
import { GoreAndBloodSystem } from '../modules/GoreAndBloodSystem/GoreAndBloodSystem';
import { TacticalScannerHUD } from '../modules/TacticalScannerHUD/TacticalScannerHUD';
import { MenuAndPatchManager } from '../modules/MenuAndPatchManager/MenuAndPatchManager';
import { WeaponArsenalManager } from '../modules/WeaponArsenalManager/WeaponArsenalManager';
import { WEAPON_ORDER } from '../modules/WeaponArsenalManager/weaponData';
import type { WeaponId } from './contracts';

/**
 * Orchestrateur : assemble les 5 modules et fait circuler les événements.
 * Aucun module ne connaît les autres directement (hors ports publics étroits).
 */
export class Game {
  private readonly bus = new EventBus<GameEventMap>();
  private readonly settings: SettingsStore;
  private readonly audio = new AudioEngine();
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraRig: CameraRig;
  private readonly pipeline: RenderPipeline;
  private readonly env: LabEnvironment;
  private readonly ragdoll: RagdollPhysicsEngine;
  private readonly gore: GoreAndBloodSystem;
  private readonly hud: TacticalScannerHUD;
  private readonly menu: MenuAndPatchManager;
  private readonly weapons: WeaponArsenalManager;

  private readonly appEl: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly followVec = new THREE.Vector3();

  private state: AppState = 'menu';
  private lastTime = 0;
  private raf = 0;
  private resizeRaf = 0;

  constructor() {
    this.appEl = document.getElementById('app') as HTMLElement;
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const menuRoot = document.getElementById('menu-root') as HTMLElement;
    const hudRoot = document.getElementById('hud-root') as HTMLElement;
    if (!this.appEl || !this.canvas || !menuRoot || !hudRoot) {
      throw new Error('Structure DOM incomplète (app / canvas / menu-root / hud-root).');
    }

    this.settings = new SettingsStore(this.bus);
    const initial = this.settings.get();
    this.audio.setVolume(initial.volume);

    // Rendu & scène
    const w = this.appEl.clientWidth || window.innerWidth;
    const h = this.appEl.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.04, 60);
    this.camera.position.set(0.2, 1.8, 3.4);
    this.pipeline = new RenderPipeline(this.canvas, this.scene, this.camera);
    this.cameraRig = new CameraRig(this.camera);
    this.env = new LabEnvironment(this.scene, initial.quality);
    // Ciel HDRI procédural (fond + environnement PBR) puis miroir du sol branché sur le pipeline
    this.env.initSky(this.pipeline.renderer);
    this.pipeline.setReflection(this.env.reflection);

    // Modules 2 → 5
    this.ragdoll = new RagdollPhysicsEngine(this.scene, this.bus);
    this.cameraRig.setFollowProvider(() => this.ragdoll.getBodyCenter(this.followVec));
    this.gore = new GoreAndBloodSystem(this.scene, this.ragdoll, this.bus, initial);

    this.hud = new TacticalScannerHUD(hudRoot, this.ragdoll, this.cameraRig, this.bus);
    this.menu = new MenuAndPatchManager(menuRoot, this.bus, this.settings);

    const weaponHost = document.createElement('div');
    weaponHost.id = 'weapon-ui-root';
    this.appEl.appendChild(weaponHost);
    this.weapons = new WeaponArsenalManager(
      this.scene,
      this.camera,
      this.canvas,
      this.ragdoll,
      this.cameraRig,
      this.bus,
      weaponHost,
    );

    // Réglages initiaux
    this.env.setQuality(initial.quality);
    this.gore.setBloodAmount(initial.bloodAmount);
    this.pipeline.setQuality(initial.quality);
    this.ragdoll.setXrayMode(false);

    this.bindBus();
    this.bindKeyboard();

    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', () => {
      // Évite un grand pas de simulation au retour d'onglet
      this.lastTime = performance.now();
    });

    this.resize();
    this.cameraRig.setMode('menu');
    this.applyState('menu', 'menu', true);

    // Retrait de l'écran de démarrage
    window.setTimeout(() => {
      const boot = document.getElementById('boot-screen');
      boot?.classList.add('is-done');
      window.setTimeout(() => boot?.remove(), 700);
    }, 550);

    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  ÉVÉNEMENTS
  // ────────────────────────────────────────────────────────────────────────

  private bindBus(): void {
    this.bus.on('audio:ui', ({ kind }) => {
      this.audio.unlock();
      this.audio.ui(kind);
    });
    this.bus.on('audio:swing', ({ heavy }) => {
      this.audio.unlock();
      this.audio.swing(heavy);
    });
    this.bus.on('audio:shot', ({ kind }) => {
      this.audio.unlock();
      this.audio.shot(kind);
    });
    this.bus.on('audio:flesh', ({ kind }) => {
      this.audio.unlock();
      this.audio.flesh(kind);
    });
    this.bus.on('audio:bone', ({ severity }) => this.audio.boneCrack(severity));
    this.bus.on('audio:death', () => this.audio.death());
    this.bus.on('audio:release', () => this.audio.release());
    this.bus.on('bone:fractured', ({ bone }) => {
      this.audio.unlock();
      this.audio.boneCrack(bone.state === 'open' ? 'open' : bone.state === 'fracture' ? 'fracture' : 'hairline');
    });

    this.bus.on('settings:changed', (s) => this.applySettings(s));

    this.bus.on('app:play-requested', () => {
      this.audio.unlock();
      this.requestState('playing');
    });
    this.bus.on('app:resume-requested', () => {
      if (this.state === 'paused') this.requestState('playing');
    });
    this.bus.on('app:menu-requested', () => this.requestState('menu'));
    this.bus.on('app:pause-requested', () => {
      if (this.state === 'playing') this.requestState('paused');
      else if (this.state === 'paused') this.requestState('playing');
    });
    this.bus.on('subject:reset-requested', () => this.resetSubject());
    this.bus.on('scanner:toggle-requested', () => {
      if (this.state === 'playing') {
        this.audio.unlock();
        this.hud.toggle();
      }
    });
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.repeat) return;

      if (this.state === 'playing') {
        if (e.key === 'Escape') {
          e.preventDefault();
          this.bus.emit('app:pause-requested', {});
          return;
        }
        const n = Number(e.key);
        if (n >= 1 && n <= WEAPON_ORDER.length) {
          this.audio.unlock();
          this.weapons.selectWeapon(WEAPON_ORDER[n - 1] as WeaponId);
          return;
        }
        const k = e.key.toLowerCase();
        if (k === 'x') {
          e.preventDefault();
          this.audio.unlock();
          this.hud.toggle();
        } else if (k === 'r') {
          e.preventDefault();
          this.resetSubject();
        }
      }
    });
  }

  private requestState(next: AppState): void {
    if (next === this.state) return;
    const previous = this.state;
    if (next === 'playing' && previous === 'menu') {
      this.cameraRig.setMode('gameplay');
      this.cameraRig.resetGameplayView();
    }
    this.applyState(next, previous, false);
  }

  private applyState(next: AppState, previous: AppState, initial: boolean): void {
    this.state = next;
    if (next === 'menu') {
      if (!initial) {
        if (this.hud.isActive) this.hud.setActive(false);
        this.ragdoll.resetSubject();
        this.cameraRig.clearFocus();
        this.cameraRig.setMode('menu');
      }
    }
    this.bus.emit('app:state', { state: next, previous });
  }

  private resetSubject(): void {
    if (this.state === 'menu') return;
    this.ragdoll.resetSubject();
    this.hud.onSubjectReset();
  }

  private applySettings(s: GameSettings): void {
    this.audio.setVolume(s.volume);
    this.gore.setBloodAmount(s.bloodAmount);
    this.pipeline.setQuality(s.quality);
    this.env.setQuality(s.quality);
    this.resize();
  }

  // ────────────────────────────────────────────────────────────────────────
  //  BOUCLE DE JEU
  // ────────────────────────────────────────────────────────────────────────

  private onResize = (): void => {
    if (this.resizeRaf) return;
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = 0;
      this.resize();
    });
  };

  private resize(): void {
    const w = this.appEl.clientWidth || window.innerWidth;
    const h = this.appEl.clientHeight || window.innerHeight;
    if (w < 2 || h < 2) return;
    this.pipeline.resize(w, h);
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.max(0.001, Math.min(0.05, Number.isFinite(rawDt) ? rawDt : 0.016));
    this.tick(dt);
  };

  private tick(dt: number): void {
    if (this.state === 'paused') {
      this.pipeline.render(0);
      return;
    }
    if (this.state === 'menu') {
      this.cameraRig.update(dt);
      this.env.update(dt);
      this.ragdoll.update(dt, false);
      this.gore.update(dt, false);
      this.pipeline.render(dt);
      return;
    }

    // En jeu
    this.ragdoll.update(dt, true);
    this.gore.update(dt, true);
    this.cameraRig.setFollowPaused(this.ragdoll.isGrappling);
    this.cameraRig.update(dt);
    this.weapons.update(dt);
    this.hud.update(dt);
    this.env.update(dt);
    this.pipeline.render(dt);
  }

  // Accès de diagnostic (tests automatisés / console)
  getDebugState(): Record<string, unknown> {
    return {
      state: this.state,
      weapon: this.weapons.currentWeapon,
      scanner: this.hud.isActive,
      restrained: this.ragdoll.isRestrained,
      stance: this.ragdoll.stanceState,
      stagger: this.ragdoll.staggerLevel,
      xray: this.ragdoll.isXray,
      vitals: this.ragdoll.getVitals(),
      bones: this.ragdoll.getBones().filter((b) => b.state !== 'intact').length,
      injuries: this.ragdoll.getInjuryList().length,
      render: this.pipeline.getDebugState(),
    };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.resizeRaf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    this.ragdoll.dispose();
    this.gore.dispose();
    this.hud.dispose();
    this.menu.dispose();
    this.weapons.dispose();
  }
}
