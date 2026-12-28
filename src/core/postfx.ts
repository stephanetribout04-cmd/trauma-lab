import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const FS_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/* ──────────────────────────────────────────────────────────────────────────
 *  OCCLUSION AMBIANTE (SSAO à partir de la profondeur de la scène)
 *  1) AmbientOcclusionPass : calcule l'AO en demi-résolution dans sa cible.
 *  2) AmbientOcclusionCompositePass : floute et multiplie la couleur de la scène.
 * ────────────────────────────────────────────────────────────────────────── */

const SSAO_FRAGMENT = /* glsl */ `
  uniform sampler2D tDepth;
  uniform sampler2D tNoise;
  uniform mat4 uProjection;
  uniform mat4 uInverseProjection;
  uniform vec2 uFullRes;
  uniform float uRadius;
  uniform float uBias;
  uniform float uIntensity;
  uniform float uSamples;
  varying vec2 vUv;

  vec3 viewPos(vec2 uv, float depth) {
    vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 v = uInverseProjection * clip;
    return v.xyz / v.w;
  }

  void main() {
    float depth = texture2D(tDepth, vUv).x;
    if (depth >= 0.9999) { gl_FragColor = vec4(1.0); return; }

    vec3 pos = viewPos(vUv, depth);
    vec3 rnd = vec3(texture2D(tNoise, vUv * (uFullRes / 4.0)).xy * 2.0 - 1.0, 0.0);

    // Normale en espace vue déduite des dérivées de la position
    vec3 nrm = normalize(cross(dFdx(pos), dFdy(pos)));
    if (dot(nrm, pos) > 0.0) nrm = -nrm;

    vec3 tangent = normalize(rnd - nrm * dot(rnd, nrm));
    vec3 bitangent = cross(nrm, tangent);

    float occ = 0.0;
    for (int i = 0; i < 16; i++) {
      if (float(i) >= uSamples) break;
      float fi = float(i);
      float r = sqrt((fi + 0.5) / uSamples);
      float a = fi * 2.399963 + rnd.x * 3.14159;
      vec3 dirT = vec3(cos(a) * r, sin(a) * r, sqrt(max(0.0, 1.0 - r * r)));
      vec3 dir = normalize(tangent * dirT.x + bitangent * dirT.y + nrm * dirT.z);
      float rndScale = mix(0.14, 1.0, fract(sin(fi * 12.9898 + rnd.x * 4.0 + rnd.y * 7.1) * 43758.5453));
      vec3 sp = pos + dir * uRadius * rndScale;

      vec4 clip = uProjection * vec4(sp, 1.0);
      vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
      if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;

      float sd = texture2D(tDepth, suv).x;
      if (sd >= 0.9999) continue;
      float sampleZ = viewPos(suv, sd).z;
      float rangeCheck = smoothstep(0.0, 1.0, uRadius / max(abs(pos.z - sampleZ), 0.0001));
      occ += (sampleZ >= sp.z + uBias ? 1.0 : 0.0) * rangeCheck;
    }

    float ao = clamp(1.0 - (occ / uSamples) * uIntensity, 0.0, 1.0);
    gl_FragColor = vec4(vec3(ao), 1.0);
  }
`;

export class AmbientOcclusionPass extends Pass {
  readonly target: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly noise: THREE.DataTexture;
  private resolutionScale = 0.5;

  get resolution(): number {
    return this.resolutionScale;
  }

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(256, 256, {
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    });
    this.target.texture.name = 'SSAO.target';

    // Bruit de rotation 4×4 (motif tournant pour casser la répétition)
    const noiseData = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) {
      const a = (i * 2.399963) % (Math.PI * 2);
      noiseData[i * 4] = Math.round((Math.cos(a) * 0.5 + 0.5) * 255);
      noiseData[i * 4 + 1] = Math.round((Math.sin(a) * 0.5 + 0.5) * 255);
      noiseData[i * 4 + 2] = 128;
      noiseData[i * 4 + 3] = 255;
    }
    this.noise = new THREE.DataTexture(noiseData, 4, 4, THREE.RGBAFormat);
    this.noise.wrapS = THREE.RepeatWrapping;
    this.noise.wrapT = THREE.RepeatWrapping;
    this.noise.minFilter = THREE.NearestFilter;
    this.noise.magFilter = THREE.NearestFilter;
    this.noise.needsUpdate = true;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        tNoise: { value: this.noise },
        uProjection: { value: new THREE.Matrix4() },
        uInverseProjection: { value: new THREE.Matrix4() },
        uFullRes: { value: new THREE.Vector2(1, 1) },
        uRadius: { value: 0.4 },
        uBias: { value: 0.022 },
        uIntensity: { value: 1.2 },
        uSamples: { value: 12 },
      },
      vertexShader: FS_VERTEX,
      fragmentShader: SSAO_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setQuality(samples: number, resolutionScale: number, radius: number, intensity: number): void {
    const u = this.material.uniforms;
    u.uSamples.value = samples;
    u.uRadius.value = radius;
    u.uIntensity.value = intensity;
    this.resolutionScale = resolutionScale;
    if (this.fullWidth > 0) this.setSize(this.fullWidth, this.fullHeight);
  }

  private fullWidth = 0;
  private fullHeight = 0;

  override setSize(width: number, height: number): void {
    this.fullWidth = width;
    this.fullHeight = height;
    const w = Math.max(64, Math.round(width * this.resolutionScale));
    const h = Math.max(64, Math.round(height * this.resolutionScale));
    this.target.setSize(w, h);
    (this.material.uniforms.uFullRes.value as THREE.Vector2).set(width, height);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    if (!this.enabled) return;
    const depth = readBuffer.depthTexture;
    if (!depth) return;
    const u = this.material.uniforms;
    u.tDepth.value = depth;
    (u.uProjection.value as THREE.Matrix4).copy(this.camera.projectionMatrix);
    (u.uInverseProjection.value as THREE.Matrix4).copy(this.camera.projectionMatrixInverse);
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    this.fsQuad.render(renderer);
    renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.target.dispose();
    this.noise.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

const AO_COMPOSITE_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tAO;
  uniform vec2 uTexel;
  uniform float uStrength;
  varying vec2 vUv;

  void main() {
    vec3 col = texture2D(tDiffuse, vUv).rgb;

    // Flou 3×3 pondéré sur l'AO (calculée en demi-résolution)
    float ao = 0.0;
    float wsum = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 uv = clamp(vUv + vec2(float(x), float(y)) * uTexel * 1.25, 0.002, 0.998);
        float w = (x == 0 && y == 0) ? 4.0 : ((x == 0 || y == 0) ? 2.0 : 1.0);
        ao += texture2D(tAO, uv).r * w;
        wsum += w;
      }
    }
    ao /= wsum;
    float occ = mix(1.0, ao, uStrength);
    // Creux légèrement teintés de bleu froid (ambiance bloc opératoire)
    col *= occ * mix(vec3(0.9, 0.96, 1.07), vec3(1.0), occ);
    gl_FragColor = vec4(col, 1.0);
  }
`;

export class AmbientOcclusionCompositePass extends Pass {
  private readonly material: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;

  constructor(private readonly ao: AmbientOcclusionPass) {
    super();
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tAO: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uStrength: { value: 0.95 },
      },
      vertexShader: FS_VERTEX,
      fragmentShader: AO_COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setStrength(strength: number): void {
    this.material.uniforms.uStrength.value = strength;
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(64, Math.round(width * this.ao.resolution));
    const h = Math.max(64, Math.round(height * this.ao.resolution));
    (this.material.uniforms.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    if (!this.enabled) return;
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.tAO.value = this.ao.target.texture;
    (this.material.uniforms.uTexel.value as THREE.Vector2).set(1 / this.ao.target.width, 1 / this.ao.target.height);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (renderer.autoClear) renderer.clear();
    this.fsQuad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

/* ──────────────────────────────────────────────────────────────────────────
 *  ÉTALONNAGE CINÉMA (après tone mapping / sRGB) : température, lift/gamma/gain,
 *  contraste, saturation, split-toning, vignette, aberration et grain procédural.
 * ────────────────────────────────────────────────────────────────────────── */

export const ColorGradeShader = {
  name: 'ColorGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uLift: { value: new THREE.Vector3(0.004, 0.008, 0.016) },
    uGain: { value: new THREE.Vector3(1.02, 1.0, 0.98) },
    uGamma: { value: 0.98 },
    uContrast: { value: 1.07 },
    uSaturation: { value: 1.1 },
    uTemp: { value: 0.22 },
    uTint: { value: 0.0 },
    uVignette: { value: 0.62 },
    uGrain: { value: 0.045 },
    uAberration: { value: 0.0018 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec3 uLift;
    uniform vec3 uGain;
    uniform float uGamma;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uTemp;
    uniform float uTint;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    varying vec2 vUv;

    float gradeHash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    float gradeNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(gradeHash(i), gradeHash(i + vec2(1.0, 0.0)), f.x),
                 mix(gradeHash(i + vec2(0.0, 1.0)), gradeHash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);

      // Aberration chromatique douce vers les bords
      vec2 ca = c * r2 * uAberration;
      vec3 col = vec3(
        texture2D(tDiffuse, uv - ca).r,
        texture2D(tDiffuse, uv).g,
        texture2D(tDiffuse, uv + ca).b
      );

      // Balance des blancs (température / teinte)
      col *= vec3(1.0 + uTemp * 0.11 + uTint * 0.02, 1.0 - uTint * 0.015, 1.0 - uTemp * 0.11 + uTint * 0.02);

      // Lift / gamma / gain
      col = col * uGain + uLift;
      col = pow(max(col, 0.0), vec3(1.0 / max(uGamma, 0.01)));

      // Contraste autour du pivot 0.5
      col = (col - 0.5) * uContrast + 0.5;

      // Saturation pondérée par la luminance
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Split-toning : ombres froides (bleu-vert), hautes lumières chaudes (cuivre)
      col += mix(vec3(-0.016, 0.004, 0.026), vec3(0.026, 0.008, -0.02), smoothstep(0.05, 0.78, luma));

      // Vignette cinéma
      float vig = smoothstep(0.95, 0.28, length(c * vec2(1.06, 1.0)));
      col *= mix(1.0, vig, uVignette);

      // Grain procédural animé (bruit de valeur + hash fin)
      vec2 gp = gl_FragCoord.xy / max(uResolution.y, 1.0) * 260.0 + vec2(uTime * 61.7, uTime * 37.3);
      float grain = (gradeNoise(gp) - 0.5) * 0.65 + (gradeHash(gl_FragCoord.xy + uTime * 117.0) - 0.5) * 0.35;
      col += grain * uGrain * (1.0 - 0.55 * clamp(luma, 0.0, 1.0));

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};
