import type { EventBus } from '../../core/EventBus';
import type { GameEventMap } from '../../core/events';
import type { AppState, GameSettings, QualityLevel } from '../../core/contracts';
import type { SettingsStore } from '../../core/SettingsStore';
import { CURRENT_VERSION, LATEST_PATCH, PATCH_NOTES } from './patchNotes';

type ModalKind = 'changelog' | 'settings';
type ModalSource = 'menu' | 'pause';
type VersionStatus = 'idle' | 'checking' | 'current' | 'outdated' | 'error';

interface RemoteVersion {
  version: string;
  codename: string | null;
}

/** Compare deux numéros « majeure.mineure.patch » : résultat > 0 si a est plus récente que b. */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const ICON_PLAY = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.6v14.8a.8.8 0 0 0 1.2.7l12-7.4a.8.8 0 0 0 0-1.4l-12-7.4A.8.8 0 0 0 7 4.6z"/></svg>`;
const ICON_PATCH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V6A1.5 1.5 0 0 1 5 4.5z"/><path d="M7.5 9h9M7.5 12.5h9M7.5 16h5.5"/><path d="M8 2.5v4M16 2.5v4"/></svg>`;
const ICON_SETTINGS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>`;
const ICON_HEAL = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.7 4.6v4.6H15"/><path d="M12 8.4v7.2M8.4 12h7.2"/></svg>`;
const ICON_HOME = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11.2L12 4l8 7.2"/><path d="M6.2 9.6V19a1 1 0 0 0 1 1h9.6a1 1 0 0 0 1-1V9.6"/><path d="M10 20v-5.2h4V20"/></svg>`;

/**
 * Module 1 — MenuAndPatchManager
 * Écran titre, pause, paramètres (qualité, sang, volume) et système de
 * mises à jour / changelog piloté par patchNotes.ts.
 */
export class MenuAndPatchManager {
  private readonly titleLayer: HTMLElement;
  private readonly pauseLayer: HTMLElement;
  private readonly modalChangelog: HTMLElement;
  private readonly modalSettings: HTMLElement;
  private readonly versionBadge: HTMLButtonElement;
  private readonly versionCheck: HTMLButtonElement;
  private readonly vcLabel: HTMLElement;
  private readonly vcValue: HTMLElement;
  private readonly changelogState: HTMLElement;
  private readonly recheckBtn: HTMLButtonElement;
  private readonly updateBtn: HTMLButtonElement;
  private readonly qualityButtons: HTMLButtonElement[];
  private readonly bloodRange: HTMLInputElement;
  private readonly volumeRange: HTMLInputElement;
  private readonly bloodOut: HTMLOutputElement;
  private readonly volumeOut: HTMLOutputElement;

  private state: AppState = 'menu';
  private activeModal: ModalKind | null = null;
  private modalSource: ModalSource = 'menu';
  private lastFocused: HTMLElement | null = null;
  private versionStatus: VersionStatus = 'idle';
  private remoteVersion: RemoteVersion | null = null;
  private checkSeq = 0;
  private readonly timers: number[] = [];
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly bus: EventBus<GameEventMap>,
    private readonly settings: SettingsStore,
  ) {
    container.innerHTML = this.template();
    const q = <T extends HTMLElement>(sel: string): T => {
      const el = container.querySelector(sel) as T | null;
      if (!el) throw new Error(`MenuAndPatchManager: élément manquant ${sel}`);
      return el;
    };
    this.titleLayer = q('#mn-title');
    this.pauseLayer = q('#mn-pause');
    this.modalChangelog = q('#mn-modal-changelog');
    this.modalSettings = q('#mn-modal-settings');
    this.versionBadge = q<HTMLButtonElement>('#mn-badge');
    this.versionCheck = q<HTMLButtonElement>('#mn-version-check');
    this.vcLabel = q('#mn-vc-label');
    this.vcValue = q('#mn-vc-value');
    this.changelogState = q('#mn-changelog-state');
    this.recheckBtn = q<HTMLButtonElement>('#mn-recheck');
    this.updateBtn = q<HTMLButtonElement>('#mn-update');
    this.bloodRange = q<HTMLInputElement>('#mn-blood-range');
    this.volumeRange = q<HTMLInputElement>('#mn-volume-range');
    this.bloodOut = q<HTMLOutputElement>('#mn-blood-out');
    this.volumeOut = q<HTMLOutputElement>('#mn-volume-out');
    this.qualityButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.quality-option'));

    // Navigation principale
    q('#mn-play').addEventListener('click', () => {
      this.bus.emit('audio:ui', { kind: 'confirm' });
      this.bus.emit('app:play-requested', {});
    });
    q('#mn-open-changelog').addEventListener('click', () => this.openModal('changelog', 'menu'));
    q('#mn-open-settings').addEventListener('click', () => this.openModal('settings', 'menu'));
    this.versionBadge.addEventListener('click', () => this.openModal('changelog', 'menu'));

    // Pause
    q('#mn-resume').addEventListener('click', () => {
      this.bus.emit('audio:ui', { kind: 'confirm' });
      this.bus.emit('app:resume-requested', {});
    });
    q('#mn-pause-changelog').addEventListener('click', () => this.openModal('changelog', 'pause'));
    q('#mn-pause-settings').addEventListener('click', () => this.openModal('settings', 'pause'));
    q('#mn-pause-reset').addEventListener('click', () => {
      this.bus.emit('audio:ui', { kind: 'confirm' });
      this.bus.emit('subject:reset-requested', {});
      this.bus.emit('app:resume-requested', {});
    });
    q('#mn-pause-menu').addEventListener('click', () => {
      this.bus.emit('audio:ui', { kind: 'close' });
      this.bus.emit('app:menu-requested', {});
    });

    // Fermeture des modales
    container.querySelectorAll<HTMLElement>('[data-close]').forEach((el) => {
      el.addEventListener('click', () => this.closeModal());
    });
    [this.modalChangelog, this.modalSettings].forEach((modal) => {
      modal.addEventListener('pointerdown', (e) => {
        if (e.target === modal) this.closeModal();
      });
    });

    // Paramètres
    this.qualityButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const quality = btn.dataset.quality as QualityLevel;
        this.bus.emit('audio:ui', { kind: 'toggle' });
        this.settings.update({ quality });
      });
    });
    this.bloodRange.addEventListener('input', () => {
      const value = Number(this.bloodRange.value) / 100;
      this.settings.update({ bloodAmount: value });
    });
    this.volumeRange.addEventListener('input', () => {
      this.settings.update({ volume: Number(this.volumeRange.value) });
    });
    this.bloodRange.addEventListener('change', () => this.bus.emit('audio:ui', { kind: 'toggle' }));
    this.volumeRange.addEventListener('change', () => this.bus.emit('audio:ui', { kind: 'toggle' }));

    // Vérification de version dans le changelog
    this.recheckBtn.addEventListener('click', () => this.recheckFromModal());
    this.updateBtn.addEventListener('click', () => this.applyUpdate());
    this.versionCheck.addEventListener('click', () => this.onVersionCheckClick());
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    // Clavier
    window.addEventListener('keydown', this.onKeyDown);

    // Événements
    this.offs.push(
      this.bus.on('app:state', ({ state }) => this.onAppState(state)),
    );
    this.offs.push(
      this.bus.on('settings:changed', () => this.syncSettingsUI()),
    );

    this.syncSettingsUI();
    this.renderVersionUI();
    // Vérification de version au lancement : lit version.json sur le serveur
    this.timers.push(window.setTimeout(() => void this.checkVersion(), 650));
  }

  // ────────────────────────────────────────────────────────────────────────
  //  TEMPLATE
  // ────────────────────────────────────────────────────────────────────────

  private template(): string {
    const version = `v${CURRENT_VERSION}`;
    const patches = PATCH_NOTES.map((p) => {
      const current = Boolean(p.current);
      return `
        <article class="patch-card${current ? ' is-current' : ''}">
          <div class="patch-rail"><span class="patch-node"></span></div>
          <div class="patch-content">
            <header class="patch-head">
              <div class="patch-title">
                <span class="patch-version">v${p.version}</span>
                ${current ? '<em class="patch-current">ACTUELLE</em>' : ''}
                <h3>${p.codename}</h3>
              </div>
              <time>${p.date}</time>
            </header>
            <ul class="patch-changes">
              ${p.changes.map((c) => `<li><i></i><span>${c}</span></li>`).join('')}
            </ul>
          </div>
        </article>
      `;
    }).join('');

    return `
      <!-- ══════════ ÉCRAN TITRE ══════════ -->
      <section class="title-screen" id="mn-title" aria-label="Menu principal">
        <div class="title-shade" aria-hidden="true"></div>
        <div class="title-grain" aria-hidden="true"></div>

        <header class="title-top">
          <div class="brand-lockup">
            <span class="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64"><path d="M32 3.5l24.7 14.25v28.5L32 60.5 7.3 46.25v-28.5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M32 12l17.3 10v20L32 52 14.7 42V22z" fill="none" stroke="currentColor" stroke-width="1" opacity=".45"/><path d="M13 34h11l4-10 6 20 5-14 3 4h9" fill="none" stroke="#ff6430" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>
            </span>
            <div class="brand-text">
              <strong>TRAUMA<span>//</span>LAB</strong>
              <small>UNITÉ MÉDICALE EXPÉRIMENTALE · BAY 03</small>
            </div>
          </div>
          <button type="button" class="version-badge" id="mn-badge" title="Ouvrir le journal des mises à jour" aria-label="Nouvelle version ${version}, ouvrir les mises à jour">
            <span class="badge-dot" aria-hidden="true"></span>
            <span class="badge-ver">${version}</span>
            <span class="badge-new">NOUVEAU</span>
          </button>
        </header>

        <main class="title-content">
          <div class="hero-eyebrow"><span></span>SIMULATION BALISTIQUE &amp; TRAUMATOLOGIE</div>
          <h1 class="hero-title">TRAUMA<span>//</span>LAB</h1>
          <p class="hero-tagline">RAGDOLL MEDICAL SANDBOX</p>
          <p class="hero-desc">Un sujet. Un arsenal. Aucune règle. Frappez, brisez, saignez — puis ouvrez le scanner X‑Ray pour lire chaque os, chaque artère, chaque seconde qui compte.</p>

          <div class="hero-chips" aria-label="Contenu de la simulation">
            <span><i></i>19 MEMBRES RAGDOLL</span>
            <span><i></i>22 OS SIMULÉS</span>
            <span><i></i>7 ARMES</span>
            <span><i></i>SCANNER X-RAY</span>
          </div>

          <div class="title-actions">
            <button type="button" class="btn btn-primary btn-play" id="mn-play">
              <span class="btn-play-icon">${ICON_PLAY}</span>
              <span class="btn-play-text"><b>JOUER</b><small>ACCÉDER À LA SALLE D'ESSAI 03</small></span>
              <span class="btn-arrow" aria-hidden="true">→</span>
              <span class="btn-shine" aria-hidden="true"></span>
            </button>

            <div class="title-actions-row">
              <button type="button" class="btn btn-ghost btn-menu" id="mn-open-changelog">
                <span class="btn-ico">${ICON_PATCH}</span>
                <span class="btn-txt"><b>MISES À JOUR</b><small>CHANGELOG</small></span>
                <em class="btn-badge">${version}</em>
              </button>
              <button type="button" class="btn btn-ghost btn-menu" id="mn-open-settings">
                <span class="btn-ico">${ICON_SETTINGS}</span>
                <span class="btn-txt"><b>PARAMÈTRES</b><small>QUALITÉ · SANG · AUDIO</small></span>
              </button>
            </div>
          </div>
        </main>

        <footer class="title-foot">
          <button type="button" class="version-check" id="mn-version-check" aria-live="polite">
            <span class="vc-icon" aria-hidden="true"></span>
            <span class="vc-body">
              <span class="vc-line"><span id="mn-vc-label">VÉRIFICATION DES MISES À JOUR…</span><b id="mn-vc-value">${version}</b></span>
              <span class="vc-bar"><i></i></span>
            </span>
          </button>
          <div class="title-meta"><span>CONTRÔLES TACTILES</span><i></i><span>60 IPS</span><i></i><span>CONTENU INTENSE</span></div>
        </footer>
      </section>

      <!-- ══════════ PAUSE ══════════ -->
      <section class="pause-screen is-hidden" id="mn-pause" aria-label="Menu pause">
        <div class="pause-backdrop" aria-hidden="true"></div>
        <div class="pause-card">
          <span class="pause-kicker">SIMULATION SUSPENDUE // BAY 03</span>
          <h2>PAUSE</h2>
          <p class="pause-sub">Sujet 07 — protocole d'essai en attente</p>
          <div class="pause-actions">
            <button type="button" class="btn btn-primary btn-pause-main" id="mn-resume">
              <span class="btn-play-icon">${ICON_PLAY}</span>
              <span class="btn-play-text"><b>REPRENDRE</b><small>RETOURNER DANS LA SALLE D'ESSAI</small></span>
              <span class="btn-arrow" aria-hidden="true">→</span>
            </button>
            <button type="button" class="btn btn-ghost btn-line" id="mn-pause-changelog">
              <span class="btn-ico">${ICON_PATCH}</span>
              <span class="btn-txt"><b>MISES À JOUR / CHANGELOG</b><small>DERNIÈRE VERSION ${version} — ${LATEST_PATCH.codename}</small></span>
              <em class="btn-badge">NOUVEAU</em>
            </button>
            <button type="button" class="btn btn-ghost btn-line" id="mn-pause-settings">
              <span class="btn-ico">${ICON_SETTINGS}</span>
              <span class="btn-txt"><b>PARAMÈTRES</b><small>QUALITÉ GRAPHIQUE · SANG · VOLUME</small></span>
            </button>
            <button type="button" class="btn btn-ghost btn-line" id="mn-pause-reset">
              <span class="btn-ico">${ICON_HEAL}</span>
              <span class="btn-txt"><b>SOIGNER / RESET</b><small>RÉPARER LES OS · NETTOYER LE SOL</small></span>
            </button>
            <button type="button" class="btn btn-ghost btn-line btn-line-danger" id="mn-pause-menu">
              <span class="btn-ico">${ICON_HOME}</span>
              <span class="btn-txt"><b>QUITTER AU MENU PRINCIPAL</b><small>ABANDONNER LA SESSION EN COURS</small></span>
            </button>
          </div>
          <p class="pause-foot">Touchez <b>PAUSE / MAJ</b> en jeu pour rouvrir cet écran et consulter les mises à jour.</p>
        </div>
      </section>

      <!-- ══════════ MODALE CHANGELOG ══════════ -->
      <div class="modal-backdrop is-hidden" id="mn-modal-changelog" role="dialog" aria-modal="true" aria-labelledby="mn-changelog-title" aria-hidden="true">
        <div class="modal-panel changelog-panel">
          <header class="modal-head">
            <div>
              <span class="modal-kicker">JOURNAL DES MISES À JOUR // TRAUMA LAB</span>
              <h2 id="mn-changelog-title">CHANGELOG <span>HISTORIQUE DES PATCHS</span></h2>
            </div>
            <button type="button" class="modal-close" data-close aria-label="Fermer le changelog">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/></svg>
            </button>
          </header>

          <div class="modal-body changelog-body">
            <div class="current-version-card">
              <div class="cvc-version">
                <span>VERSION INSTALLÉE</span>
                <strong>${version}</strong>
              </div>
              <div class="cvc-state" id="mn-changelog-state"><i></i><span>À JOUR</span></div>
              <p class="cvc-summary">Dernière mise à jour : <b>${LATEST_PATCH.codename}</b> — ${LATEST_PATCH.date}</p>
            </div>

            <div class="patch-list" id="mn-patch-list">
              ${patches}
            </div>
          </div>

          <footer class="modal-foot changelog-foot">
            <span class="foot-note">Notes stockées dans <code>patchNotes.ts</code> — ajoutez vos propres mises à jour dans ce fichier.</span>
            <div class="changelog-foot-actions">
              <button type="button" class="btn btn-ghost btn-small" id="mn-recheck">
                <span class="recheck-ico" aria-hidden="true"></span><span class="recheck-txt">VÉRIFIER À NOUVEAU</span>
              </button>
              <button type="button" class="btn btn-primary btn-small is-hidden" id="mn-update">METTRE À JOUR</button>
            </div>
          </footer>
        </div>
      </div>

      <!-- ══════════ MODALE PARAMÈTRES ══════════ -->
      <div class="modal-backdrop is-hidden" id="mn-modal-settings" role="dialog" aria-modal="true" aria-labelledby="mn-settings-title" aria-hidden="true">
        <div class="modal-panel settings-panel">
          <header class="modal-head">
            <div>
              <span class="modal-kicker">CONFIGURATION DU SYSTÈME</span>
              <h2 id="mn-settings-title">PARAMÈTRES <span>BAY 03</span></h2>
            </div>
            <button type="button" class="modal-close" data-close aria-label="Fermer les paramètres">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/></svg>
            </button>
          </header>

          <div class="modal-body settings-body">
            <section class="setting-block">
              <div class="setting-head">
                <div>
                  <h3>QUALITÉ GRAPHIQUE</h3>
                  <p>Occlusion ambiante, reflets du sol, ombres douces, brouillard lumineux et étalonnage cinéma.</p>
                </div>
              </div>
              <div class="quality-toggle" role="group" aria-label="Qualité graphique">
                <button type="button" class="quality-option" data-quality="mobile" aria-pressed="false">
                  <span class="q-ico" aria-hidden="true">▣</span>
                  <span class="q-txt"><b>MOBILE</b><small>Résolution réduite · AO léger · reflets 512 · ombres 1K</small></span>
                  <em>OPTIMISÉ</em>
                </button>
                <button type="button" class="quality-option" data-quality="high" aria-pressed="false">
                  <span class="q-ico" aria-hidden="true">✦</span>
                  <span class="q-txt"><b>ÉLEVÉE</b><small>Ombres douces 2K · AO · reflets planaires · grain cinéma</small></span>
                  <em>MAX</em>
                </button>
              </div>
            </section>

            <section class="setting-block">
              <div class="setting-head">
                <div>
                  <h3>QUANTITÉ DE SANG</h3>
                  <p>Projections, gouttes, traînées et vitesse de formation des flaques.</p>
                </div>
                <output id="mn-blood-out" for="mn-blood-range">100 %</output>
              </div>
              <input type="range" id="mn-blood-range" min="50" max="200" step="25" value="100" aria-label="Quantité de sang" />
              <div class="range-ticks"><span>50 % · DISCRET</span><span>100 % · STANDARD</span><span>200 % · EXCESSIF</span></div>
            </section>

            <section class="setting-block">
              <div class="setting-head">
                <div>
                  <h3>VOLUME SONORE</h3>
                  <p>Ambiance de laboratoire, craquements d'os, impacts et coups de feu.</p>
                </div>
                <output id="mn-volume-out" for="mn-volume-range">70 %</output>
              </div>
              <input type="range" id="mn-volume-range" min="0" max="100" step="5" value="70" aria-label="Volume sonore" />
              <div class="range-ticks"><span>COUPÉ</span><span>70 %</span><span>MAXIMUM</span></div>
            </section>

            <div class="settings-note"><i></i><span>Les réglages sont appliqués instantanément et sauvegardés sur cet appareil.</span></div>
          </div>

          <footer class="modal-foot">
            <span class="foot-note">TRAUMA//LAB · ${version} · SUJET 07</span>
            <button type="button" class="btn btn-primary btn-small" data-close>APPLIQUER &amp; FERMER</button>
          </footer>
        </div>
      </div>
    `;
  }

  // ────────────────────────────────────────────────────────────────────────
  //  ÉTAT & MODALES
  // ────────────────────────────────────────────────────────────────────────

  private onAppState(state: AppState): void {
    const previous = this.state;
    this.state = state;
    document.body.dataset.appState = state;
    this.titleLayer.classList.toggle('is-hidden', state !== 'menu');
    this.pauseLayer.classList.toggle('is-hidden', state !== 'paused');
    if (state === 'menu' && previous !== 'menu' && this.versionStatus !== 'checking') {
      // Retour à l'écran titre : on revérifie la version en ligne
      void this.checkVersion();
    }
    if (state !== 'paused' && this.activeModal && this.modalSource === 'pause') {
      // La pause a été quittée (reset/reprendre) : on ferme la modale ouverte
      this.closeModal(true);
    }
  }

  private openModal(kind: ModalKind, source: ModalSource): void {
    this.bus.emit('audio:ui', { kind: 'click' });
    this.activeModal = kind;
    this.modalSource = source;
    this.lastFocused = document.activeElement as HTMLElement | null;
    this.modalChangelog.classList.add('is-hidden');
    this.modalSettings.classList.add('is-hidden');
    this.modalChangelog.setAttribute('aria-hidden', 'true');
    this.modalSettings.setAttribute('aria-hidden', 'true');
    const modal = kind === 'changelog' ? this.modalChangelog : this.modalSettings;
    modal.classList.remove('is-hidden');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    if (kind === 'changelog') {
      this.renderVersionUI();
      if (this.versionStatus !== 'checking') void this.checkVersion();
    }
    const focusTarget = modal.querySelector<HTMLElement>('.modal-close');
    window.setTimeout(() => focusTarget?.focus({ preventScroll: true }), 40);
  }

  private closeModal(silent = false): void {
    if (!this.activeModal) return;
    this.activeModal = null;
    this.modalChangelog.classList.add('is-hidden');
    this.modalSettings.classList.add('is-hidden');
    this.modalChangelog.setAttribute('aria-hidden', 'true');
    this.modalSettings.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    if (!silent) this.bus.emit('audio:ui', { kind: 'close' });
    this.lastFocused?.focus?.({ preventScroll: true });
    this.lastFocused = null;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    if (this.activeModal) {
      e.preventDefault();
      e.stopPropagation();
      this.closeModal();
    } else if (this.state === 'paused') {
      e.preventDefault();
      this.bus.emit('app:resume-requested', {});
    }
  };

  // ────────────────────────────────────────────────────────────────────────
  //  VÉRIFICATION DE VERSION / CHANGELOG
  // ────────────────────────────────────────────────────────────────────────

  /** Interroge version.json sur le serveur et compare avec la version chargée. */
  private async checkVersion(): Promise<void> {
    const seq = ++this.checkSeq;
    this.versionStatus = 'checking';
    this.renderVersionUI();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 7000);
    try {
      const url = new URL('version.json', document.baseURI);
      url.searchParams.set('t', String(Date.now()));
      const res = await fetch(url.toString(), {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      const raw = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
      const remote = typeof raw.version === 'string' ? raw.version.trim().replace(/^v/i, '') : '';
      if (!/^\d+(\.\d+)*$/.test(remote)) throw new Error('version.json invalide');
      if (seq !== this.checkSeq) return;
      this.remoteVersion = {
        version: remote,
        codename: typeof raw.codename === 'string' ? raw.codename : null,
      };
      this.versionStatus = compareVersions(remote, CURRENT_VERSION) > 0 ? 'outdated' : 'current';
    } catch {
      if (seq !== this.checkSeq) return;
      this.remoteVersion = null;
      this.versionStatus = 'error';
    } finally {
      window.clearTimeout(timeout);
    }
    if (seq === this.checkSeq) this.renderVersionUI();
  }

  /** Applique l'état de vérification au pied de l'écran titre et à la modale changelog. */
  private renderVersionUI(): void {
    const s = this.versionStatus;
    const checking = s === 'idle' || s === 'checking';
    const outdated = s === 'outdated';
    const remote = this.remoteVersion;

    // Pied de l'écran titre
    this.versionCheck.classList.toggle('is-checking', checking);
    this.versionCheck.classList.toggle('is-ok', s === 'current');
    this.versionCheck.classList.toggle('is-outdated', outdated);
    this.versionCheck.classList.toggle('is-error', s === 'error');
    this.versionCheck.classList.toggle('is-actionable', outdated || s === 'error');
    this.versionCheck.setAttribute('aria-busy', String(checking));
    if (outdated) {
      this.vcLabel.textContent = `NOUVELLE VERSION v${remote?.version} DISPONIBLE`;
      this.vcValue.textContent = 'METTRE À JOUR';
      this.versionCheck.title = 'Touchez pour charger la nouvelle version';
      this.versionCheck.setAttribute('aria-label', `Nouvelle version v${remote?.version} disponible, toucher pour mettre à jour`);
    } else if (s === 'error') {
      this.vcLabel.textContent = 'MISE À JOUR NON VÉRIFIABLE — HORS LIGNE ?';
      this.vcValue.textContent = 'RÉESSAYER';
      this.versionCheck.title = 'Touchez pour relancer la vérification';
      this.versionCheck.setAttribute('aria-label', 'Vérification impossible, toucher pour réessayer');
    } else if (s === 'current') {
      this.vcLabel.textContent = `SYSTÈME À JOUR — v${CURRENT_VERSION} (${LATEST_PATCH.codename})`;
      this.vcValue.textContent = `v${CURRENT_VERSION}`;
      this.versionCheck.title = `Version en ligne vérifiée : v${remote?.version ?? CURRENT_VERSION}`;
      this.versionCheck.setAttribute('aria-label', `Système à jour, version ${CURRENT_VERSION}`);
    } else {
      this.vcLabel.textContent = 'VÉRIFICATION DES MISES À JOUR…';
      this.vcValue.textContent = 'CONNEXION…';
      this.versionCheck.title = '';
      this.versionCheck.setAttribute('aria-label', 'Vérification des mises à jour en cours');
    }

    // Modale changelog
    this.changelogState.classList.toggle('is-checking', checking);
    this.changelogState.classList.toggle('is-outdated', outdated);
    this.changelogState.classList.toggle('is-error', s === 'error');
    const stateTxt = checking
      ? 'VÉRIFICATION EN COURS…'
      : outdated
        ? `NOUVELLE VERSION DISPONIBLE — v${remote?.version}`
        : s === 'error'
          ? 'VÉRIFICATION IMPOSSIBLE — HORS LIGNE ?'
          : 'À JOUR';
    this.changelogState.innerHTML = `<i></i><span>${stateTxt}</span>`;

    this.recheckBtn.disabled = checking;
    this.recheckBtn.classList.toggle('is-checking', checking);
    const recheckTxt = this.recheckBtn.querySelector('.recheck-txt');
    if (recheckTxt) recheckTxt.textContent = checking ? 'VÉRIFICATION…' : 'VÉRIFIER À NOUVEAU';

    this.updateBtn.classList.toggle('is-hidden', !outdated);
    this.updateBtn.textContent = outdated ? `METTRE À JOUR — v${remote?.version}` : 'METTRE À JOUR';

    const summary = this.modalChangelog.querySelector<HTMLElement>('.cvc-summary');
    if (summary) {
      summary.textContent = '';
      const strong = document.createElement('b');
      if (outdated && remote) {
        strong.textContent = `v${remote.version}${remote.codename ? ` — ${remote.codename}` : ''}`;
        summary.append('Version en ligne : ', strong, ' — touchez « Mettre à jour » pour la charger.');
      } else {
        strong.textContent = LATEST_PATCH.codename;
        summary.append('Dernière mise à jour : ', strong, ` — ${LATEST_PATCH.date}`);
      }
    }
  }

  private onVersionCheckClick(): void {
    if (this.versionStatus === 'outdated') {
      this.applyUpdate();
    } else if (this.versionStatus === 'error') {
      this.bus.emit('audio:ui', { kind: 'toggle' });
      void this.checkVersion();
    }
  }

  private recheckFromModal(): void {
    if (this.recheckBtn.disabled) return;
    this.bus.emit('audio:ui', { kind: 'toggle' });
    void this.checkVersion();
  }

  /** Recharge la page avec une URL différente pour éviter le cache de l'ancienne version. */
  private applyUpdate(): void {
    const remote = this.remoteVersion;
    if (!remote) return;
    this.bus.emit('audio:ui', { kind: 'confirm' });
    const url = new URL(window.location.href);
    url.searchParams.set('v', remote.version);
    window.location.replace(url.toString());
  }

  private onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible' || this.state !== 'menu') return;
    if (this.versionStatus === 'checking') return;
    void this.checkVersion();
  };

  // ────────────────────────────────────────────────────────────────────────
  //  PARAMÈTRES
  // ────────────────────────────────────────────────────────────────────────

  private syncSettingsUI(): void {
    const s: GameSettings = this.settings.get();
    this.qualityButtons.forEach((btn) => {
      const on = btn.dataset.quality === s.quality;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const bloodPct = Math.round(s.bloodAmount * 100);
    this.bloodRange.value = String(bloodPct);
    this.bloodOut.textContent = `${bloodPct} %`;
    this.setRangeFill(this.bloodRange, (bloodPct - 50) / 150);
    const vol = Math.round(s.volume);
    this.volumeRange.value = String(vol);
    this.volumeOut.textContent = `${vol} %`;
    this.setRangeFill(this.volumeRange, vol / 100);
  }

  private setRangeFill(input: HTMLInputElement, ratio: number): void {
    const pct = Math.max(0, Math.min(100, ratio * 100));
    input.style.setProperty('--fill', `${pct}%`);
  }

  dispose(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.length = 0;
    for (const off of this.offs) off();
    this.offs.length = 0;
    window.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }
}
