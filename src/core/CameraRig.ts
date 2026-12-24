import * as THREE from 'three';

export type CameraMode = 'menu' | 'gameplay';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Caméra orbitale tactile : glisser = orbite, pincer = zoom.
 * En menu : travelling cinématique. En jeu : suit doucement le ragdoll.
 */
export class CameraRig {
  private mode: CameraMode = 'menu';
  private theta = 0.36;
  private desiredTheta = 0.36;
  private phi = 1.32;
  private desiredPhi = 1.32;
  private radius = 3.55;
  private desiredRadius = 3.55;
  private target = new THREE.Vector3(-0.7, 1.02, 0);
  private desiredTarget = new THREE.Vector3(-0.7, 1.02, 0);
  private menuTime = 0;
  private elapsed = 0;
  private shake = 0;
  private followProvider: (() => THREE.Vector3) | null = null;
  private followEnabled = true;
  private followPaused = false;
  private focusLocked = false;
  private fov = 42;

  // Vecteurs temporaires réutilisés
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  constructor(readonly camera: THREE.PerspectiveCamera) {
    this.applyImmediate();
  }

  get isPortrait(): boolean {
    return this.camera.aspect < 0.8;
  }

  setFollowProvider(provider: () => THREE.Vector3): void {
    this.followProvider = provider;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'menu') {
      this.menuTime = 0;
      this.focusLocked = false;
      this.desiredTheta = 0.36;
      this.desiredPhi = 1.33;
      this.followEnabled = false;
    } else {
      this.setGameplayDefaults();
    }
  }

  private setGameplayDefaults(): void {
    this.focusLocked = false;
    this.followEnabled = true;
    this.desiredTheta = this.isPortrait ? 0.38 : 0.44;
    this.desiredPhi = 1.32;
    this.desiredRadius = this.isPortrait ? 3.85 : 3.5;
    this.desiredTarget.set(0, 0.98, 0);
  }

  /** Réinitialise le cadrage de jeu (sans changer le mode). */
  resetGameplayView(): void {
    this.setGameplayDefaults();
    this.radius = this.desiredRadius;
    this.theta = this.desiredTheta;
    this.phi = this.desiredPhi;
    this.target.copy(this.desiredTarget);
    this.applyImmediate();
  }

  orbitBy(dxPx: number, dyPx: number): void {
    if (this.mode !== 'gameplay') return;
    this.desiredTheta -= dxPx * 0.0062;
    this.desiredPhi = clamp(this.desiredPhi - dyPx * 0.0052, 0.28, 1.72);
  }

  zoomBy(factor: number): void {
    if (this.mode !== 'gameplay') return;
    const min = this.focusLocked ? 0.62 : 1.35;
    this.desiredRadius = clamp(this.desiredRadius * factor, min, 5.4);
  }

  /** Verrouille la caméra sur une zone (mode scanner). */
  focusOn(point: THREE.Vector3, radius: number, theta?: number, phi?: number): void {
    if (this.mode !== 'gameplay') return;
    this.focusLocked = true;
    this.followEnabled = false;
    this.desiredTarget.copy(point);
    this.desiredRadius = clamp(radius, 0.62, 5.4);
    if (theta !== undefined) this.desiredTheta = theta;
    if (phi !== undefined) this.desiredPhi = clamp(phi, 0.28, 1.7);
  }

  /** Quitte le verrouillage scanner : la caméra reprend le suivi du sujet. */
  clearFocus(): void {
    this.focusLocked = false;
    this.followEnabled = true;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, Math.max(this.shake, amount));
  }

  /** Fige le suivi automatique (ex. pendant un grappin pour garder la cible sous le doigt). */
  setFollowPaused(paused: boolean): void {
    this.followPaused = paused;
  }

  update(dt: number): void {
    this.elapsed += dt;
    const portrait = this.isPortrait;

    if (this.mode === 'menu') {
      this.menuTime += dt;
      const t = this.menuTime;
      this.desiredTheta = portrait ? 0.34 + Math.sin(t * 0.13) * 0.15 : 0.34 + Math.sin(t * 0.13) * 0.24;
      this.desiredPhi = 1.33 + Math.sin(t * 0.09) * 0.025;
      if (portrait) {
        // Portrait : le sujet occupe la moitié haute, le menu la moitié basse.
        this.desiredRadius = 5.2;
        this.desiredTarget.set(0, 0.1, 0);
      } else {
        this.desiredRadius = 3.55;
        this.desiredTarget.set(-0.7, 1.0, 0);
      }
    } else if (this.followEnabled && !this.followPaused && this.followProvider) {
      const center = this.followProvider();
      const k = 1 - Math.exp(-dt * 2.4);
      this.desiredTarget.lerp(center, k);
    }

    const smooth = 1 - Math.exp(-dt * (this.mode === 'menu' ? 2.0 : 11));
    this.theta += (this.desiredTheta - this.theta) * smooth;
    this.phi += (this.desiredPhi - this.phi) * smooth;
    this.radius += (this.desiredRadius - this.radius) * smooth;
    this.target.lerp(this.desiredTarget, smooth);

    const targetFov = this.mode === 'menu' ? (portrait ? 52 : 42) : portrait ? 52 : 46;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 4));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    this.applyImmediate();
  }

  private applyImmediate(): void {
    const sinPhi = Math.sin(this.phi);
    this.tmpPos.set(
      this.target.x + this.radius * sinPhi * Math.sin(this.theta),
      this.target.y + this.radius * Math.cos(this.phi),
      this.target.z + this.radius * sinPhi * Math.cos(this.theta),
    );
    // Rester à l'intérieur de la salle, au-dessus du sol
    this.tmpPos.x = clamp(this.tmpPos.x, -3.75, 3.75);
    this.tmpPos.z = clamp(this.tmpPos.z, -4.05, 4.05);
    this.tmpPos.y = clamp(this.tmpPos.y, 0.28, 3.35);

    let sx = 0;
    let sy = 0;
    if (this.shake > 0.001) {
      sx = (Math.sin(this.elapsed * 71) + Math.sin(this.elapsed * 113)) * 0.5 * this.shake * 0.05;
      sy = (Math.cos(this.elapsed * 83) + Math.sin(this.elapsed * 97)) * 0.5 * this.shake * 0.05;
      this.shake *= Math.exp(-1.9 / 60);
    }

    this.camera.position.copy(this.tmpPos);
    this.tmpLook.copy(this.target);
    this.camera.lookAt(this.tmpLook.x + sx, this.tmpLook.y + sy, this.tmpLook.z);
    this.camera.updateMatrixWorld();
  }

  /** Point de départ monde pour le faisceau du grappin (bas-droite de la caméra). */
  getEmitterWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    out.set(0.26, -0.22, -0.55).applyMatrix4(this.camera.matrixWorld);
    return out;
  }
}
