import * as THREE from 'three';
import type { PartId } from '../../core/contracts';
import { createSkinTextures } from '../../core/proceduralTextures';

/** Matériaux partagés du mannequin (peau, joints, combinaison, fantôme X-Ray). */
export interface BodyMaterials {
  skin: THREE.MeshStandardMaterial;
  joint: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  sensor: THREE.MeshStandardMaterial;
  ghost: THREE.ShaderMaterial;
}

export interface BodyVisual {
  group: THREE.Group;
  meshes: THREE.Mesh[];
}

export function createBodyMaterials(): BodyMaterials {
  const tex = createSkinTextures();
  const skin = new THREE.MeshStandardMaterial({
    map: tex.map,
    roughnessMap: tex.roughnessMap,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.62,
    metalness: 0.02,
    color: 0xf2e4d8,
  });
  // Translucidité de la peau : rétro-diffusion chaude sur les bords et les zones peu éclairées
  skin.onBeforeCompile = (shader) => {
    shader.uniforms.uSssColor = { value: new THREE.Color(0.92, 0.3, 0.18) };
    shader.uniforms.uSssStrength = { value: 0.16 };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vSssN;
        varying vec3 vSssV;`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
        vec4 sssWorld = modelMatrix * vec4(transformed, 1.0);
        vSssN = normalize(mat3(modelMatrix) * objectNormal);
        vSssV = cameraPosition - sssWorld.xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform vec3 uSssColor;
        uniform float uSssStrength;
        varying vec3 vSssN;
        varying vec3 vSssV;`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec3 sN = normalize(vSssN);
          vec3 sV = normalize(vSssV);
          float ndv = clamp(dot(sN, sV), 0.0, 1.0);
          float rim = pow(1.0 - ndv, 2.3);
          // Lumière transmise à contre-jour (lampe chirurgicale au-dessus / derrière)
          float back = pow(clamp(dot(sV, -normalize(sN + vec3(0.0, 0.85, 0.0))), 0.0, 1.0), 2.0);
          vec3 sss = uSssColor * uSssStrength * (rim * 0.85 + back * 0.55 + 0.06) * (0.5 + 0.5 * diffuseColor.rgb);
          outgoingLight += sss;
        }
        #include <opaque_fragment>`,
      );
  };
  skin.customProgramCacheKey = () => 'trauma-skin-sss';
  const joint = new THREE.MeshStandardMaterial({ color: 0x0e151a, roughness: 0.5, metalness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x05080b, roughness: 0.35, metalness: 0.2 });
  const sensor = new THREE.MeshStandardMaterial({ color: 0x0a0d10, roughness: 0.16, metalness: 0.5 });
  const ghost = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uBase: { value: new THREE.Color(0x0f4b66) },
      uRim: { value: new THREE.Color(0x67e9ff) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBase;
      uniform vec3 uRim;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vViewDir;
      void main() {
        vec3 N = normalize(vNormalW);
        if (!gl_FrontFacing) N = -N;
        float fres = pow(1.0 - abs(dot(N, normalize(vViewDir))), 2.1);
        float band = exp(-pow((fract(vWorldPos.y * 0.42 - uTime * 0.26) - 0.5) * 5.0, 2.0));
        float scan = smoothstep(0.72, 1.0, sin(vWorldPos.y * 96.0 + uTime * 2.2) * 0.5 + 0.5);
        float contour = smoothstep(0.86, 0.98, abs(sin(vWorldPos.y * 38.0 + vWorldPos.x * 14.0)));
        vec3 col = mix(uBase, uRim, fres);
        col += uRim * band * 0.75 + uRim * contour * 0.18;
        float alpha = 0.075 + fres * 0.46 + band * 0.2 + scan * 0.035 + contour * 0.04;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return { skin, joint, dark, sensor, ghost };
}

function lathe(profile: [number, number][], zScale = 1, radial = 26): THREE.LatheGeometry {
  const pts = profile.map(([y, r]) => new THREE.Vector2(Math.max(0.0015, r), y));
  const geo = new THREE.LatheGeometry(pts, radial);
  geo.scale(1, 1, zScale);
  geo.computeVertexNormals();
  return geo;
}

function capsule(r: number, len: number, radial = 12): THREE.CapsuleGeometry {
  return new THREE.CapsuleGeometry(r, len, 5, radial);
}

function addSphere(group: THREE.Group, mat: THREE.Material, r: number, pos: [number, number, number], scale: [number, number, number] = [1, 1, 1]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 22, 16), mat);
  mesh.position.set(...pos);
  mesh.scale.set(...scale);
  group.add(mesh);
  return mesh;
}

/** Construit tous les membres visibles du mannequin. */
export function createBodyVisuals(mats: BodyMaterials): Record<PartId, BodyVisual> {
  const visuals = {} as Record<PartId, BodyVisual>;

  const make = (id: PartId): THREE.Group => {
    const group = new THREE.Group();
    group.name = `body-${id}`;
    visuals[id] = { group, meshes: [] };
    return group;
  };
  const addMesh = (part: PartId, geo: THREE.BufferGeometry, mat: THREE.Material, pos: [number, number, number] = [0, 0, 0], rot?: [number, number, number], scale?: [number, number, number]): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    if (scale) m.scale.set(...scale);
    m.castShadow = true;
    m.receiveShadow = true;
    visuals[part].group.add(m);
    visuals[part].meshes.push(m);
    return m;
  };

  // ── TÊTE ────────────────────────────────────────────────────────────────
  make('head');
  addSphere(visuals.head.group, mats.skin, 0.088, [0, 0.03, -0.008], [0.95, 1.1, 1.0]);
  addSphere(visuals.head.group, mats.skin, 0.074, [0, -0.024, 0.028], [0.9, 1.0, 0.86]);
  addSphere(visuals.head.group, mats.skin, 0.052, [0, -0.079, 0.028], [0.98, 0.7, 0.84]);
  addSphere(visuals.head.group, mats.skin, 0.036, [0, 0.036, 0.068], [1.72, 0.36, 0.62]);
  for (const s of [-1, 1]) {
    addSphere(visuals.head.group, mats.skin, 0.027, [s * 0.047, -0.028, 0.052], [1.0, 0.78, 0.9]);
    addSphere(visuals.head.group, mats.skin, 0.028, [s * 0.086, 0.004, 0.0], [0.32, 1.28, 0.72]);
    // Yeux fermés / capteurs optiques du mannequin
    addSphere(visuals.head.group, mats.sensor, 0.017, [s * 0.033, 0.011, 0.089], [1.2, 0.48, 0.32]);
  }
  // Nez
  addMesh('head', capsule(0.0125, 0.034, 10), mats.skin, [0, -0.006, 0.099], [0.2, 0, 0], [0.82, 1, 0.95]);
  addSphere(visuals.head.group, mats.skin, 0.016, [0, -0.022, 0.104], [1.1, 0.7, 0.9]);
  // Bouche
  addMesh('head', new THREE.BoxGeometry(0.044, 0.0045, 0.01), mats.dark, [0, -0.054, 0.09]);
  // Marque de sujets en creux sur le crâne (signe de mannequin)
  const seam = new THREE.Mesh(new THREE.TorusGeometry(0.087, 0.0022, 5, 30, Math.PI * 0.62), mats.dark);
  seam.rotation.set(0.2, 0.36, 1.25);
  seam.position.set(0, 0.05, 0);
  visuals.head.group.add(seam);
  visuals.head.meshes.push(seam);

  // ── COU ─────────────────────────────────────────────────────────────────
  make('neck');
  addMesh('neck', new THREE.CylinderGeometry(0.05, 0.056, 0.12, 20, 1, false), mats.skin, [0, 0.0, 0.002], undefined, [1, 1, 0.94]);
  addMesh('neck', new THREE.TorusGeometry(0.056, 0.011, 8, 24), mats.joint, [0, -0.048, 0.003], [Math.PI / 2, 0, 0], [1, 0.94, 1]);
  addMesh('neck', new THREE.TorusGeometry(0.05, 0.008, 8, 24), mats.joint, [0, 0.05, 0.002], [Math.PI / 2, 0, 0]);

  // ── TORSE ───────────────────────────────────────────────────────────────
  make('chest');
  addMesh(
    'chest',
    lathe(
      [
        [-0.15, 0.09], [-0.142, 0.148], [-0.1, 0.158], [-0.04, 0.176], [0.02, 0.197],
        [0.07, 0.207], [0.108, 0.204], [0.134, 0.186], [0.152, 0.132], [0.162, 0.075], [0.166, 0.02],
      ],
      0.64, 30,
    ),
    mats.skin,
  );
  // Pectoraux
  for (const s of [-1, 1]) {
    addSphere(visuals.chest.group, mats.skin, 0.07, [s * 0.086, 0.062, 0.1], [1.28, 0.86, 0.4]);
    addSphere(visuals.chest.group, mats.skin, 0.048, [s * 0.168, 0.085, 0.02], [0.72, 1.0, 0.95]);
  }
  // Ligne sternale discrète
  addMesh('chest', capsule(0.004, 0.11, 8), mats.dark, [0, 0.055, 0.128], [0.08, 0, 0], [0.8, 1, 0.45]);
  // Capteur thoracique / harnais
  addMesh('chest', new THREE.TorusGeometry(0.172, 0.0085, 8, 32), mats.joint, [0, -0.072, 0], [Math.PI / 2, 0, 0], [1, 0.66, 1]);
  const chestBox = addMesh('chest', new THREE.BoxGeometry(0.062, 0.082, 0.024), mats.joint, [0.075, 0.064, 0.124], [0.06, 0.12, -0.08]);
  chestBox.castShadow = false;
  const led = addMesh('chest', new THREE.BoxGeometry(0.018, 0.006, 0.006), new THREE.MeshBasicMaterial({ color: 0xff6b32, toneMapped: false }), [0.064, 0.092, 0.137], [0.06, 0.12, -0.08]);
  led.castShadow = false;

  make('abdomen');
  addMesh(
    'abdomen',
    lathe(
      [
        [-0.102, 0.09], [-0.094, 0.13], [-0.05, 0.139], [0.0, 0.141], [0.055, 0.148], [0.09, 0.158], [0.105, 0.14], [0.112, 0.08],
      ],
      0.67, 28,
    ),
    mats.skin,
  );
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      addSphere(visuals.abdomen.group, mats.skin, 0.04, [s * 0.043, -0.052 + i * 0.048, 0.071 - i * 0.004], [0.95, 0.8, 0.34]);
    }
    addSphere(visuals.abdomen.group, mats.skin, 0.05, [s * 0.108, 0.0, 0.02], [0.5, 1.15, 0.86]);
  }
  addMesh('abdomen', capsule(0.0035, 0.14, 8), mats.dark, [0, 0.0, 0.096], undefined, [1, 1, 0.4]);
  addMesh('abdomen', new THREE.TorusGeometry(0.132, 0.012, 8, 28), mats.joint, [0, -0.088, 0], [Math.PI / 2, 0, 0], [1, 0.67, 1]);

  make('pelvis');
  addMesh(
    'pelvis',
    lathe(
      [
        [-0.096, 0.075], [-0.086, 0.134], [-0.052, 0.158], [-0.005, 0.16], [0.045, 0.154], [0.082, 0.142], [0.098, 0.11], [0.102, 0.065],
      ],
      0.67, 28,
    ),
    mats.skin,
  );
  for (const s of [-1, 1]) {
    addSphere(visuals.pelvis.group, mats.skin, 0.078, [s * 0.066, -0.022, -0.064], [0.88, 0.95, 0.52]);
  }
  // Ceinture / harnais pelvien
  addMesh('pelvis', new THREE.TorusGeometry(0.157, 0.012, 8, 32), mats.joint, [0, 0.052, 0], [Math.PI / 2, 0, 0], [1, 0.67, 1]);
  addMesh('pelvis', new THREE.BoxGeometry(0.058, 0.036, 0.02), mats.joint, [0, 0.052, 0.1], [-0.08, 0, 0]);
  const pelvisLed = addMesh('pelvis', new THREE.BoxGeometry(0.016, 0.005, 0.006), new THREE.MeshBasicMaterial({ color: 0x62ddff, toneMapped: false }), [0, 0.055, 0.112]);
  pelvisLed.castShadow = false;

  // ── MEMBRES SUPÉRIEURS ──────────────────────────────────────────────────
  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const shoulder = `shoulder${side}` as PartId;
    const upper = `upperArm${side}` as PartId;
    const fore = `forearm${side}` as PartId;
    const hand = `hand${side}` as PartId;

    make(shoulder);
    addSphere(visuals[shoulder].group, mats.skin, 0.072, [s * 0.006, 0.0, 0], [1.0, 1.02, 0.96]);
    addMesh(shoulder, new THREE.TorusGeometry(0.063, 0.01, 8, 22), mats.joint, [s * 0.012, 0.022, 0], [Math.PI / 2, 0, 0], [1, 0.95, 1]);
    // Insigne d'épaule
    addMesh(shoulder, new THREE.BoxGeometry(0.028, 0.04, 0.008), mats.joint, [s * 0.036, 0.038, 0.05], [0, s * 0.3, 0]);

    make(upper);
    addMesh(
      upper,
      lathe(
        [
          [-0.158, 0.008], [-0.15, 0.04], [-0.125, 0.049], [-0.06, 0.06], [0.0, 0.064],
          [0.06, 0.06], [0.12, 0.05], [0.15, 0.04], [0.16, 0.008],
        ],
        0.92, 22,
      ),
      mats.skin,
    );
    addSphere(visuals[upper].group, mats.skin, 0.034, [s * 0.018, 0.02, 0.035], [0.7, 1.65, 0.62]);
    addSphere(visuals[upper].group, mats.skin, 0.03, [-s * 0.016, 0.0, -0.032], [0.74, 1.9, 0.62]);
    addMesh(upper, new THREE.TorusGeometry(0.058, 0.009, 8, 22), mats.joint, [0, 0.122, 0], [Math.PI / 2, 0, 0], [1, 0.92, 1]);

    make(fore);
    addMesh(fore, new THREE.SphereGeometry(0.048, 16, 12), mats.joint, [0, 0.137, 0], [0, 0, 0], [1, 0.9, 1]);
    addMesh(
      fore,
      lathe(
        [
          [-0.142, 0.006], [-0.134, 0.027], [-0.1, 0.036], [-0.03, 0.047], [0.045, 0.052],
          [0.105, 0.046], [0.134, 0.036], [0.142, 0.008],
        ],
        0.9, 22,
      ),
      mats.skin,
    );
    addSphere(visuals[fore].group, mats.skin, 0.03, [s * 0.012, 0.04, 0.026], [0.72, 1.75, 0.66]);
    addMesh(fore, new THREE.TorusGeometry(0.036, 0.0075, 8, 20), mats.joint, [0, -0.108, 0], [Math.PI / 2, 0, 0], [1, 0.9, 1]);

    make(hand);
    addMesh(hand, new THREE.SphereGeometry(0.034, 14, 10), mats.joint, [0, 0.073, 0.004]);
    addSphere(visuals[hand].group, mats.skin, 0.043, [0, 0.018, 0.004], [0.86, 1.06, 0.4]);
    // Paume + doigts légèrement fléchis
    addSphere(visuals[hand].group, mats.skin, 0.034, [0, 0.005, 0.008], [0.92, 0.8, 0.42]);
    const fx = [-0.028, -0.0095, 0.0095, 0.028];
    fx.forEach((x, i) => {
      const len = i === 0 ? 0.046 : i === 3 ? 0.04 : 0.052;
      const finger = addMesh(hand, capsule(0.0092, len, 8), mats.skin, [x + x * 0.12, -0.032 - len * 0.3, 0.024], [0.62 + i * 0.04, 0, x * 2.0]);
      finger.castShadow = true;
      addSphere(visuals[hand].group, mats.skin, 0.0105, [x + x * 0.3, -0.018 - len * 0.52, 0.042 + i * 0.001], [1, 1, 1]);
    });
    addMesh(hand, capsule(0.011, 0.036, 8), mats.skin, [s * 0.042, 0.0, 0.03], [0.5, 0, s * 0.85]);
    addMesh(hand, capsule(0.0095, 0.03, 8), mats.skin, [s * 0.058, -0.026, 0.046], [0.7, 0, s * 0.28]);
  }

  // ── MEMBRES INFÉRIEURS ──────────────────────────────────────────────────
  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const thigh = `thigh${side}` as PartId;
    const shin = `shin${side}` as PartId;
    const foot = `foot${side}` as PartId;

    make(thigh);
    addMesh(
      thigh,
      lathe(
        [
          [-0.196, 0.01], [-0.188, 0.048], [-0.165, 0.062], [-0.1, 0.078], [-0.02, 0.088],
          [0.055, 0.081], [0.125, 0.087], [0.172, 0.074], [0.194, 0.046], [0.2, 0.01],
        ],
        0.92, 26,
      ),
      mats.skin,
    );
    // Quadriceps / ischio-jambiers
    addSphere(visuals[thigh].group, mats.skin, 0.058, [s * 0.012, 0.055, 0.045], [0.86, 1.8, 0.72]);
    addSphere(visuals[thigh].group, mats.skin, 0.046, [-s * 0.026, 0.04, -0.045], [0.9, 1.9, 0.56]);
    addSphere(visuals[thigh].group, mats.skin, 0.04, [s * 0.048, -0.025, 0.012], [0.5, 1.85, 0.9]);
    addMesh(thigh, new THREE.TorusGeometry(0.086, 0.011, 8, 26), mats.joint, [0, 0.13, 0], [Math.PI / 2, 0, 0], [1, 0.92, 1]);
    // Poche médicale / sangle de cuisse
    addMesh(thigh, new THREE.BoxGeometry(0.052, 0.09, 0.026), mats.joint, [s * 0.052, 0.03, 0.038], [0.05, s * 0.52, 0.02]);
    const strap = addMesh(thigh, new THREE.TorusGeometry(0.087, 0.009, 8, 26), mats.joint, [0, 0.012, 0], [Math.PI / 2, 0, 0], [1, 0.92, 1]);
    strap.castShadow = false;

    make(shin);
    // Genou : rotule charnue + joint caoutchouc
    addMesh(shin, new THREE.SphereGeometry(0.054, 18, 14), mats.joint, [0, 0.207, 0.002], [0, 0, 0], [1.0, 0.88, 1.05]);
    addSphere(visuals[shin].group, mats.skin, 0.042, [0, 0.198, 0.04], [0.95, 1.08, 0.62]);
    addMesh(
      shin,
      lathe(
        [
          [-0.208, 0.008], [-0.198, 0.034], [-0.15, 0.04], [-0.075, 0.052], [-0.02, 0.058],
          [0.06, 0.062], [0.13, 0.056], [0.185, 0.046], [0.204, 0.022], [0.21, 0.008],
        ],
        0.95, 24,
      ),
      mats.skin,
    );
    addSphere(visuals[shin].group, mats.skin, 0.045, [0, 0.065, -0.034], [0.82, 1.6, 0.66]);
    addMesh(shin, new THREE.TorusGeometry(0.06, 0.009, 8, 24), mats.joint, [0, -0.068, 0], [Math.PI / 2, 0, 0], [1, 0.95, 1]);
    addMesh(shin, new THREE.TorusGeometry(0.043, 0.008, 8, 22), mats.joint, [0, -0.155, 0], [Math.PI / 2, 0, 0], [1, 0.95, 1]);

    make(foot);
    addMesh(foot, new THREE.SphereGeometry(0.042, 16, 12), mats.joint, [0, 0.035, -0.04], [0, 0, 0], [0.96, 0.9, 1.0]);
    addSphere(visuals[foot].group, mats.skin, 0.044, [0, -0.004, -0.052], [0.94, 0.74, 1.02]);
    addSphere(visuals[foot].group, mats.skin, 0.047, [0, -0.004, 0.008], [0.92, 0.68, 1.5]);
    addSphere(visuals[foot].group, mats.skin, 0.048, [0, -0.012, 0.07], [0.95, 0.58, 1.22]);
    const tx = [-0.03, -0.015, 0.0, 0.015, 0.03];
    tx.forEach((x, i) => {
      addSphere(visuals[foot].group, mats.skin, 0.0155 - Math.abs(i - 2) * 0.0015, [x, -0.016, 0.13 - Math.abs(i - 2) * 0.006], [0.95, 0.78, 1.15]);
    });
    // Semelle antidérapante
    addMesh(foot, new THREE.BoxGeometry(0.086, 0.012, 0.2), mats.joint, [0, -0.044, 0.025]);
    void s;
  }

  // Toutes les sphères (crâne, visage, muscles…) doivent aussi être pickables
  // par le raycast, pas seulement les pièces créées via addMesh.
  for (const id of Object.keys(visuals) as PartId[]) {
    const visual = visuals[id];
    visual.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && !visual.meshes.includes(mesh)) visual.meshes.push(mesh);
    });
  }

  return visuals;
}
