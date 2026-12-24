import * as THREE from 'three';
import type { EventBus } from '../../core/EventBus';
import type { GameEventMap } from '../../core/events';
import type {
  FocusRegion,
  InjuryEntry,
  SchematicState,
  Vitals,
} from '../../core/contracts';
import type { CameraRig } from '../../core/CameraRig';
import { drawEcg, drawSchematic } from './schematicRenderer';
import { CURRENT_VERSION } from '../MenuAndPatchManager/patchNotes';

/** Port public du moteur ragdoll utilisé par le scanner (pas de dépendance interne). */
export interface ScannerRagdollPort {
  getVitals(): Vitals;
  getInjuryList(): InjuryEntry[];
  getSchematicState(): SchematicState;
  getRegionCenter(region: FocusRegion, out?: THREE.Vector3): THREE.Vector3;
  getBodyCenter(out?: THREE.Vector3): THREE.Vector3;
  getDeathCause(): string;
  setXrayMode(active: boolean): void;
}

const FOCUS_BUTTONS: { region: FocusRegion; label: string }[] = [
  { region: 'all', label: 'CORPS' },
  { region: 'head', label: 'TÊTE' },
  { region: 'torso', label: 'TORSE' },
  { region: 'pelvis', label: 'BASSIN' },
  { region: 'thighs', label: 'CUISSES' },
  { region: 'knees', label: 'GENOUX' },
  { region: 'shins', label: 'TIBIAS' },
  { region: 'feet', label: 'PIEDS' },
];

const FOCUS_CAMERA: Record<FocusRegion, { radius: number; theta: number; phi: number }> = {
  all: { radius: 3.1, theta: 0.42, phi: 1.28 },
  head: { radius: 1.12, theta: 0.3, phi: 1.36 },
  torso: { radius: 1.5, theta: 0.36, phi: 1.3 },
  pelvis: { radius: 1.28, theta: 0.36, phi: 1.3 },
  thighs: { radius: 1.85, theta: 0.36, phi: 1.27 },
  knees: { radius: 1.22, theta: 0.3, phi: 1.32 },
  shins: { radius: 1.48, theta: 0.3, phi: 1.3 },
  feet: { radius: 1.22, theta: 0.4, phi: 1.24 },
};

const SCANNER_HINT = 'Glissez pour orbiter · Pincez pour zoomer · Choisissez une zone à examiner';

const ICON_SCANNER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M12 7.2v9.6M9.4 9.2h5.2M9.6 12h4.8M9.4 14.8h5.2" stroke-width="1.7"/></svg>`;
const ICON_RESET = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.7 4.6v4.6H15"/><path d="M12 8.4v7.2M8.4 12h7.2"/></svg>`;
const ICON_PAUSE = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="3.6" height="14" rx="0.8"/><rect x="13.9" y="5" width="3.6" height="14" rx="0.8"/></svg>`;

/**
 * Module 4 — TacticalScannerHUD
 * Boutons rapides, HUD de télémétrie militaire, schéma anatomique temps réel,
 * ECG, volume sanguin, liste des blessures et pilotage du mode X-Ray.
 */
export class TacticalScannerHUD {
  private readonly root: HTMLElement;
  private readonly telemetry: HTMLElement;
  private readonly chip: HTMLElement;
  private readonly scanOverlay: HTMLElement;
  private readonly focusBar: HTMLElement;
  private readonly hintText: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly bannerKicker: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerSub: HTMLElement;
  private readonly btnScanner: HTMLButtonElement;
  private readonly schematic: HTMLCanvasElement;
  private readonly ecg: HTMLCanvasElement;
  private readonly bpmEl: HTMLElement;
  private readonly bloodEl: HTMLElement;
  private readonly bloodPctEl: HTMLElement;
  private readonly bloodBarEl: HTMLElement;
  private readonly bleedEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly causeEl: HTMLElement;
  private readonly chipStatusEl: HTMLElement;
  private readonly chipBpmEl: HTMLElement;
  private readonly chipBloodEl: HTMLElement;
  private readonly chipDot: HTMLElement;
  private readonly woundListEl: HTMLElement;
  private readonly woundCountEl: HTMLElement;

  private readonly offs: (() => void)[] = [];
  private active = false;
  private visible = false;
  private currentRegion: FocusRegion = 'all';
  private lastHint = 'Glissez pour orbiter · Touchez le sujet pour frapper · Pincez pour zoomer';
  private injurySig = '';
  private uiAcc = 0;
  private animTime = 0;
  private now = 0;
  private bannerPriority = 0;
  private bannerUntil = 0;

  // Cache UI pour éviter les écritures DOM inutiles
  private lastBpm = -1;
  private lastBlood = -1;
  private lastPct = -1;
  private lastStatus = '';
  private lastBleed = '';
  private lastAlive = true;

  constructor(
    container: HTMLElement,
    private readonly ragdoll: ScannerRagdollPort,
    private readonly cameraRig: CameraRig,
    private readonly bus: EventBus<GameEventMap>,
  ) {
    container.innerHTML = this.template();
    const q = <T extends HTMLElement>(sel: string): T => {
      const el = container.querySelector(sel) as T | null;
      if (!el) throw new Error(`TacticalScannerHUD: élément manquant ${sel}`);
      return el;
    };
    this.root = q('#hud');
    this.telemetry = q('#hud-telemetry');
    this.chip = q('#hud-chip');
    this.scanOverlay = q('#hud-scan-overlay');
    this.focusBar = q('#hud-focus-bar');
    this.hintText = q('#hud-hint-text');
    this.banner = q('#hud-banner');
    this.bannerKicker = q('#hud-banner-kicker');
    this.bannerTitle = q('#hud-banner-title');
    this.bannerSub = q('#hud-banner-sub');
    this.btnScanner = q<HTMLButtonElement>('#hud-btn-scanner');
    this.schematic = q<HTMLCanvasElement>('#hud-schematic');
    this.ecg = q<HTMLCanvasElement>('#hud-ecg');
    this.bpmEl = q('#hud-bpm');
    this.bloodEl = q('#hud-blood');
    this.bloodPctEl = q('#hud-blood-pct');
    this.bloodBarEl = q('#hud-blood-bar');
    this.bleedEl = q('#hud-bleed');
    this.statusEl = q('#hud-status');
    this.causeEl = q('#hud-cause');
    this.chipStatusEl = q('#hud-chip-status');
    this.chipBpmEl = q('#hud-chip-bpm');
    this.chipBloodEl = q('#hud-chip-blood');
    this.chipDot = q('#hud-chip-dot');
    this.woundListEl = q('#hud-wound-list');
    this.woundCountEl = q('#hud-wound-count');

    // Boutons d'action rapides
    container.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const action = btn.dataset.action;
        this.bus.emit('audio:ui', { kind: action === 'pause' ? 'click' : 'toggle' });
        if (action === 'scanner') this.bus.emit('scanner:toggle-requested', {});
        else if (action === 'reset') this.bus.emit('subject:reset-requested', {});
        else if (action === 'pause') this.bus.emit('app:pause-requested', {});
      });
    });

    // Boutons de focus scanner
    this.focusBar.querySelectorAll<HTMLButtonElement>('button[data-region]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.bus.emit('audio:ui', { kind: 'click' });
        this.focusRegion(btn.dataset.region as FocusRegion);
      });
    });

    // Événements inter-modules
    this.offs.push(
      this.bus.on('app:state', ({ state }) => {
        this.setVisible(state === 'playing');
        if (state === 'menu' && this.active) this.setActive(false);
      }),
    );
    this.offs.push(
      this.bus.on('subject:reset', () => this.onSubjectResetEvent()),
    );
    this.offs.push(
      this.bus.on('subject:released', () => {
        this.showBanner('SUJET LIBÉRÉ', 'RESTRAINTS DÉVERROUILLÉS — RÉACTION ACTIVE', 'warn', 1, 2.1, 'RESTRAINTS');
      }),
    );
    this.offs.push(
      this.bus.on('bone:fractured', ({ bone }) => {
        if (bone.state === 'open') {
          this.showBanner('FRACTURE OUVERTE', bone.label.toUpperCase(), 'danger', 1.4, 1.9, 'ALERTE OSSEUSE');
        } else if (bone.state === 'fracture') {
          this.showBanner('FRACTURE DÉTECTÉE', bone.label.toUpperCase(), 'danger', 1.2, 1.5, 'ALERTE OSSEUSE');
        } else if (bone.state === 'hairline') {
          this.showBanner('FÊLURE OSSEUSE', bone.label.toUpperCase(), 'warn', 0.9, 1.3, 'ALERTE OSSEUSE');
        }
        this.refreshInjuries(true);
      }),
    );
    this.offs.push(
      this.bus.on('artery:severed', ({ artery }) => {
        this.showBanner('HÉMORRAGIE ARTÉRIELLE', artery.label.toUpperCase(), 'danger', 1.8, 2.2, 'ALERTE VITALE');
        this.refreshInjuries(true);
      }),
    );
    this.offs.push(
      this.bus.on('subject:died', ({ cause }) => {
        this.showBanner('ARRÊT CARDIAQUE', cause.toUpperCase(), 'danger', 3, 5, 'ALERTE VITALE');
        this.refreshInjuries(true);
      }),
    );
    this.offs.push(
      this.bus.on('weapon:selected', ({ weapon }) => {
        this.lastHint = weapon.hint;
        this.updateHint();
      }),
    );
    this.offs.push(
      this.bus.on('hint:changed', ({ text }) => {
        this.lastHint = text;
        this.updateHint();
      }),
    );

    this.refreshInjuries(true);
    this.updateFocusButtons();
    this.syncVitals(true);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  TEMPLATE
  // ────────────────────────────────────────────────────────────────────────

  private template(): string {
    const focusBtns = FOCUS_BUTTONS.map(
      (b) => `<button type="button" class="focus-btn${b.region === 'all' ? ' is-current' : ''}" data-region="${b.region}">${b.label}</button>`,
    ).join('');

    return `
      <div class="hud is-hidden" id="hud">
        <div class="hud-vignette" aria-hidden="true"></div>

        <header class="hud-top">
          <div class="hud-identity">
            <div class="hud-logo" aria-hidden="true">T<span>//</span>L</div>
            <div class="hud-chip" id="hud-chip">
              <div class="chip-line">
                <span class="status-dot" id="hud-chip-dot"></span>
                <strong>SUJET 07</strong>
                <span class="chip-sep">//</span>
                <span id="hud-chip-status">STABLE</span>
              </div>
              <div class="chip-vitals">
                FC <b id="hud-chip-bpm">72</b> BPM <i></i> SANG <b id="hud-chip-blood">5.0</b> L
              </div>
            </div>
          </div>

          <div class="hud-actions">
            <button type="button" class="hud-btn" id="hud-btn-scanner" data-action="scanner" aria-pressed="false" title="Activer le scanner X-Ray">
              ${ICON_SCANNER}<span>SCANNER</span><em>X-RAY</em>
            </button>
            <button type="button" class="hud-btn" data-action="reset" title="Soigner et réinitialiser le sujet">
              ${ICON_RESET}<span>SOIGNER / RESET</span>
            </button>
            <button type="button" class="hud-btn hud-btn-pause" data-action="pause" title="Pause et mises à jour">
              ${ICON_PAUSE}<span>PAUSE / MAJ</span><i class="hud-notif" aria-hidden="true"></i>
            </button>
          </div>
        </header>

        <div class="scan-overlay" id="hud-scan-overlay" aria-hidden="true">
          <div class="scan-grid"></div>
          <div class="scan-band"></div>
          <div class="scan-vignette"></div>
          <span class="scan-corner tl"></span><span class="scan-corner tr"></span>
          <span class="scan-corner bl"></span><span class="scan-corner br"></span>
          <div class="scan-topline">
            <span><i></i>MODE SCANNER X-RAY // ACTIF</span>
            <span class="scan-meta">BALAYAGE 0,4 mm · 30 Hz · 22 OS · 10 ARTÈRES</span>
          </div>
          <div class="scan-side left">SÉLECTION : <b id="hud-scan-region">CORPS ENTIER</b></div>
          <div class="scan-side right">GRAVITÉ 1 G · SUJET 07</div>
        </div>

        <aside class="telemetry" id="hud-telemetry" aria-label="Télémétrie militaire">
          <div class="telemetry-head">
            <div>
              <span class="t-kicker">TÉLÉMÉTRIE MILITAIRE // SUJET 07</span>
              <h2>DIAGNOSTIC ANATOMIQUE</h2>
            </div>
            <span class="t-live"><i></i>LIVE</span>
          </div>

          <div class="telemetry-main">
            <div class="schematic-wrap">
              <canvas id="hud-schematic" width="320" height="528" aria-label="Schéma anatomique complet en temps réel"></canvas>
              <div class="schematic-legend">
                <span><i class="lg healthy"></i>SAIN</span>
                <span><i class="lg warn"></i>FÊLÉ</span>
                <span><i class="lg crit"></i>FRACTURE</span>
              </div>
            </div>

            <div class="stats">
              <div class="stat">
                <span class="stat-label">FRÉQUENCE CARDIAQUE</span>
                <div class="bpm-row"><b id="hud-bpm">72</b><span>BPM</span></div>
                <canvas id="hud-ecg" width="360" height="92" aria-label="Tracé ECG"></canvas>
              </div>
              <div class="stat">
                <span class="stat-label">VOLUME SANGUIN</span>
                <div class="blood-row">
                  <b id="hud-blood">5.0</b><span>/ 5.0 L</span><em id="hud-blood-pct">100 %</em>
                </div>
                <div class="blood-bar"><i id="hud-blood-bar"></i></div>
                <div class="bleed-row" id="hud-bleed">AUCUN SAIGNEMENT ACTIF</div>
              </div>
              <div class="stat-status">
                <span class="status-pill" id="hud-status" data-status="stable">STABLE</span>
                <small id="hud-cause">CONSTANTES STABLES</small>
              </div>
            </div>
          </div>

          <div class="wounds">
            <div class="wounds-head">
              <span>BLESSURES ACTIVES</span>
              <span class="wound-count" id="hud-wound-count">00</span>
            </div>
            <ul id="hud-wound-list" class="wound-list"></ul>
          </div>

          <div class="telemetry-foot">
            <span>X-RAY · SQUELETTE COMPLET · BAS DU CORPS</span>
            <span>v${CURRENT_VERSION}</span>
          </div>
        </aside>

        <div class="focus-bar" id="hud-focus-bar" role="group" aria-label="Zones d'examen scanner">
          <span class="focus-label">EXAMINER</span>
          <div class="focus-scroll">${focusBtns}</div>
        </div>

        <div class="hud-hint" id="hud-hint">
          <span class="hint-dot"></span>
          <span id="hud-hint-text">${this.lastHint}</span>
        </div>

        <div class="hud-banner" id="hud-banner" role="status" aria-live="polite">
          <span class="banner-kicker" id="hud-banner-kicker"></span>
          <strong id="hud-banner-title"></strong>
          <span class="banner-sub" id="hud-banner-sub"></span>
        </div>
      </div>
    `;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  CONTRÔLE
  // ────────────────────────────────────────────────────────────────────────

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.root.classList.toggle('is-hidden', !visible);
    if (!visible) this.banner.classList.remove('is-visible');
  }

  toggle(): void {
    this.setActive(!this.active);
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.ragdoll.setXrayMode(active);
    this.root.classList.toggle('scanner-on', active);
    document.body.classList.toggle('scanner-active', active);
    this.btnScanner.classList.toggle('is-active', active);
    this.btnScanner.setAttribute('aria-pressed', String(active));

    if (active) {
      this.currentRegion = 'all';
      this.updateHint();
      this.focusRegion('all');
    } else {
      this.currentRegion = 'all';
      this.updateFocusButtons();
      this.cameraRig.clearFocus();
      this.cameraRig.resetGameplayView();
      this.updateHint();
    }
    this.bus.emit('scanner:active', { active });
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Appelé par l'orchestrateur après un reset réussi du sujet. */
  onSubjectReset(): void {
    if (this.active) {
      this.focusRegion('all');
    } else {
      this.cameraRig.resetGameplayView();
    }
    this.syncVitals(true);
    this.refreshInjuries(true);
  }

  private onSubjectResetEvent(): void {
    this.currentRegion = 'all';
    this.updateFocusButtons();
    this.refreshInjuries(true);
    this.syncVitals(true);
    this.bannerPriority = 0;
    this.showBanner('SUJET RESTAURÉ', 'OS RÉPARÉS · HÉMORRAGIES STOPPÉES · SOL NETTOYÉ', 'ok', 2, 2.1, 'PROTOCOLE MÉDICAL');
  }

  private focusRegion(region: FocusRegion): void {
    if (!this.active) return;
    const target = region === 'all'
      ? this.ragdoll.getBodyCenter(new THREE.Vector3())
      : this.ragdoll.getRegionCenter(region, new THREE.Vector3());
    const cfg = FOCUS_CAMERA[region];
    const portrait = this.cameraRig.isPortrait;
    // En portrait, la télémétrie occupe le bas de l'écran : on dégage le sujet
    // vers la moitié haute et on recule la caméra pour la vue d'ensemble.
    const radius = region === 'all' ? cfg.radius * (portrait ? 1.48 : 1) : cfg.radius * (portrait ? 1.08 : 1);
    // En portrait, on vise un peu sous la zone : le sujet remonte dans l'espace
    // libre entre la grille des zones (haut) et la télémétrie (bas).
    if (portrait) target.y -= region === 'all' ? 0.34 : cfg.radius * 0.08;
    this.cameraRig.focusOn(target, radius, cfg.theta, cfg.phi);
    this.currentRegion = region;
    this.updateFocusButtons();
    const label = FOCUS_BUTTONS.find((b) => b.region === region)?.label ?? 'CORPS';
    const scanRegion = this.root.querySelector('#hud-scan-region');
    if (scanRegion) scanRegion.textContent = region === 'all' ? 'CORPS ENTIER' : label;
    this.bus.emit('camera:focus', { region });
  }

  private updateFocusButtons(): void {
    this.focusBar.querySelectorAll<HTMLButtonElement>('button[data-region]').forEach((btn) => {
      btn.classList.toggle('is-current', btn.dataset.region === this.currentRegion);
    });
  }

  private updateHint(): void {
    this.hintText.textContent = this.active ? SCANNER_HINT : this.lastHint;
  }

  private showBanner(title: string, sub: string, tone: 'warn' | 'danger' | 'ok', priority: number, duration: number, kicker = ''): void {
    if (!this.visible) return;
    if (this.now < this.bannerUntil && priority < this.bannerPriority) return;
    this.bannerPriority = priority;
    this.bannerUntil = this.now + duration;
    this.bannerKicker.textContent = kicker;
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.banner.dataset.tone = tone;
    this.banner.classList.add('is-visible');
  }

  // ────────────────────────────────────────────────────────────────────────
  //  MISE À JOUR TEMPS RÉEL
  // ────────────────────────────────────────────────────────────────────────

  update(dt: number): void {
    if (!this.visible) return;
    this.now += dt;
    this.animTime += dt;

    if (this.banner.classList.contains('is-visible') && this.now > this.bannerUntil) {
      this.banner.classList.remove('is-visible');
      this.bannerPriority = 0;
    }

    const vitals = this.ragdoll.getVitals();
    this.syncVitals(false, vitals);

    if (!this.active) return;
    this.uiAcc += dt;
    if (this.uiAcc < 1 / 30) return;
    this.uiAcc = 0;

    drawSchematic(this.schematic, this.ragdoll.getSchematicState(), this.animTime);
    drawEcg(this.ecg, vitals, this.animTime);
    this.refreshInjuries(false);
  }

  private syncVitals(force: boolean, prefetched?: Vitals): void {
    const v = prefetched ?? this.ragdoll.getVitals();
    const bpm = Math.round(v.bpm);
    const bloodTenth = Math.round(v.bloodLiters * 10);
    const pct = Math.round(v.bloodPercent);
    const bleedKey = v.totalBleedRate > 0.001 ? `PERTE ${v.totalBleedRate.toFixed(2)} L/S` : 'AUCUN SAIGNEMENT ACTIF';

    if (force || bpm !== this.lastBpm) {
      this.lastBpm = bpm;
      this.bpmEl.textContent = String(bpm).padStart(2, '0');
      this.chipBpmEl.textContent = String(bpm);
    }
    if (force || bloodTenth !== this.lastBlood) {
      this.lastBlood = bloodTenth;
      const txt = (bloodTenth / 10).toFixed(1);
      this.bloodEl.textContent = txt;
      this.chipBloodEl.textContent = txt;
    }
    if (force || pct !== this.lastPct) {
      this.lastPct = pct;
      this.bloodPctEl.textContent = `${pct} %`;
      this.bloodBarEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }
    if (force || bleedKey !== this.lastBleed) {
      this.lastBleed = bleedKey;
      this.bleedEl.textContent = bleedKey;
      this.bleedEl.classList.toggle('is-active', v.totalBleedRate > 0.001);
    }
    if (force || v.statusKey !== this.lastStatus || v.alive !== this.lastAlive) {
      this.lastStatus = v.statusKey;
      this.lastAlive = v.alive;
      this.statusEl.textContent = v.statusLabel;
      this.statusEl.dataset.status = v.statusKey;
      this.chipStatusEl.textContent = v.statusLabel;
      this.chipDot.dataset.status = v.statusKey;
      this.root.dataset.status = v.statusKey;
      if (v.statusKey === 'dead') {
        this.causeEl.textContent = `ARRÊT CARDIAQUE — ${(this.ragdoll.getDeathCause() || 'EXSANGUINATION').toUpperCase()}`;
      } else if (v.statusKey === 'critical') {
        this.causeEl.textContent = 'CHOC HÉMORRAGIQUE — PRISE EN CHARGE URGENTE';
      } else if (v.statusKey === 'unstable') {
        this.causeEl.textContent = 'TRAUMATISME ACTIF — SURVEILLANCE RENFORCÉE';
      } else {
        this.causeEl.textContent = 'CONSTANTES STABLES';
      }
    }
  }

  private refreshInjuries(force: boolean): void {
    const list = this.ragdoll.getInjuryList();
    const sig = list.map((e) => `${e.id}:${e.status}:${e.bleeding ? 1 : 0}:${e.severity}`).join('|');
    if (!force && sig === this.injurySig) return;
    this.injurySig = sig;
    this.woundCountEl.textContent = String(list.length).padStart(2, '0');

    if (list.length === 0) {
      this.woundListEl.innerHTML = `<li class="wound-empty"><span class="w-check">✓</span><div><strong>AUCUNE LÉSION DÉTECTÉE</strong><small>SUJET SAIN — SQUELETTE INTACT</small></div></li>`;
      return;
    }
    const max = 14;
    const items = list.slice(0, max).map((e) => {
      const cls = `wound sev-${e.severity}${e.bleeding ? ' is-bleeding' : ''}`;
      const tag = e.bleeding ? '<em>SAIGNEMENT</em>' : e.severity === 3 ? '<em>CRITIQUE</em>' : '';
      return `<li class="${cls}"><span class="w-dot"></span><div class="w-text"><strong>${this.escape(e.title)}</strong><span> : ${this.escape(e.status)}</span></div>${tag}</li>`;
    });
    if (list.length > max) items.push(`<li class="wound-more">+ ${list.length - max} AUTRES LÉSIONS</li>`);
    this.woundListEl.innerHTML = items.join('');
  }

  private escape(text: string): string {
    return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
  }
}
