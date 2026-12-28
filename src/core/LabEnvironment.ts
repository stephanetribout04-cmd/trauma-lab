import * as THREE from 'three';
import type { QualityLevel } from './contracts';
import {
  canvasTexture,
  createConcreteMaps,
  createHazardTexture,
  createLabelTexture,
  createGlowTexture,
  makeCanvas,
  mulberry32,
} from './proceduralTextures';
import { MOON_DIRECTION, createProceduralSky } from './proceduralSky';
import { PlanarReflection, applyPlanarReflection } from './PlanarReflection';

const ROOM = { halfX: 4.2, halfZ: 4.5, height: 3.6 };

/** Décor complet de la salle d'essai : béton, néons, bloc opératoire, moniteurs. */
export class LabEnvironment {
  readonly root = new THREE.Group();
  readonly mainLight: THREE.SpotLight;
  readonly lampTarget: THREE.Object3D;
  private readonly dust: THREE.Points;
  private readonly dustBase: Float32Array;
  private readonly dustSeeds: Float32Array;
  private readonly clock = { t: 0 };
  private readonly flickerLight: THREE.PointLight;
  private readonly cyanNeonMat: THREE.MeshBasicMaterial;
  private readonly moonLight: THREE.DirectionalLight;
  private readonly volumetricMats: { mat: THREE.ShaderMaterial; high: number; mobile: number }[] = [];
  readonly reflection: PlanarReflection;
  private skyTexture: THREE.DataTexture | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private elapsed = 0;

  constructor(private readonly scene: THREE.Scene, quality: QualityLevel) {
    scene.fog = new THREE.FogExp2(0x05090e, 0.026);
    scene.add(this.root);
    this.reflection = new PlanarReflection(1024, 1024);

    const floorMaps = createConcreteMaps({ base: '#1a2026', tiles: 4, seed: 42, repeat: [2, 2], wetness: 0.72, relief: 1.05 });
    const wallMaps = createConcreteMaps({ base: '#141a20', tiles: 3, seed: 77, repeat: [2, 2], wetness: 0.22, relief: 0.9 });
    const hazardTex = createHazardTexture(6);

    // ── SOL (couleur, relief, rugosité, occlusion + reflet planaire) ───────
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorMaps.map,
      normalMap: floorMaps.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: floorMaps.roughnessMap,
      roughness: 1.0,
      aoMap: floorMaps.aoMap,
      aoMapIntensity: 0.95,
      metalness: 0.34,
      envMapIntensity: 0.85,
    });
    applyPlanarReflection(floorMat, this.reflection, { strength: 0.95 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 9.2), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.root.add(floor);
    this.reflection.hidden.push(floor);

    // Plateau circulaire de la baie 03
    const discMat = new THREE.MeshStandardMaterial({ color: 0x121920, roughness: 0.3, metalness: 0.86, envMapIntensity: 1.0 });
    applyPlanarReflection(discMat, this.reflection, { strength: 1.1 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.22, 0.012, 72), discMat);
    disc.position.y = 0.006;
    disc.receiveShadow = true;
    this.root.add(disc);
    this.reflection.hidden.push(disc);

    const discInnerMat = new THREE.MeshStandardMaterial({ color: 0x1d2831, roughness: 0.22, metalness: 0.92, envMapIntensity: 1.1 });
    applyPlanarReflection(discInnerMat, this.reflection, { strength: 1.25 });
    const discInner = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.84, 0.016, 64), discInnerMat);
    discInner.position.y = 0.008;
    discInner.receiveShadow = true;
    this.root.add(discInner);
    this.reflection.hidden.push(discInner);

    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff6a2a, toneMapped: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.19, 0.012, 8, 120), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.014;
    this.root.add(ring);
    const ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(0.86, 0.006, 6, 100),
      new THREE.MeshBasicMaterial({ color: 0x64e6ff, toneMapped: false }),
    );
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 0.018;
    this.root.add(ring2);

    // Graduations autour du plateau
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const long = i % 6 === 0;
      const tick = new THREE.Mesh(
        new THREE.PlaneGeometry(0.018, long ? 0.19 : 0.09),
        new THREE.MeshBasicMaterial({ color: i % 6 === 0 ? 0xff8a4d : 0x8aa3b5, transparent: true, opacity: 0.65 }),
      );
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = -a;
      tick.position.set(Math.sin(a) * (long ? 1.48 : 1.44), 0.016, Math.cos(a) * (long ? 1.48 : 1.44));
      this.root.add(tick);
    }

    // Marquage au sol
    const bayLabel = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.34),
      new THREE.MeshBasicMaterial({
        map: createLabelTexture(
          [{ text: 'BAY 03  //  TRAUMA LAB', size: 58, color: 'rgba(190,214,228,0.78)', weight: 700 }],
          1024,
          180,
          'rgba(0,0,0,0)',
          { align: 'center', padding: 28 },
        ),
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }),
    );
    bayLabel.rotation.x = -Math.PI / 2;
    bayLabel.position.set(0, 0.014, 1.95);
    this.root.add(bayLabel);

    const hazardStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(8.5, 0.16),
      new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.62, metalness: 0.1 }),
    );
    hazardStrip.rotation.x = -Math.PI / 2;
    hazardStrip.position.set(0, 0.011, -1.78);
    this.root.add(hazardStrip);

    // ── MURS ───────────────────────────────────────────────────────────────
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallMaps.map,
      normalMap: wallMaps.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: wallMaps.roughnessMap,
      roughness: 1.0,
      aoMap: wallMaps.aoMap,
      aoMapIntensity: 0.9,
      metalness: 0.16,
      envMapIntensity: 0.6,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x0e1419, roughness: 0.45, metalness: 0.7 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x232d36, roughness: 0.38, metalness: 0.85 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x12181e, roughness: 0.45, metalness: 0.8 });

    const addBox = (
      w: number, h: number, d: number,
      mat: THREE.Material, x: number, y: number, z: number,
      opts: { cast?: boolean; receive?: boolean; rx?: number; ry?: number; rz?: number } = {},
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      if (opts.rx) m.rotation.x = opts.rx;
      if (opts.ry) m.rotation.y = opts.ry;
      if (opts.rz) m.rotation.z = opts.rz;
      m.castShadow = opts.cast ?? false;
      m.receiveShadow = opts.receive ?? true;
      this.root.add(m);
      return m;
    };

    // Parois : fond, gauche, droite, entrée, plafond
    addBox(8.7, ROOM.height + 0.2, 0.18, wallMat, 0, ROOM.height / 2, -ROOM.halfZ - 0.09);
    addBox(8.7, ROOM.height + 0.2, 0.18, wallMat, 0, ROOM.height / 2, ROOM.halfZ + 0.09);
    addBox(0.18, ROOM.height + 0.2, 9.2, wallMat, -ROOM.halfX - 0.09, ROOM.height / 2, 0);
    addBox(0.18, ROOM.height + 0.2, 9.2, wallMat, ROOM.halfX + 0.09, ROOM.height / 2, 0);
    // Plafond percé d'une verrière centrale (ouverture 4,4 × 3,4 m) vers le ciel HDRI
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0x0a0f13, roughness: 0.85, metalness: 0.2 });
    addBox(2.2, 0.18, 9.3, ceilMat, -3.3, ROOM.height + 0.09, 0);
    addBox(2.2, 0.18, 9.3, ceilMat, 3.3, ROOM.height + 0.09, 0);
    addBox(4.4, 0.18, 2.95, ceilMat, 0, ROOM.height + 0.09, 3.175);
    addBox(4.4, 0.18, 2.95, ceilMat, 0, ROOM.height + 0.09, -3.175);
    // Cadre et traverses de la verrière
    addBox(4.72, 0.24, 0.16, steelMat, 0, ROOM.height + 0.02, -1.74);
    addBox(4.72, 0.24, 0.16, steelMat, 0, ROOM.height + 0.02, 1.74);
    addBox(0.16, 0.24, 3.6, steelMat, -2.24, ROOM.height + 0.02, 0);
    addBox(0.16, 0.24, 3.6, steelMat, 2.24, ROOM.height + 0.02, 0);
    for (const x of [-1.1, 0, 1.1]) addBox(0.08, 0.16, 3.44, darkSteel, x, ROOM.height + 0.07, 0);
    for (const z of [-0.85, 0.85]) addBox(4.44, 0.1, 0.07, darkSteel, 0, ROOM.height + 0.1, z);
    // Vitrage translucide (verre épais légèrement dépoli) : laisse voir le ciel et la lune
    const skyGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd6e9ff,
      roughness: 0.16,
      metalness: 0,
      transmission: 0.95,
      thickness: 0.04,
      ior: 1.45,
      envMapIntensity: 1.3,
      specularIntensity: 1.0,
      side: THREE.DoubleSide,
    });
    const skyGlass = new THREE.Mesh(new THREE.PlaneGeometry(4.44, 3.44), skyGlassMat);
    skyGlass.rotation.x = -Math.PI / 2;
    skyGlass.position.set(0, ROOM.height + 0.13, 0);
    skyGlass.castShadow = false;
    skyGlass.receiveShadow = false;
    this.root.add(skyGlass);

    // Soubassement métallique + liseré de danger sur les quatre murs
    const bandY = 0.62;
    addBox(8.6, 0.05, 0.05, new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6, metalness: 0.2 }), 0, 0.95, -ROOM.halfZ + 0.025);
    addBox(0.05, 0.05, 9.0, new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6, metalness: 0.2 }), -ROOM.halfX + 0.025, 0.95, 0);
    addBox(0.05, 0.05, 9.0, new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6, metalness: 0.2 }), ROOM.halfX - 0.025, 0.95, 0);
    addBox(8.6, 0.05, 0.05, new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6, metalness: 0.2 }), 0, 0.95, ROOM.halfZ - 0.025);

    for (const side of [-1, 1]) {
      addBox(8.6, bandY, 0.04, trimMat, 0, bandY / 2, side * (ROOM.halfZ - 0.02));
      addBox(0.04, bandY, 9.0, trimMat, side * (ROOM.halfX - 0.02), bandY / 2, 0);
    }

    // Piliers verticaux et traverses
    for (const x of [-4.15, -1.45, 1.45, 4.15]) {
      addBox(0.22, ROOM.height, 0.16, darkSteel, x, ROOM.height / 2, -ROOM.halfZ + 0.06, { cast: false });
      addBox(0.06, ROOM.height - 0.5, 0.19, steelMat, x, ROOM.height / 2, -ROOM.halfZ + 0.1);
    }
    for (const z of [-4.4, -1.5, 1.4, 4.4]) {
      addBox(0.16, ROOM.height, 0.22, darkSteel, -ROOM.halfX + 0.06, ROOM.height / 2, z);
      addBox(0.19, ROOM.height - 0.5, 0.06, steelMat, -ROOM.halfX + 0.1, ROOM.height / 2, z);
      addBox(0.16, ROOM.height, 0.22, darkSteel, ROOM.halfX - 0.06, ROOM.height / 2, z);
      addBox(0.19, ROOM.height - 0.5, 0.06, steelMat, ROOM.halfX - 0.1, ROOM.height / 2, z);
    }
    // Poutres de plafond
    for (const z of [-3.3, -1.1, 1.1, 3.3]) {
      addBox(8.6, 0.16, 0.22, darkSteel, 0, ROOM.height - 0.1, z);
    }

    // ── FENÊTRE D'OBSERVATION (mur du fond, gauche) ───────────────────────
    const windowGlow = (() => {
      const [canvas, ctx] = makeCanvas(512, 256);
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#0c2a3c');
      grad.addColorStop(0.45, '#1c6d95');
      grad.addColorStop(0.52, '#3ea8cf');
      grad.addColorStop(1, '#0a1a26');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 256);
      // Reflets et silhouettes de bureaux
      ctx.fillStyle = 'rgba(3,10,16,0.86)';
      ctx.fillRect(0, 176, 512, 80);
      for (let i = 0; i < 5; i++) {
        ctx.fillRect(30 + i * 100, 130, 54, 74);
        ctx.fillStyle = 'rgba(255,120,65,0.55)';
        ctx.fillRect(38 + i * 100, 140, 20, 10);
        ctx.fillStyle = 'rgba(3,10,16,0.86)';
      }
      ctx.fillStyle = 'rgba(210,240,255,0.22)';
      for (let i = 0; i < 6; i++) ctx.fillRect(20 + i * 86, 0, 3, 256);
      return canvasTexture(canvas);
    })();
    const win = addBox(
      4.1, 1.28, 0.06,
      new THREE.MeshStandardMaterial({ color: 0x0a1219, emissive: 0xffffff, emissiveMap: windowGlow, emissiveIntensity: 1.5, roughness: 0.2, metalness: 0.4 }),
      -0.95, 2.18, -ROOM.halfZ + 0.02,
    );
    win.castShadow = false;
    // Cadres de la fenêtre
    addBox(4.3, 0.1, 0.12, steelMat, -0.95, 2.86, -ROOM.halfZ + 0.06);
    addBox(4.3, 0.1, 0.12, steelMat, -0.95, 1.5, -ROOM.halfZ + 0.06);
    addBox(0.1, 1.46, 0.12, steelMat, -3.04, 2.18, -ROOM.halfZ + 0.06);
    addBox(0.1, 1.46, 0.12, steelMat, 1.14, 2.18, -ROOM.halfZ + 0.06);
    for (const x of [-2.1, -0.95, 0.2]) addBox(0.05, 1.3, 0.1, steelMat, x, 2.18, -ROOM.halfZ + 0.08);

    // Enseigne lumineuse « TRAUMA // LAB » au-dessus
    const signTex = createLabelTexture(
      [
        { text: 'TRAUMA // LAB', size: 104, color: '#e9f6ff', weight: 800 },
        { text: 'UNITÉ MÉDICALE EXPÉRIMENTALE  ·  BAY 03', size: 30, color: '#ff7b3a', weight: 600 },
      ],
      1024,
      256,
      'rgba(0,0,0,0)',
      { align: 'center', padding: 26 },
    );
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 1.05),
      new THREE.MeshBasicMaterial({ map: signTex, transparent: true, toneMapped: false, depthWrite: false }),
    );
    sign.position.set(0.2, 3.2, -ROOM.halfZ + 0.075);
    this.root.add(sign);

    // ── MUR DU FOND DROIT : poste de surveillance et écrans ───────────────
    const consoleMat = new THREE.MeshStandardMaterial({ color: 0x121a21, roughness: 0.4, metalness: 0.65 });
    addBox(2.35, 1.02, 0.55, consoleMat, 2.75, 0.51, -ROOM.halfZ + 0.38, { cast: true });
    addBox(2.45, 0.05, 0.62, steelMat, 2.75, 1.05, -ROOM.halfZ + 0.4, { cast: true });

    const ecgTex = (() => {
      const [canvas, ctx] = makeCanvas(512, 256);
      ctx.fillStyle = '#031014';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = 'rgba(56,230,190,0.12)';
      ctx.lineWidth = 1;
      for (let x = 0; x < 512; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke(); }
      for (let y = 0; y < 256; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke(); }
      ctx.strokeStyle = '#5dffc0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 138);
      const pts = [0, 138, 40, 138, 52, 126, 62, 138, 96, 138, 108, 152, 118, 70, 130, 194, 142, 128, 154, 138, 196, 138, 220, 100, 244, 138];
      for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      ctx.stroke();
      ctx.fillStyle = '#c9fff0';
      ctx.font = '700 30px "Share Tech Mono", monospace';
      ctx.fillText('FC 072 BPM', 22, 40);
      ctx.fillStyle = '#6effc4';
      ctx.font = '400 20px "Share Tech Mono", monospace';
      ctx.fillText('SUJET 07  //  STABLE', 22, 232);
      return canvasTexture(canvas);
    })();
    const monitorMat = new THREE.MeshBasicMaterial({ map: ecgTex, toneMapped: false });
    const monitor1 = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.5), monitorMat);
    monitor1.position.set(2.22, 1.6, -ROOM.halfZ + 0.12);
    this.root.add(monitor1);
    addBox(1.0, 0.58, 0.07, trimMat, 2.22, 1.6, -ROOM.halfZ + 0.075);

    const scanTex = createLabelTexture(
      [
        { text: 'SCANNER X-RAY', size: 44, color: '#ff8a4a', weight: 700 },
        { text: 'THORAX / MEMBRES', size: 24, color: '#9fc9da', font: 'Share Tech Mono' },
        { text: '▮▮▮▮▮▮▯▯▯▯  61%', size: 28, color: '#6fe8ff', font: 'Share Tech Mono' },
        { text: 'BAY 03 — EN LIGNE', size: 22, color: '#6effc4', font: 'Share Tech Mono' },
      ],
      512,
      300,
      '#050d12',
      { padding: 28, scanlines: true, border: '#173245' },
    );
    const monitor2 = new THREE.Mesh(
      new THREE.PlaneGeometry(0.72, 0.42),
      new THREE.MeshBasicMaterial({ map: scanTex, toneMapped: false }),
    );
    monitor2.position.set(3.22, 1.56, -ROOM.halfZ + 0.12);
    monitor2.rotation.y = -0.06;
    this.root.add(monitor2);
    addBox(0.8, 0.5, 0.07, trimMat, 3.22, 1.56, -ROOM.halfZ + 0.075);

    // Clavier lumineux
    addBox(0.8, 0.025, 0.22, new THREE.MeshStandardMaterial({ color: 0x0b1318, emissive: 0x1d6c88, emissiveIntensity: 0.7, roughness: 0.4 }), 2.58, 1.085, -ROOM.halfZ + 0.52);

    // ── PROPS LATÉRAUX ─────────────────────────────────────────────────────
    // Chariot médical à gauche
    addBox(0.55, 0.74, 0.86, consoleMat, -3.86, 0.45, -1.9, { cast: true });
    addBox(0.65, 0.05, 0.95, steelMat, -3.86, 0.85, -1.9, { cast: true });
    addBox(0.46, 0.08, 0.3, new THREE.MeshStandardMaterial({ color: 0x9ba7ab, roughness: 0.3, metalness: 0.9 }), -3.86, 0.92, -2.05, { cast: true });
    for (const dz of [-0.34, 0.34]) {
      for (const dx of [-0.21, 0.21]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.035, 12), darkSteel);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(-3.86 + dx, 0.045, -1.9 + dz);
        this.root.add(wheel);
      }
    }
    // Verre translucide : poche de perfusion et fioles de médicaments (transmission physique)
    const glassMat = (attenuation: number, roughness = 0.05) =>
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness,
        metalness: 0,
        transmission: 0.96,
        thickness: 0.07,
        ior: 1.5,
        attenuationColor: new THREE.Color(attenuation),
        attenuationDistance: 0.14,
        envMapIntensity: 1.3,
        specularIntensity: 1.0,
      });
    const drip = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.12, 6, 20), glassMat(0x62d2ff, 0.06));
    drip.position.set(-3.84, 1.45, -1.9);
    this.root.add(drip);
    const dripCap = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.024, 0.05, 12), steelMat);
    dripCap.position.set(-3.84, 1.575, -1.9);
    this.root.add(dripCap);
    addBox(0.02, 0.56, 0.02, steelMat, -3.84, 1.76, -2.02);
    addBox(0.02, 0.02, 0.3, steelMat, -3.84, 2.03, -1.92);

    // Fioles en verre coloré sur le plateau du chariot et la console
    const vialDefs: [number, number, number, number, number][] = [
      [-4.02, -2.1, 0.022, 0.12, 0xe0a13a],
      [-3.9, -2.13, 0.019, 0.1, 0x63d68f],
      [-3.79, -2.08, 0.021, 0.13, 0x58c8ff],
      [-3.72, -2.15, 0.017, 0.09, 0xff7b54],
      [1.72, -3.98, 0.024, 0.14, 0x63d68f],
      [1.81, -4.04, 0.02, 0.11, 0xe0a13a],
    ];
    for (const [x, z, r, h, tint] of vialDefs) {
      const baseY = x < 0 ? 0.96 : 1.075;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 16), glassMat(tint, 0.04));
      body.position.set(x, baseY + h / 2, z);
      this.root.add(body);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.72, 0.022, 12), steelMat);
      cap.position.set(x, baseY + h + 0.011, z);
      this.root.add(cap);
    }

    // Casiers / bonbonnes à droite
    addBox(0.6, 1.85, 1.5, trimMat, 3.9, 0.925, 0.65, { cast: true });
    for (let i = 0; i < 3; i++) {
      addBox(0.04, 0.48, 1.36, steelMat, 3.58, 0.36 + i * 0.57, 0.65);
      addBox(0.03, 0.03, 0.2, steelMat, 3.55, 0.42 + i * 0.57, 0.42);
    }
    // Bonbonnes de gaz
    for (const z of [1.75, 2.05, 2.34]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.62, 14), new THREE.MeshStandardMaterial({ color: 0x374852, roughness: 0.35, metalness: 0.85 }));
      tank.position.set(3.92, 0.34, z);
      tank.castShadow = true;
      this.root.add(tank);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.12, 12), steelMat);
      cap.position.set(3.92, 0.71, z);
      this.root.add(cap);
    }

    // Tuyauteries hautes sur les murs latéraux
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0x2b3741, roughness: 0.35, metalness: 0.9 });
    for (const x of [-4.12, 4.12]) {
      for (const y of [3.05, 3.2]) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 8.8, 10), pipeMat);
        pipe.rotation.x = Math.PI / 2;
        pipe.position.set(x, y, 0);
        this.root.add(pipe);
      }
    }

    // ── ÉCLAIRAGE NÉON ────────────────────────────────────────────────────
    this.cyanNeonMat = new THREE.MeshBasicMaterial({ color: 0x7fe6ff, toneMapped: false });
    const orangeNeonMat = new THREE.MeshBasicMaterial({ color: 0xff6a2a, toneMapped: false });
    const addNeon = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const n = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      n.position.set(x, y, z);
      this.root.add(n);
    };
    // Tubes cyan horizontaux sur les murs latéraux
    for (const side of [-1, 1]) {
      addNeon(0.05, 0.04, 2.0, this.cyanNeonMat, side * (ROOM.halfX - 0.09), 2.72, -2.3);
      addNeon(0.05, 0.04, 2.0, this.cyanNeonMat, side * (ROOM.halfX - 0.09), 2.72, 2.05);
    }
    // Barres orange verticales encadrant la baie sur le mur du fond
    addNeon(0.045, 1.55, 0.05, orangeNeonMat, -3.52, 2.15, -ROOM.halfZ + 0.1);
    addNeon(0.045, 1.55, 0.05, orangeNeonMat, 1.42, 2.15, -ROOM.halfZ + 0.1);
    // Liseré orange sous la fenêtre
    addNeon(4.0, 0.035, 0.04, orangeNeonMat, -0.95, 1.44, -ROOM.halfZ + 0.1);

    // ── LAMPE CHIRURGICALE SUSPENDUE ──────────────────────────────────────
    const lamp = new THREE.Group();
    lamp.position.set(0, 3.02, 0.15);
    const lampMetal = new THREE.MeshStandardMaterial({ color: 0x1b242c, roughness: 0.35, metalness: 0.9 });
    const lampRing = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.046, 12, 48), lampMetal);
    lampRing.rotation.x = Math.PI / 2;
    lamp.add(lampRing);
    const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xf1fbff, toneMapped: false });
    const lampGlow = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.036, 10, 48), lampGlowMat);
    lampGlow.rotation.x = Math.PI / 2;
    lampGlow.position.y = -0.02;
    lamp.add(lampGlow);
    const lampCore = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.045, 32), new THREE.MeshBasicMaterial({ color: 0xdff6ff, toneMapped: false }));
    lampCore.position.y = 0.0;
    lamp.add(lampCore);
    // Bras de suspension
    addBox(0.06, 0.55, 0.06, steelMat, 0, 3.32, 0.15);
    addBox(0.5, 0.05, 0.08, steelMat, 0.2, 3.57, 0.15);
    this.root.add(lamp);

    // ── LUMIÈRE VOLUMÉTRIQUE (faisceaux chargés de poussière, bruit procédural animé) ──
    this.addVolumetricCone({
      apex: new THREE.Vector3(0.05, 2.98, 0.2),
      direction: new THREE.Vector3(0.02, -1, 0.03),
      height: 2.72,
      radiusTop: 0.3,
      radiusBottom: 1.3,
      color: 0xd4ecff,
      intensity: [0.26, 0.17],
      focus: 1.0,
      noiseScale: 1.9,
    });
    this.addVolumetricCone({
      apex: new THREE.Vector3(-0.9, 3.7, -0.5),
      direction: new THREE.Vector3(-MOON_DIRECTION.x, -MOON_DIRECTION.y, -MOON_DIRECTION.z),
      height: 5.9,
      radiusTop: 0.45,
      radiusBottom: 1.35,
      color: 0x8fb4ff,
      intensity: [0.075, 0.05],
      focus: 0.0,
      noiseScale: 0.9,
    });

    // ── LUMIÈRES ──────────────────────────────────────────────────────────
    const hemi = new THREE.HemisphereLight(0x3f5c78, 0x05070a, 0.5);
    scene.add(hemi);

    this.lampTarget = new THREE.Object3D();
    this.lampTarget.position.set(0, 0.9, 0);
    scene.add(this.lampTarget);

    this.mainLight = new THREE.SpotLight(0xe9f5ff, 25, 11, 0.58, 0.7, 1.55);
    this.mainLight.position.set(0.1, 2.96, 0.35);
    this.mainLight.target = this.lampTarget;
    this.mainLight.castShadow = true;
    this.mainLight.shadow.mapSize.set(2048, 2048);
    this.mainLight.shadow.camera.near = 0.5;
    this.mainLight.shadow.camera.far = 8;
    this.mainLight.shadow.bias = -0.0006;
    this.mainLight.shadow.normalBias = 0.03;
    this.mainLight.shadow.radius = 4.5;
    this.mainLight.shadow.blurSamples = 16;
    scene.add(this.mainLight);

    // Clair de lune traversant la verrière (ombres douces VSM)
    this.moonLight = new THREE.DirectionalLight(0xa6c4ff, 0.85);
    this.moonLight.position.copy(MOON_DIRECTION).multiplyScalar(12);
    this.moonLight.target.position.set(0.2, 0.6, 0.3);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(1024, 1024);
    this.moonLight.shadow.camera.near = 1;
    this.moonLight.shadow.camera.far = 26;
    this.moonLight.shadow.camera.left = -5.2;
    this.moonLight.shadow.camera.right = 5.2;
    this.moonLight.shadow.camera.top = 5.2;
    this.moonLight.shadow.camera.bottom = -5.2;
    this.moonLight.shadow.bias = -0.0007;
    this.moonLight.shadow.normalBias = 0.04;
    this.moonLight.shadow.radius = 6.5;
    this.moonLight.shadow.blurSamples = 16;
    scene.add(this.moonLight);
    scene.add(this.moonLight.target);

    // Contre-jour orange (rim light)
    const rim = new THREE.SpotLight(0xff7c3c, 52, 9, 0.75, 0.8, 1.7);
    rim.position.set(2.9, 2.5, -2.9);
    const rimTarget = new THREE.Object3D();
    rimTarget.position.set(0, 1.05, 0);
    scene.add(rimTarget);
    rim.target = rimTarget;
    scene.add(rim);

    // Remplissage bleu froid
    const fill = new THREE.DirectionalLight(0x5b96c8, 0.75);
    fill.position.set(-3, 2.4, 3.2);
    scene.add(fill);

    // Douche lumineuse douce côté caméra (lisibilité du sujet, sans ombre)
    const subjectFill = new THREE.SpotLight(0xcfe4f5, 19, 10, 0.8, 0.9, 1.6);
    subjectFill.position.set(1.8, 1.55, 2.9);
    subjectFill.target = this.lampTarget;
    scene.add(subjectFill);

    // Lueur de la fenêtre d'observation
    const winLight = new THREE.PointLight(0x3a9fd8, 24, 8, 1.8);
    winLight.position.set(-1.2, 2.1, -3.7);
    scene.add(winLight);

    // Lueur orange côté console
    this.flickerLight = new THREE.PointLight(0xff6f3a, 15, 6.5, 1.9);
    this.flickerLight.position.set(3.0, 1.75, -3.3);
    scene.add(this.flickerLight);

    const cyanFill = new THREE.PointLight(0x3fd2ff, 9, 7, 2);
    cyanFill.position.set(-3.4, 2.4, 1.2);
    scene.add(cyanFill);

    // ── POUSSIÈRE EN SUSPENSION ────────────────────────────────────────────
    const dustCount = quality === 'high' ? 170 : 80;
    const positions = new Float32Array(dustCount * 3);
    this.dustBase = new Float32Array(dustCount * 3);
    this.dustSeeds = new Float32Array(dustCount);
    const rand = mulberry32(2027);
    for (let i = 0; i < dustCount; i++) {
      const x = (rand() - 0.5) * 7;
      const y = 0.2 + rand() * 2.9;
      const z = (rand() - 0.5) * 7.5;
      positions[i * 3] = this.dustBase[i * 3] = x;
      positions[i * 3 + 1] = this.dustBase[i * 3 + 1] = y;
      positions[i * 3 + 2] = this.dustBase[i * 3 + 2] = z;
      this.dustSeeds[i] = rand() * Math.PI * 2;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.dust = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        color: 0xbfe6ff,
        size: 0.022,
        map: createGlowTexture([['rgba(255,255,255,0.9)', '0'], ['rgba(255,255,255,0)', '1']]),
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    this.root.add(this.dust);
    void this.clock;
  }

  /** Ciel HDRI procédural : fond visible à travers la verrière + environnement PBR (PMREM). */
  initSky(renderer: THREE.WebGLRenderer): void {
    const sky = createProceduralSky();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(sky);
    pmrem.dispose();
    this.skyTexture = sky;
    this.envTarget = env;
    this.scene.background = sky;
    this.scene.backgroundIntensity = 0.85;
    this.scene.backgroundBlurriness = 0.0;
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.68;
  }

  /** Faisceau lumineux volumétrique : cône additif avec bruit 3D animé et atténuation radiale. */
  private addVolumetricCone(opts: {
    apex: THREE.Vector3;
    direction: THREE.Vector3;
    height: number;
    radiusTop: number;
    radiusBottom: number;
    color: number;
    intensity: [number, number];
    focus: number;
    noiseScale: number;
  }): void {
    const dir = opts.direction.clone().normalize();
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(opts.color) },
        uIntensity: { value: opts.intensity[0] },
        uFocus: { value: opts.focus },
        uNoiseScale: { value: opts.noiseScale },
        uHalfHeight: { value: opts.height * 0.5 },
      },
      vertexShader: /* glsl */ `
        uniform float uHalfHeight;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vAlong;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vAlong = clamp(position.y / uHalfHeight * 0.5 + 0.5, 0.0, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uIntensity;
        uniform float uFocus;
        uniform float uNoiseScale;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vAlong;

        float vh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = vh(i);
          float n100 = vh(i + vec3(1.0, 0.0, 0.0));
          float n010 = vh(i + vec3(0.0, 1.0, 0.0));
          float n110 = vh(i + vec3(1.0, 1.0, 0.0));
          float n001 = vh(i + vec3(0.0, 0.0, 1.0));
          float n101 = vh(i + vec3(1.0, 0.0, 1.0));
          float n011 = vh(i + vec3(0.0, 1.0, 1.0));
          float n111 = vh(i + vec3(1.0, 1.0, 1.0));
          return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
                     mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
        }
        float fbm3(vec3 p) {
          float s = 0.0;
          float a = 0.55;
          for (int i = 0; i < 3; i++) { s += vn(p) * a; p = p * 2.03 + vec3(7.1, 3.7, 5.3); a *= 0.5; }
          return s;
        }
        void main() {
          vec3 V = normalize(cameraPosition - vWorldPos);
          float facing = abs(dot(normalize(vNormalW), V));
          float edge = pow(facing, 1.7);
          float along = smoothstep(0.0, 0.2, vAlong) * smoothstep(1.0, 0.82, vAlong);
          float fall = mix(along, pow(vAlong, 1.35) * smoothstep(0.0, 0.2, vAlong), uFocus);
          vec3 np = vec3(vWorldPos.xz * uNoiseScale, vWorldPos.y * uNoiseScale * 0.75 - uTime * 0.11);
          float n = fbm3(np);
          float rays = 0.72 + 0.28 * vn(vec3(atan(vWorldPos.z - 0.2, vWorldPos.x) * 3.2, vWorldPos.y * 0.6 + uTime * 0.05, 1.7));
          float alpha = uIntensity * edge * fall * rays * (0.5 + 0.75 * n);
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(uColor * (0.8 + 0.3 * n), clamp(alpha, 0.0, 0.55));
        }
      `,
    });
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(opts.radiusTop, opts.radiusBottom, opts.height, 56, 10, true), mat);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    mesh.position.copy(opts.apex).addScaledVector(dir, opts.height * 0.5);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    this.root.add(mesh);
    this.volumetricMats.push({ mat, high: opts.intensity[0], mobile: opts.intensity[1] });
  }

  setQuality(quality: QualityLevel): void {
    const size = quality === 'high' ? 2048 : 1024;
    if (this.mainLight.shadow.mapSize.x !== size) {
      this.mainLight.shadow.mapSize.set(size, size);
      this.mainLight.shadow.map?.dispose();
      this.mainLight.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    this.mainLight.shadow.radius = quality === 'high' ? 4.5 : 3.2;
    this.mainLight.shadow.blurSamples = quality === 'high' ? 16 : 8;
    const moonSize = quality === 'high' ? 1024 : 512;
    if (this.moonLight.shadow.mapSize.x !== moonSize) {
      this.moonLight.shadow.mapSize.set(moonSize, moonSize);
      this.moonLight.shadow.map?.dispose();
      this.moonLight.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    this.moonLight.shadow.radius = quality === 'high' ? 6.5 : 4.5;
    this.moonLight.shadow.blurSamples = quality === 'high' ? 16 : 8;
    for (const v of this.volumetricMats) v.mat.uniforms.uIntensity.value = quality === 'high' ? v.high : v.mobile;
    const dustAttr = this.dust.geometry.getAttribute('position') as THREE.BufferAttribute;
    const count = quality === 'high' ? this.dustBase.length / 3 : Math.floor(this.dustBase.length / 3 / 2);
    this.dust.geometry.setDrawRange(0, count);
    void dustAttr;
  }

  update(dt: number): void {
    this.elapsed += dt;
    // Scintillement très léger du néon / moniteur
    const flick = 0.86 + 0.1 * Math.sin(this.elapsed * 7.3) + (Math.sin(this.elapsed * 31.7) > 0.94 ? -0.35 : 0);
    this.flickerLight.intensity = 15 * Math.max(0.35, flick);
    this.cyanNeonMat.color.setRGB(0.5 * flick + 0.08, 0.86 * flick + 0.06, 1.0);
    for (const v of this.volumetricMats) v.mat.uniforms.uTime.value = this.elapsed;

    // Dérive des particules de poussière
    const pos = this.dust.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const t = this.elapsed;
    for (let i = 0; i < arr.length / 3; i++) {
      const s = this.dustSeeds[i];
      arr[i * 3] = this.dustBase[i * 3] + Math.sin(t * 0.17 + s) * 0.25;
      arr[i * 3 + 1] = this.dustBase[i * 3 + 1] + Math.sin(t * 0.23 + s * 1.7) * 0.18;
      arr[i * 3 + 2] = this.dustBase[i * 3 + 2] + Math.cos(t * 0.13 + s * 0.6) * 0.25;
    }
    pos.needsUpdate = true;
  }

  dispose(): void {
    this.skyTexture?.dispose();
    this.envTarget?.dispose();
    this.reflection.target.dispose();
  }
}
