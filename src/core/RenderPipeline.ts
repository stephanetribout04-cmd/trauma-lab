import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { QualityLevel } from './contracts';
import type { PlanarReflection } from './PlanarReflection';
import { AmbientOcclusionCompositePass, AmbientOcclusionPass, ColorGradeShader } from './postfx';

/**
 * Renderer + chaîne de post-traitement :
 * RenderPass → Occlusion ambiante (SSAO) → Bloom → Tone mapping (OutputPass) → Étalonnage cinéma.
 * S'y ajoutent la réflexion planaire (rendue avant le compositeur) et les ombres douces (VSM).
 */
export class RenderPipeline {
  readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly ao: AmbientOcclusionPass;
  private readonly aoComposite: AmbientOcclusionCompositePass;
  private readonly grade: ShaderPass;
  private reflection: PlanarReflection | null = null;
  private quality: QualityLevel = 'high';
  private width = 1;
  private height = 1;
  private elapsed = 0;
  private readonly drawSize = new THREE.Vector2();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;

    // Ombres douces : Variance Shadow Map (rayon de flou réglable + lissage multi-échantillons)
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.VSMShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    // Cibles HDR du compositeur, avec texture de profondeur pour l'occlusion ambiante
    const w0 = Math.max(2, window.innerWidth);
    const h0 = Math.max(2, window.innerHeight);
    const rt = new THREE.WebGLRenderTarget(w0, h0, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    rt.texture.name = 'Trauma.rt1';
    const depth = new THREE.DepthTexture(w0, h0);
    depth.name = 'Trauma.depth';
    depth.type = THREE.UnsignedIntType;
    depth.minFilter = THREE.NearestFilter;
    depth.magFilter = THREE.NearestFilter;
    rt.depthTexture = depth;

    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.renderTarget1.texture.name = 'Trauma.rt1';
    this.composer.renderTarget2.texture.name = 'Trauma.rt2';

    this.ao = new AmbientOcclusionPass(this.camera);
    this.aoComposite = new AmbientOcclusionCompositePass(this.ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w0, h0), 0.5, 0.55, 0.82);
    this.grade = new ShaderPass(ColorGradeShader);

    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(this.ao);
    this.composer.addPass(this.aoComposite);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.grade);

    this.setQuality('high');
  }

  /** Branche la réflexion planaire du décor (appelée après la création de l'environnement). */
  setReflection(reflection: PlanarReflection | null): void {
    this.reflection = reflection;
    this.resizeReflection();
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    const high = quality === 'high';
    const dpr = Math.min(window.devicePixelRatio || 1, high ? 1.75 : 1.2);
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);

    this.bloom.strength = high ? 0.42 : 0.22;
    this.bloom.radius = high ? 0.5 : 0.35;
    this.bloom.threshold = high ? 0.86 : 0.92;
    this.bloom.enabled = true;

    // Occlusion ambiante : plus d'échantillons et demi-résolution en qualité élevée
    this.ao.enabled = true;
    this.ao.setQuality(high ? 14 : 7, high ? 0.5 : 0.4, high ? 0.42 : 0.34, high ? 1.3 : 1.15);
    this.aoComposite.enabled = true;
    this.aoComposite.setStrength(high ? 0.95 : 0.82);

    // Étalonnage cinéma + grain procédural
    const gu = this.grade.uniforms;
    gu.uContrast.value = high ? 1.08 : 1.05;
    gu.uSaturation.value = high ? 1.12 : 1.08;
    gu.uTemp.value = high ? 0.22 : 0.16;
    gu.uVignette.value = high ? 0.62 : 0.5;
    gu.uGrain.value = high ? 0.046 : 0.024;
    gu.uAberration.value = high ? 0.0018 : 0.0009;
    gu.uGamma.value = high ? 0.98 : 1.0;
    this.grade.enabled = true;

    this.resize(this.width, this.height);
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  resize(width: number, height: number): void {
    if (width < 2 || height < 2) return;
    this.width = width;
    this.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    this.resizeReflection();
  }

  private resizeReflection(): void {
    if (!this.reflection) return;
    const base = this.quality === 'high' ? 1024 : 512;
    const aspect = this.width / Math.max(1, this.height);
    this.reflection.setSize(Math.min(2048, base * Math.min(aspect, 2.2)), base);
  }

  render(dt = 0.016): void {
    this.elapsed += dt;
    const t = this.elapsed;

    // Les ombres sont calculées une fois par image (réutilisées par le miroir et la caméra principale)
    this.renderer.shadowMap.needsUpdate = true;

    // Réflexion planaire du sol (rendue avant la scène principale)
    if (this.reflection) {
      this.reflection.uniforms.uReflectionTime.value = t;
      this.reflection.update(this.renderer, this.scene, this.camera);
    }

    // Uniformes de l'étalonnage
    this.grade.uniforms.uTime.value = t;
    this.renderer.getDrawingBufferSize(this.drawSize);
    (this.grade.uniforms.uResolution.value as THREE.Vector2).copy(this.drawSize);

    this.composer.render(dt);
  }

  getDebugState(): Record<string, unknown> {
    return {
      quality: this.quality,
      shadows: this.renderer.shadowMap.type === THREE.VSMShadowMap ? 'VSM' : 'PCF',
      ao: { enabled: this.ao.enabled, samples: this.ao.enabled ? (this.quality === 'high' ? 14 : 7) : 0 },
      planarReflection: !!this.reflection,
      reflectionSize: this.reflection ? [this.reflection.target.width, this.reflection.target.height] : null,
      colorGrade: this.grade.enabled,
      grain: this.grade.uniforms.uGrain.value,
      compositing: this.reflection ? 'planar+ssao+bloom+grade' : 'ssao+bloom+grade',
    };
  }

  dispose(): void {
    this.ao.dispose();
    this.aoComposite.dispose();
    this.reflection?.target.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
