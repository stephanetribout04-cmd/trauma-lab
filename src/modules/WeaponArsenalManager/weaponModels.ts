import * as THREE from 'three';
import type { WeaponId } from '../../core/contracts';
import { canvasTexture, makeCanvas } from '../../core/proceduralTextures';

export interface WeaponViewModel {
  id: WeaponId;
  root: THREE.Group;
  muzzle: THREE.Object3D;
  muzzleFlash: THREE.Mesh;
  flashLight: THREE.PointLight;
  slide?: THREE.Object3D;
  pump?: THREE.Object3D;
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function makeFlashTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);
  ctx.translate(128, 128);
  // Halo chaud
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 120);
  halo.addColorStop(0, 'rgba(255,252,235,1)');
  halo.addColorStop(0.16, 'rgba(255,214,120,0.95)');
  halo.addColorStop(0.42, 'rgba(255,128,38,0.55)');
  halo.addColorStop(1, 'rgba(255,80,10,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(-128, -128, 256, 256);
  // Branches d'étoile
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + (i % 2) * 0.22;
    const len = i % 3 === 0 ? 122 : 78 + (i % 2) * 22;
    const w = i % 3 === 0 ? 12 : 8;
    ctx.save();
    ctx.rotate(a);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, 'rgba(255,245,210,0.95)');
    g.addColorStop(0.5, 'rgba(255,170,64,0.6)');
    g.addColorStop(1, 'rgba(255,110,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -w);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, w);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // Cœur blanc
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 40);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(1, 'rgba(255,230,170,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, 40, 0, Math.PI * 2);
  ctx.fill();
  return canvasTexture(canvas);
}

let cachedFlashTex: THREE.CanvasTexture | null = null;
let cachedFlashGeo: THREE.PlaneGeometry | null = null;
let cachedFlashMat: THREE.MeshBasicMaterial | null = null;

function makeFlash(): { mesh: THREE.Mesh; light: THREE.PointLight } {
  if (!cachedFlashTex) cachedFlashTex = makeFlashTexture();
  if (!cachedFlashGeo) cachedFlashGeo = new THREE.PlaneGeometry(1, 1);
  if (!cachedFlashMat) {
    cachedFlashMat = new THREE.MeshBasicMaterial({
      map: cachedFlashTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
  }
  const mesh = new THREE.Mesh(cachedFlashGeo, cachedFlashMat);
  mesh.visible = false;
  mesh.renderOrder = 30;
  mesh.frustumCulled = false;
  const light = new THREE.PointLight(0xffb266, 0, 4.5, 1.9);
  return { mesh, light };
}

function mat(color: number, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function addBox(
  parent: THREE.Object3D, w: number, h: number, d: number, material: THREE.Material,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function addCyl(
  parent: THREE.Object3D, rTop: number, rBot: number, h: number, material: THREE.Material,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, radial = 14,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, radial), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function addSphere(
  parent: THREE.Object3D, r: number, material: THREE.Material, x: number, y: number, z: number,
  sx = 1, sy = 1, sz = 1, ws = 16, hs = 12,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  parent.add(mesh);
  return mesh;
}

function addTorus(
  parent: THREE.Object3D, r: number, tube: number, material: THREE.Material,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, radial = 8, tubular = 22,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, tube, radial, tubular), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function addCapsuleBetween(parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material): THREE.Mesh {
  const dir = b.clone().sub(a);
  const dist = dir.length();
  const geo = new THREE.CapsuleGeometry(radius, Math.max(0.004, dist - radius * 1.6), 4, 10);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(Y_AXIS, dir.normalize());
  parent.add(mesh);
  return mesh;
}

// ────────────────────────────────────────────────────────────────────────────
//  ARMES
// ────────────────────────────────────────────────────────────────────────────

function buildBat(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(0x74482a, 0.55, 0.04);
  const woodDark = mat(0x3f2516, 0.6, 0.05);
  const grip = mat(0x11161a, 0.82, 0.08);
  const tape = mat(0x1b2228, 0.72, 0.12);
  const accent = mat(0xe8dcc8, 0.5, 0.1);

  // Pommeau
  addCyl(g, 0.03, 0.026, 0.024, grip, 0, -0.112, 0);
  addSphere(g, 0.027, grip, 0, -0.125, 0, 1, 0.55, 1);
  // Poignée enrubannée
  addCyl(g, 0.0205, 0.0205, 0.15, grip, 0, -0.032, 0);
  for (let i = 0; i < 6; i++) {
    addTorus(g, 0.021, 0.0032, tape, 0, -0.1 + i * 0.026, 0, Math.PI / 2, 0, 0, 6, 18);
  }
  // Leviers / grip tape haut
  addTorus(g, 0.0225, 0.0052, tape, 0, 0.05, 0, Math.PI / 2, 0, 0, 8, 20);
  addTorus(g, 0.0235, 0.0045, tape, 0, 0.086, 0, Math.PI / 2, 0, 0, 8, 20);
  // Fût conique
  addCyl(g, 0.033, 0.0215, 0.56, wood, 0, 0.365, 0, 0, 0, 0, 20);
  addSphere(g, 0.033, wood, 0, 0.645, 0, 1, 0.62, 1, 18, 12);
  // Veinures / bandes
  addTorus(g, 0.0272, 0.0018, woodDark, 0, 0.24, 0, Math.PI / 2, 0, 0, 6, 22);
  addTorus(g, 0.0294, 0.0018, woodDark, 0, 0.39, 0, Math.PI / 2, 0, 0, 6, 22);
  addTorus(g, 0.0315, 0.0018, woodDark, 0, 0.53, 0, Math.PI / 2, 0, 0, 6, 22);
  // Bague personnalisée
  addTorus(g, 0.0328, 0.0048, accent, 0, 0.6, 0, Math.PI / 2, 0, 0, 8, 22);
  addTorus(g, 0.0332, 0.0032, mat(0xff6a2a, 0.5, 0.15), 0, 0.572, 0, Math.PI / 2, 0, 0, 8, 22);
  // Vis / clous décoratifs
  for (let i = 0; i < 4; i++) {
    addSphere(g, 0.0045, tape, 0.024, 0.63 + i * 0.006, 0.022 - i * 0.004, 1, 1, 1, 8, 6);
  }
  return g;
}

function buildMace(): THREE.Group {
  const g = new THREE.Group();
  const steel = mat(0x2a333b, 0.32, 0.92);
  const steelLight = mat(0x8f9ca6, 0.28, 0.95);
  const dark = mat(0x101519, 0.45, 0.72);
  const grip = mat(0x13181d, 0.85, 0.06);
  const hazard = mat(0xdba41f, 0.5, 0.25);
  const orange = mat(0xff6a2a, 0.45, 0.2);

  // Manche
  addCyl(g, 0.017, 0.019, 0.5, dark, 0, 0.23, 0, 0, 0, 0, 14);
  addCyl(g, 0.021, 0.021, 0.165, grip, 0, 0.02, 0, 0, 0, 0, 14);
  for (let i = 0; i < 6; i++) {
    addTorus(g, 0.0215, 0.003, mat(0x232c33, 0.8, 0.1), 0, -0.045 + i * 0.026, 0, Math.PI / 2, 0, 0, 6, 16);
  }
  addSphere(g, 0.026, steel, 0, -0.085, 0, 1, 0.7, 1);
  // Bandes de danger et bague
  addCyl(g, 0.0205, 0.0205, 0.034, hazard, 0, 0.19, 0, 0, 0, 0, 14);
  addTorus(g, 0.0215, 0.0038, mat(0x0c1013, 0.6, 0.3), 0, 0.172, 0, Math.PI / 2, 0, 0, 6, 16);
  addTorus(g, 0.0215, 0.0038, mat(0x0c1013, 0.6, 0.3), 0, 0.208, 0, Math.PI / 2, 0, 0, 6, 16);
  addCyl(g, 0.022, 0.022, 0.03, hazard, 0, 0.34, 0, 0, 0, 0, 14);
  addTorus(g, 0.028, 0.009, steel, 0, 0.44, 0, Math.PI / 2, 0, 0, 8, 18);
  addTorus(g, 0.03, 0.006, orange, 0, 0.428, 0, Math.PI / 2, 0, 0, 8, 18);
  // Tête sphérique
  const headY = 0.53;
  addSphere(g, 0.078, steel, 0, headY, 0, 1, 1, 1, 22, 16);
  addTorus(g, 0.078, 0.0075, steelLight, 0, headY, 0, 0, 0, 0, 8, 28);
  // Pointes réparties
  const dirs: [number, number, number][] = [];
  for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) dirs.push([x, y, z]);
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) dirs.push([x / Math.sqrt(3), y / Math.sqrt(3), z / Math.sqrt(3)]);
  dirs.forEach(([dx, dy, dz], i) => {
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    const isTop = i === 4;
    const len = isTop ? 0.115 : i < 6 ? 0.075 : 0.066;
    const r = isTop ? 0.022 : 0.017;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, len, 8), steelLight);
    cone.position.set(dx * (0.078 + len * 0.42), headY + dy * (0.078 + len * 0.42), dz * (0.078 + len * 0.42));
    cone.quaternion.setFromUnitVectors(Y_AXIS, dir);
    g.add(cone);
    const base = addSphere(g, r * 1.2, steel, dx * 0.076, headY + dy * 0.076, dz * 0.076, 1, 1, 1, 8, 6);
    base.scale.setScalar(1);
  });
  return g;
}

function buildKnife(): THREE.Group {
  const g = new THREE.Group();
  const blade = mat(0xc9d4dc, 0.2, 0.98);
  const bladeDark = mat(0x4c5962, 0.35, 0.9);
  const guard = mat(0x2a333b, 0.34, 0.92);
  const grip = mat(0x14191e, 0.82, 0.06);
  const gripRidge = mat(0x242c33, 0.7, 0.15);
  const edge = mat(0xf1f7fa, 0.12, 1.0);

  // Manche
  addCyl(g, 0.017, 0.0185, 0.11, grip, 0, 0.033, 0, 0, 0, 0, 14);
  for (let i = 0; i < 5; i++) {
    if (i % 2 === 0) addTorus(g, 0.0178, 0.0026, gripRidge, 0, -0.012 + i * 0.021, 0, Math.PI / 2, 0, 0, 6, 16);
  }
  addCyl(g, 0.021, 0.021, 0.016, guard, 0, -0.022, 0, 0, 0, 0, 14);
  addSphere(g, 0.02, guard, 0, -0.036, 0, 1, 0.6, 1);
  // Garde
  addBox(g, 0.064, 0.013, 0.026, guard, 0, 0.096, 0);
  addBox(g, 0.012, 0.02, 0.03, guard, -0.029, 0.1, 0, 0, 0, 0.28);
  addBox(g, 0.012, 0.02, 0.03, guard, 0.029, 0.1, 0, 0, 0, -0.28);
  // Lame (extrusion)
  const shape = new THREE.Shape();
  shape.moveTo(-0.017, 0.108);
  shape.lineTo(0.016, 0.108);
  shape.lineTo(0.019, 0.3);
  shape.lineTo(0.013, 0.338);
  shape.lineTo(-0.009, 0.388);
  shape.lineTo(-0.02, 0.332);
  shape.lineTo(-0.019, 0.15);
  shape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.0018, bevelSize: 0.0016, bevelSegments: 1, steps: 1 });
  const bladeMesh = new THREE.Mesh(bladeGeo, blade);
  bladeMesh.position.z = -0.003;
  g.add(bladeMesh);
  // Contre-tranchant / reflet
  addBox(g, 0.0045, 0.19, 0.0078, bladeDark, 0.003, 0.235, 0, 0, 0, 0.02);
  // Affûtage clair sur le tranchant
  addBox(g, 0.0032, 0.2, 0.0042, edge, -0.0178, 0.237, 0, 0, 0, 0.012);
  // Cran de pouce
  for (let i = 0; i < 4; i++) addBox(g, 0.007, 0.0045, 0.007, bladeDark, 0.013, 0.128 + i * 0.012, 0);
  return g;
}

function buildAxe(): THREE.Group {
  const g = new THREE.Group();
  const handle = mat(0x4a3020, 0.58, 0.06);
  const handleDark = mat(0x2a1a11, 0.62, 0.05);
  const grip = mat(0x13181d, 0.86, 0.05);
  const steel = mat(0x343f48, 0.32, 0.93);
  const edge = mat(0xd3dde4, 0.16, 1.0);
  const orange = mat(0xff6a2a, 0.48, 0.22);
  const worn = mat(0x8f9ba4, 0.35, 0.92);

  // Manche
  addCyl(g, 0.019, 0.024, 0.66, handle, 0, 0.2, 0, 0, 0, 0, 14);
  addCyl(g, 0.025, 0.026, 0.175, grip, 0, 0.0, 0, 0, 0, 0, 14);
  for (let i = 0; i < 5; i++) {
    addTorus(g, 0.0255, 0.0034, mat(0x232c33, 0.8, 0.1), 0, -0.065 + i * 0.031, 0, Math.PI / 2, 0, 0, 6, 16);
  }
  addTorus(g, 0.026, 0.0052, orange, 0, 0.088, 0, Math.PI / 2, 0, 0, 8, 16);
  addSphere(g, 0.03, grip, 0, -0.125, 0, 1, 0.62, 1);
  addBox(g, 0.012, 0.07, 0.004, mat(0x2c1b12, 0.6, 0.04), 0.02, 0.26, 0.011, 0, 0, 0.02);
  // Tête de hache
  const head = new THREE.Shape();
  head.moveTo(0.03, 0.514);
  head.lineTo(0.036, 0.447);
  head.lineTo(-0.006, 0.432);
  head.lineTo(-0.064, 0.404);
  head.lineTo(-0.15, 0.362);
  head.lineTo(-0.174, 0.462);
  head.lineTo(-0.15, 0.562);
  head.lineTo(-0.064, 0.518);
  head.lineTo(-0.006, 0.492);
  head.closePath();
  const headGeo = new THREE.ExtrudeGeometry(head, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, steps: 1 });
  const headMesh = new THREE.Mesh(headGeo, steel);
  headMesh.position.z = -0.015;
  g.add(headMesh);
  // Tranche affûtée
  const cut = new THREE.Shape();
  cut.moveTo(-0.148, 0.363);
  cut.lineTo(-0.174, 0.462);
  cut.lineTo(-0.148, 0.561);
  cut.lineTo(-0.127, 0.553);
  cut.lineTo(-0.148, 0.462);
  cut.lineTo(-0.127, 0.371);
  cut.closePath();
  const cutGeo = new THREE.ExtrudeGeometry(cut, { depth: 0.036, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1, steps: 1 });
  const cutMesh = new THREE.Mesh(cutGeo, edge);
  cutMesh.position.z = -0.018;
  g.add(cutMesh);
  // Œil métallique, renfort et peinture
  addCyl(g, 0.032, 0.032, 0.056, worn, 0.002, 0.468, 0, 0, 0, 0, 14);
  addTorus(g, 0.033, 0.006, steel, 0.002, 0.49, 0, Math.PI / 2, 0, 0, 8, 18);
  addTorus(g, 0.033, 0.006, steel, 0.002, 0.446, 0, Math.PI / 2, 0, 0, 8, 18);
  addBox(g, 0.012, 0.09, 0.039, orange, -0.022, 0.462, -0.0, 0, 0, 0.02);
  addBox(g, 0.02, 0.012, 0.039, steel, 0.03, 0.48, 0.0);
  // Petit pic arrière
  const pick = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.09, 8), worn);
  pick.position.set(0.08, 0.478, 0);
  pick.rotation.z = -Math.PI / 2;
  g.add(pick);
  // Capuchon de manche
  addCyl(g, 0.022, 0.024, 0.022, worn, 0, 0.54, 0, 0, 0, 0, 12);
  return g;
}

function buildPistol(): { root: THREE.Group; muzzle: THREE.Vector3; slide: THREE.Object3D } {
  const g = new THREE.Group();
  const steel = mat(0x39434c, 0.3, 0.94);
  const steelLight = mat(0x8d99a3, 0.24, 0.96);
  const poly = mat(0x151b20, 0.68, 0.22);
  const dark = mat(0x0a0d10, 0.55, 0.35);
  const cyan = new THREE.MeshBasicMaterial({ color: 0x63e6ff, toneMapped: false });

  // Châssis
  addBox(g, 0.036, 0.034, 0.208, poly, 0, 0.062, -0.068);
  addBox(g, 0.031, 0.012, 0.15, steel, 0, 0.046, -0.075);
  // Culasse mobile
  const slide = new THREE.Group();
  g.add(slide);
  addBox(slide, 0.039, 0.04, 0.228, steel, 0, 0.099, -0.078);
  addBox(slide, 0.026, 0.007, 0.15, steelLight, 0, 0.122, -0.085);
  // Stries de préhension arrière
  for (let i = 0; i < 6; i++) addBox(slide, 0.0405, 0.027, 0.0048, dark, 0, 0.099, -0.012 + i * 0.011);
  // Fenêtre d'éjection
  addBox(slide, 0.016, 0.01, 0.05, dark, 0.012, 0.12, -0.085);
  // Hausse / guidon
  addBox(slide, 0.006, 0.012, 0.012, steel, 0, 0.129, -0.185);
  addBox(slide, 0.02, 0.011, 0.012, steel, 0, 0.129, -0.008);
  // Canon saillant
  addCyl(g, 0.0108, 0.0108, 0.045, steelLight, 0, 0.099, -0.208, Math.PI / 2, 0, 0, 14);
  addCyl(g, 0.0048, 0.0048, 0.036, steel, 0, 0.081, -0.205, Math.PI / 2, 0, 0, 10);
  // Culasse / marteau
  addBox(g, 0.016, 0.022, 0.02, steel, 0, 0.108, 0.038, -0.25, 0, 0);
  // Poignée inclinée
  addBox(g, 0.037, 0.125, 0.056, poly, 0, 0.006, 0.03, -0.27, 0, 0);
  addBox(g, 0.0405, 0.08, 0.05, dark, 0, 0.004, 0.034, -0.27, 0, 0);
  addBox(g, 0.0425, 0.012, 0.062, steel, 0, -0.064, 0.056, -0.27, 0, 0);
  // Pontet + détente
  addBox(g, 0.008, 0.006, 0.062, poly, 0, -0.008, -0.02);
  addBox(g, 0.008, 0.03, 0.007, poly, 0, 0.008, -0.051);
  addBox(g, 0.005, 0.025, 0.008, steel, 0, 0.011, -0.012, 0.28, 0, 0);
  // Lampe tactique
  addBox(g, 0.03, 0.026, 0.072, dark, 0, 0.045, -0.15);
  addBox(g, 0.016, 0.008, 0.006, cyan, 0, 0.047, -0.187);
  addBox(g, 0.02, 0.006, 0.05, steel, 0, 0.06, -0.15);
  // Gravure lumineuse
  addBox(g, 0.0022, 0.006, 0.045, cyan, 0.0198, 0.078, -0.035);

  return { root: g, muzzle: new THREE.Vector3(0, 0.099, -0.232), slide };
}

function buildShotgun(): { root: THREE.Group; muzzle: THREE.Vector3; pump: THREE.Object3D } {
  const g = new THREE.Group();
  const steel = mat(0x303a43, 0.32, 0.93);
  const steelLight = mat(0x7e8a94, 0.26, 0.95);
  const polymer = mat(0x13191e, 0.72, 0.2);
  const dark = mat(0x0a0e11, 0.55, 0.3);
  const furniture = mat(0x3b3128, 0.62, 0.08);
  const brass = mat(0xc89936, 0.3, 0.92);
  const shellRed = mat(0x9f1d19, 0.45, 0.15);
  const orange = mat(0xff6a2a, 0.5, 0.2);

  // Boîtier de culasse
  addBox(g, 0.052, 0.075, 0.225, polymer, 0, 0.07, -0.045);
  addBox(g, 0.056, 0.02, 0.11, steel, 0, 0.112, -0.045);
  addBox(g, 0.004, 0.034, 0.085, dark, 0.0275, 0.078, -0.05);
  addBox(g, 0.059, 0.012, 0.02, orange, 0, 0.116, 0.045);
  // Canon + tube magasin
  addCyl(g, 0.017, 0.017, 0.62, steel, 0, 0.096, -0.375, Math.PI / 2, 0, 0, 16);
  addCyl(g, 0.0145, 0.0145, 0.55, steelLight, 0, 0.061, -0.345, Math.PI / 2, 0, 0, 14);
  addCyl(g, 0.0195, 0.0195, 0.028, dark, 0, 0.096, -0.655, Math.PI / 2, 0, 0, 14);
  addCyl(g, 0.021, 0.021, 0.022, dark, 0, 0.096, -0.08, Math.PI / 2, 0, 0, 14);
  addBox(g, 0.042, 0.058, 0.022, steel, 0, 0.078, -0.535);
  // Guidon en laiton
  addSphere(g, 0.0075, brass, 0, 0.118, -0.635, 1, 1, 1, 10, 8);
  addBox(g, 0.008, 0.01, 0.012, steel, 0, 0.116, -0.66);
  // Pommeau avant (pump)
  const pump = new THREE.Group();
  g.add(pump);
  addBox(pump, 0.06, 0.055, 0.2, furniture, 0, 0.073, -0.33);
  for (let i = 0; i < 6; i++) {
    addBox(pump, 0.063, 0.058, 0.009, dark, 0, 0.073, -0.405 + i * 0.03);
  }
  addBox(pump, 0.036, 0.062, 0.03, steel, 0, 0.073, -0.228);
  addTorus(pump, 0.018, 0.004, steelLight, 0.034, 0.088, -0.33, 0, 0, 0, 6, 14);
  // Crosse
  addBox(g, 0.042, 0.066, 0.24, furniture, 0, 0.065, 0.155, 0.08, 0, 0);
  addBox(g, 0.048, 0.104, 0.03, polymer, 0, 0.028, 0.292, 0.1, 0, 0);
  addBox(g, 0.05, 0.11, 0.014, dark, 0, 0.026, 0.31, 0.1, 0, 0);
  // Poignée pistolet
  addBox(g, 0.034, 0.1, 0.05, polymer, 0, 0.005, 0.038, -0.42, 0, 0);
  addBox(g, 0.037, 0.07, 0.03, dark, 0, 0.004, 0.046, -0.42, 0, 0);
  // Pontet
  addBox(g, 0.008, 0.007, 0.07, polymer, 0, -0.004, -0.005);
  addBox(g, 0.008, 0.032, 0.007, polymer, 0, 0.012, -0.038);
  addBox(g, 0.006, 0.027, 0.009, steel, 0, 0.015, 0.008, 0.3, 0, 0);
  // Porte-cartouches latéral
  for (let i = 0; i < 3; i++) {
    const sy = 0.054 + i * 0.026;
    addCyl(g, 0.0108, 0.0108, 0.058, shellRed, -0.031, sy, -0.035, Math.PI / 2, 0, 0, 10);
    addCyl(g, 0.0115, 0.0115, 0.016, brass, -0.031, sy, -0.008, Math.PI / 2, 0, 0, 10);
  }
  // Dragonne / anneau
  addTorus(g, 0.018, 0.004, steelLight, 0, 0.03, 0.305, 0, Math.PI / 2, 0, 6, 14);

  return { root: g, muzzle: new THREE.Vector3(0, 0.096, -0.672), pump };
}

function buildHand(): THREE.Group {
  const g = new THREE.Group();
  const fabric = mat(0x17212a, 0.82, 0.08);
  const glove = mat(0x222d36, 0.62, 0.14);
  const armor = mat(0x35414b, 0.36, 0.82);
  const rubber = mat(0x0e1318, 0.8, 0.08);
  const orange = mat(0xff6a2a, 0.48, 0.2);
  const cyan = new THREE.MeshBasicMaterial({ color: 0x64e8ff, toneMapped: false });

  // Avant-bras
  addCyl(g, 0.046, 0.06, 0.28, fabric, 0, -0.19, 0, 0, 0, 0, 16);
  addTorus(g, 0.049, 0.009, armor, 0, -0.26, 0, Math.PI / 2, 0, 0, 8, 20);
  addTorus(g, 0.052, 0.01, armor, 0, -0.13, 0, Math.PI / 2, 0, 0, 8, 20);
  addBox(g, 0.05, 0.085, 0.018, armor, 0, -0.175, 0.044, 0.04, 0, 0);
  addBox(g, 0.04, 0.01, 0.012, cyan, 0, -0.155, 0.056, 0.04, 0, 0);
  // Poignet + émetteur de grappin
  addTorus(g, 0.053, 0.014, rubber, 0, -0.042, 0, Math.PI / 2, 0, 0, 8, 22);
  addTorus(g, 0.055, 0.0038, cyan, 0, -0.042, 0, Math.PI / 2, 0, 0, 6, 24);
  // Paume / dos de la main
  addSphere(g, 0.06, glove, 0, 0.03, 0.004, 0.98, 1.12, 0.58, 20, 14);
  addBox(g, 0.074, 0.05, 0.022, armor, 0, 0.032, 0.035, -0.04, 0, 0);
  addBox(g, 0.05, 0.012, 0.02, orange, 0, 0.05, 0.04, -0.04, 0, 0);
  // Protège-phalanges
  addBox(g, 0.084, 0.026, 0.036, armor, 0, 0.083, -0.002, -0.18, 0, 0);
  for (let i = 0; i < 4; i++) {
    addBox(g, 0.014, 0.012, 0.026, orange, -0.03 + i * 0.02, 0.091, -0.006, -0.18, 0, 0);
  }
  // Doigts fléchis (pincement / prise)
  const fx = [-0.03, -0.0105, 0.0105, 0.03];
  const fl = [0.036, 0.044, 0.043, 0.035];
  fx.forEach((x, i) => {
    const l = fl[i];
    const k = new THREE.Vector3(x, 0.096, -0.012);
    const p1 = new THREE.Vector3(x + x * 0.2, 0.125 + l * 0.3, -0.05);
    const p2 = new THREE.Vector3(x + x * 0.36, 0.09 + l * 0.1, -0.092);
    const p3 = new THREE.Vector3(x + x * 0.4, 0.058, -0.07);
    addCapsuleBetween(g, k, p1, 0.0122, glove);
    addCapsuleBetween(g, p1, p2, 0.0118, glove);
    addCapsuleBetween(g, p2, p3, 0.011, rubber);
    addSphere(g, 0.0128, armor, k.x, k.y, k.z, 1, 1, 1, 8, 6);
  });
  // Pouce
  const t0 = new THREE.Vector3(-0.054, 0.02, 0.006);
  const t1 = new THREE.Vector3(-0.085, 0.05, -0.03);
  const t2 = new THREE.Vector3(-0.062, 0.08, -0.064);
  addCapsuleBetween(g, t0, t1, 0.016, glove);
  addCapsuleBetween(g, t1, t2, 0.014, rubber);
  addSphere(g, 0.017, armor, t1.x, t1.y, t1.z, 1, 1, 1, 8, 6);
  return g;
}

/** Construit le modèle 3D de l'arme (coordonnées locales de la caméra). */
export function buildWeaponModel(id: WeaponId): WeaponViewModel {
  const root = new THREE.Group();
  root.name = `viewmodel-${id}`;
  let muzzle = new THREE.Vector3(0, 0.6, 0);
  let slide: THREE.Object3D | undefined;
  let pump: THREE.Object3D | undefined;
  let model: THREE.Group;

  switch (id) {
    case 'bat':
      model = buildBat();
      break;
    case 'mace':
      model = buildMace();
      break;
    case 'knife':
      model = buildKnife();
      muzzle = new THREE.Vector3(0, 0.38, 0);
      break;
    case 'axe':
      model = buildAxe();
      break;
    case 'pistol': {
      const built = buildPistol();
      model = built.root;
      muzzle = built.muzzle;
      slide = built.slide;
      break;
    }
    case 'shotgun': {
      const built = buildShotgun();
      model = built.root;
      muzzle = built.muzzle;
      pump = built.pump;
      break;
    }
    case 'hand':
    default:
      model = buildHand();
      muzzle = new THREE.Vector3(0, 0.12, -0.08);
      break;
  }
  root.add(model);

  const flash = makeFlash();
  const flashMesh = flash.mesh;
  const light = flash.light;
  if (id === 'shotgun' || id === 'pistol') {
    flashMesh.position.copy(muzzle).add(new THREE.Vector3(0, 0.0, 0.03));
    flashMesh.scale.setScalar(id === 'shotgun' ? 0.42 : 0.24);
    light.position.copy(muzzle).add(new THREE.Vector3(0, 0.03, 0.08));
  } else {
    flashMesh.position.copy(muzzle);
    light.position.copy(muzzle);
  }
  root.add(flashMesh);
  root.add(light);

  const muzzleNode = new THREE.Object3D();
  muzzleNode.position.copy(muzzle);
  root.add(muzzleNode);

  root.traverse((obj) => {
    obj.frustumCulled = false;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.material && !(mesh.material as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    }
  });

  return { id, root, muzzle: muzzleNode, muzzleFlash: flashMesh, flashLight: light, slide, pump };
}
