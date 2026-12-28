import * as THREE from 'three';

/** Hauteur du plan miroir (au-dessus du sol et des disques du plateau). */
export const REFLECTION_PLANE_Y = 0.022;

export interface ReflectionUniforms {
  tReflection: { value: THREE.Texture | null };
  uReflectionMatrix: { value: THREE.Matrix4 };
  uReflectionTime: { value: number };
}

/**
 * Réflexion planaire (miroir du sol) : la scène est rendue une seconde fois
 * depuis une caméra virtuelle symétrique par rapport au plan y = REFLECTION_PLANE_Y.
 * Le résultat est échantillonné en coordonnées projectives par les matériaux du sol.
 */
export class PlanarReflection {
  readonly target: THREE.WebGLRenderTarget;
  readonly uniforms: ReflectionUniforms;
  /** Objets masqués pendant le rendu du miroir (sol, plateau). */
  readonly hidden: THREE.Object3D[] = [];

  private readonly virtualCamera = new THREE.PerspectiveCamera();
  private readonly plane = new THREE.Plane();
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly planePoint = new THREE.Vector3(0, REFLECTION_PLANE_Y, 0);
  private readonly textureMatrix = new THREE.Matrix4();

  private readonly camPos = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly lookAtPos = new THREE.Vector3();
  private readonly mirrorTarget = new THREE.Vector3();
  private readonly rotation = new THREE.Matrix4();
  private readonly clipPlane = new THREE.Vector4();
  private readonly q = new THREE.Vector4();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(width = 1024, height = 1024) {
    this.target = new THREE.WebGLRenderTarget(Math.max(64, width), Math.max(64, height), {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.target.texture.name = 'PlanarReflection';
    this.target.texture.generateMipmaps = false;
    this.uniforms = {
      tReflection: { value: this.target.texture },
      uReflectionMatrix: { value: this.textureMatrix },
      uReflectionTime: { value: 0 },
    };
  }

  setSize(width: number, height: number): void {
    const w = Math.max(96, Math.min(2048, Math.round(width)));
    const h = Math.max(96, Math.min(2048, Math.round(height)));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
  }

  /** Rend le reflet. À appeler avant le rendu principal (les shadow maps sont réutilisées). */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

    const normal = this.normal;
    const planePoint = this.planePoint;
    this.camPos.setFromMatrixPosition(camera.matrixWorld);
    this.view.subVectors(planePoint, this.camPos);
    if (this.view.dot(normal) > 0) return; // caméra sous le plan : pas de reflet
    this.view.reflect(normal).negate().add(planePoint);

    this.rotation.extractRotation(camera.matrixWorld);
    this.lookAtPos.set(0, 0, -1).applyMatrix4(this.rotation).add(this.camPos);
    this.mirrorTarget.subVectors(planePoint, this.lookAtPos).reflect(normal).negate().add(planePoint);

    const vc = this.virtualCamera;
    vc.position.copy(this.view);
    vc.up.set(0, 1, 0).applyMatrix4(this.rotation).reflect(normal);
    vc.lookAt(this.mirrorTarget);
    vc.near = camera.near;
    vc.far = camera.far;
    vc.updateMatrixWorld();
    vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
    vc.projectionMatrix.copy(camera.projectionMatrix);

    // Matrice de projection du monde → coordonnées de texture (biais 0.5)
    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    this.textureMatrix.multiply(vc.projectionMatrix);
    this.textureMatrix.multiply(vc.matrixWorldInverse);

    // Plan de coupe oblique : tout ce qui est sous le plan miroir est éliminé
    this.plane.setFromNormalAndCoplanarPoint(normal, planePoint);
    this.plane.applyMatrix4(vc.matrixWorldInverse);
    const clip = this.clipPlane.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const pm = vc.projectionMatrix;
    const q = this.q;
    q.x = (Math.sign(clip.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clip.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0;
    q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clip.multiplyScalar(2.0 / clip.dot(q));
    pm.elements[2] = clip.x;
    pm.elements[6] = clip.y;
    pm.elements[10] = clip.z + 1.0 - 0.003;
    pm.elements[14] = clip.w;

    // Rendu du miroir
    const previousTarget = renderer.getRenderTarget();
    const previousXr = renderer.xr.enabled;
    const previousShadowAuto = renderer.shadowMap.autoUpdate;
    const visibility = this.hidden.map((o) => o.visible);
    for (const o of this.hidden) o.visible = false;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = previousShadowAuto;

    renderer.setRenderTarget(this.target);
    renderer.state.buffers.depth.setMask(true);
    if (renderer.autoClear === false) renderer.clear();
    renderer.render(scene, vc);

    for (let i = 0; i < this.hidden.length; i++) this.hidden[i].visible = visibility[i];
    renderer.xr.enabled = previousXr;
    renderer.setRenderTarget(previousTarget);
  }
}

/**
 * Injecte l'échantillonnage du reflet planaire dans un MeshStandardMaterial :
 * distorsion + flou par bruit procédural, masque de flaques (rugosité) et Fresnel.
 */
export function applyPlanarReflection(
  material: THREE.MeshStandardMaterial,
  reflection: PlanarReflection,
  options: { strength?: number } = {},
): void {
  const strength = options.strength ?? 0.85;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tReflection = reflection.uniforms.tReflection;
    shader.uniforms.uReflectionMatrix = reflection.uniforms.uReflectionMatrix;
    shader.uniforms.uReflectionTime = reflection.uniforms.uReflectionTime;
    shader.uniforms.uReflectStrength = { value: strength };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform mat4 uReflectionMatrix;
        varying vec4 vReflectCoord;
        varying vec3 vReflectNormal;
        varying vec3 vReflectView;
        varying vec3 vReflectWorldPos;`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
        vec4 rWorld = modelMatrix * vec4(transformed, 1.0);
        vReflectWorldPos = rWorld.xyz;
        vReflectCoord = uReflectionMatrix * rWorld;
        vReflectNormal = normalize(mat3(modelMatrix) * objectNormal);
        vReflectView = cameraPosition - rWorld.xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform sampler2D tReflection;
        uniform float uReflectionTime;
        uniform float uReflectStrength;
        varying vec4 vReflectCoord;
        varying vec3 vReflectNormal;
        varying vec3 vReflectView;
        varying vec3 vReflectWorldPos;
        float reflHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float reflNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(reflHash(i), reflHash(i + vec2(1.0, 0.0)), f.x),
                     mix(reflHash(i + vec2(0.0, 1.0)), reflHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float reflFbm(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) { s += reflNoise(p) * a; p *= 2.03; a *= 0.5; }
          return s;
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec2 rUv = vReflectCoord.xy / max(vReflectCoord.w, 0.0001);
          vec3 rN = normalize(vReflectNormal);
          vec3 rV = normalize(vReflectView);
          float ndv = clamp(dot(rN, rV), 0.0, 1.0);
          float fresnel = pow(1.0 - ndv, 3.0);

          // Flaque / humidité procédurale sur le sol
          float puddle = smoothstep(0.36, 0.66, reflFbm(vReflectWorldPos.xz * 0.52 + 3.1));
          // Plus la surface est rugueuse (roughnessFactor), plus le reflet est flou et discret
          float gloss = clamp(1.0 - roughnessFactor, 0.0, 1.0);
          float blur = mix(3.2, 0.45, gloss);

          vec2 wobble = (vec2(
            reflNoise(vReflectWorldPos.xz * 5.5 + vec2(uReflectionTime * 0.11, 1.7)),
            reflNoise(vReflectWorldPos.zx * 5.5 + vec2(4.2, -uReflectionTime * 0.08))
          ) - 0.5) * (0.004 + blur * 0.0035);
          vec2 sUv = rUv + wobble;

          vec3 refl = vec3(0.0);
          float wsum = 0.0;
          for (int i = 0; i < 7; i++) {
            float fi = float(i);
            float ang = fi * 0.8976;
            float rad = (i == 0) ? 0.0 : (0.45 + 0.55 * fract(fi * 0.618));
            vec2 off = vec2(cos(ang), sin(ang)) * rad * blur * vec2(0.0021, 0.0031);
            float w = (i == 0) ? 2.2 : 1.0;
            refl += texture2D(tReflection, clamp(sUv + off, 0.002, 0.998)).rgb * w;
            wsum += w;
          }
          refl /= wsum;

          float inBounds = step(0.0, rUv.x) * step(rUv.x, 1.0) * step(0.0, rUv.y) * step(rUv.y, 1.0);
          float fade = smoothstep(0.0, 0.07, rUv.x) * smoothstep(0.0, 0.07, 1.0 - rUv.x)
                     * smoothstep(0.0, 0.05, rUv.y) * smoothstep(0.0, 0.05, 1.0 - rUv.y);
          float amount = uReflectStrength * mix(0.34, 1.0, puddle) * mix(0.22, 1.0, gloss)
                       * mix(0.24, 0.95, fresnel) * inBounds * fade;
          amount = clamp(amount, 0.0, 0.86);

          // Le reflet remplace une partie de la diffusion (miroir légèrement teinté)
          outgoingLight = mix(outgoingLight, outgoingLight * 0.32 + refl * 1.08, amount);
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `planar-${strength}`;
  material.needsUpdate = true;
}
