import * as THREE from 'three';

/** Générateur pseudo-aléatoire déterministe (mêmes textures à chaque lancement). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

export function canvasTexture(
  canvas: HTMLCanvasElement,
  options: { srgb?: boolean; repeat?: [number, number]; anisotropy?: number } = {},
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (options.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
  if (options.repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(options.repeat[0], options.repeat[1]);
  }
  tex.anisotropy = options.anisotropy ?? 4;
  tex.needsUpdate = true;
  return tex;
}

/** Peau de mannequin médical : pores, taches, capillaires et micro-relief. */
export function createSkinTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = mulberry32(707);
  const [color, cctx] = makeCanvas(size, size);
  const [rough, rctx] = makeCanvas(size, size);
  const [normal, nctx] = makeCanvas(size, size);

  cctx.fillStyle = '#b49b88';
  cctx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#8a8a8a';
  rctx.fillRect(0, 0, size, size);
  nctx.fillStyle = '#8080ff';
  nctx.fillRect(0, 0, size, size);

  // Grandes variations de teinte (peau désaturée de sujet de laboratoire)
  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 25 + rand() * 85;
    const g = cctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rand() > 0.48;
    g.addColorStop(0, dark ? 'rgba(86,64,52,0.15)' : 'rgba(214,190,168,0.14)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cctx.fillStyle = g;
    cctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Porosite fine
  const cimg = cctx.getImageData(0, 0, size, size);
  const rimg = rctx.getImageData(0, 0, size, size);
  const nimg = nctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const n = (rand() - 0.5) * 20;
      const pore = rand() > 0.986 ? -28 : 0;
      cimg.data[i] = Math.max(0, Math.min(255, cimg.data[i] + n + pore));
      cimg.data[i + 1] = Math.max(0, Math.min(255, cimg.data[i + 1] + n * 0.85 + pore));
      cimg.data[i + 2] = Math.max(0, Math.min(255, cimg.data[i + 2] + n * 0.75 + pore));
      const ro = 128 + (rand() - 0.5) * 70 + (pore ? 60 : 0);
      rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = ro;
      const nx = (rand() - 0.5) * 46;
      const ny = (rand() - 0.5) * 46;
      nimg.data[i] = 128 + nx;
      nimg.data[i + 1] = 128 + ny;
    }
  }
  cctx.putImageData(cimg, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  nctx.putImageData(nimg, 0, 0);

  // Capillaires / veines subtiles
  for (let i = 0; i < 26; i++) {
    let x = rand() * size;
    let y = rand() * size;
    cctx.beginPath();
    cctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += (rand() - 0.5) * 34;
      y += (rand() - 0.5) * 34;
      cctx.lineTo(x, y);
    }
    cctx.strokeStyle = i % 3 === 0 ? 'rgba(92,88,122,0.16)' : 'rgba(120,48,42,0.13)';
    cctx.lineWidth = 0.7 + rand() * 1.3;
    cctx.stroke();
  }

  return {
    map: canvasTexture(color, { repeat: [2, 2] }),
    roughnessMap: canvasTexture(rough, { srgb: false, repeat: [2, 2] }),
    normalMap: canvasTexture(normal, { srgb: false, repeat: [2, 2] }),
  };
}

/** Béton sombre de la salle d'essai, avec joints, taches et fissures. */
export function createConcreteTexture(options: {
  base?: string;
  tiles?: number;
  seed?: number;
  repeat?: [number, number];
} = {}): THREE.CanvasTexture {
  const { base = '#1b2228', tiles = 4, seed = 42, repeat = [2, 2] } = options;
  const size = 1024;
  const rand = mulberry32(seed);
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Taches de béton
  for (let i = 0; i < 520; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 8 + rand() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const light = rand() > 0.55;
    g.addColorStop(0, light ? 'rgba(130,150,165,0.055)' : 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Bruit de granulat
  for (let i = 0; i < 14000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(200,215,225,0.035)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
  }

  // Fissures
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  for (let c = 0; c < 7; c++) {
    let x = rand() * size;
    let y = rand() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 5 + Math.floor(rand() * 8);
    for (let s = 0; s < segs; s++) {
      x += (rand() - 0.5) * 80;
      y += (rand() - 0.5) * 80;
      ctx.lineTo(x, y);
    }
    ctx.lineWidth = 0.7 + rand() * 1.1;
    ctx.stroke();
  }

  // Joints de dalles
  const step = size / tiles;
  for (let i = 0; i <= tiles; i++) {
    const p = Math.min(size - 2, i * step);
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(p - 3, 0, 6, size);
    ctx.fillRect(0, p - 3, size, 6);
    ctx.fillStyle = 'rgba(150,170,185,0.11)';
    ctx.fillRect(p + 3, 0, 1.5, size);
    ctx.fillRect(0, p + 3, size, 1.5);
  }

  return canvasTexture(canvas, { repeat });
}

/* ──────────────────────────────────────────────────────────────────────────
 *  BRUIT PROCÉDURAL
 * ────────────────────────────────────────────────────────────────────────── */

/** Bruit de valeur 2D tuilable (grille périodique `period` × `period`). */
export function createValueNoise(seed: number, period: number): (x: number, y: number) => number {
  const rand = mulberry32(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  return (x: number, y: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % period) + period) % period;
    const y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const a = grid[y0 * period + x0];
    const b = grid[y0 * period + x1];
    const c = grid[y1 * period + x0];
    const d = grid[y1 * period + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

/** Bruit fractal tuilable (fbm) normalisé de 0 à 1 ; `u` et `v` dans [0, 1[. */
export function createFbm2D(seed: number, basePeriod: number, octaves: number): (u: number, v: number) => number {
  const layers: ((x: number, y: number) => number)[] = [];
  const amps: number[] = [];
  const periods: number[] = [];
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const p = basePeriod << o;
    layers.push(createValueNoise(seed + o * 1013, p));
    amps.push(amp);
    periods.push(p);
    norm += amp;
    amp *= 0.5;
  }
  return (u: number, v: number): number => {
    let sum = 0;
    for (let o = 0; o < layers.length; o++) sum += layers[o](u * periods[o], v * periods[o]) * amps[o];
    return sum / norm;
  };
}

export interface ConcreteMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
}

/**
 * Béton complet généré depuis un champ de hauteur fbm :
 * carte de couleur, carte de relief (normale), rugosité (flaques plus lisses) et occlusion ambiante.
 */
export function createConcreteMaps(options: {
  base?: string;
  tiles?: number;
  seed?: number;
  repeat?: [number, number];
  wetness?: number;
  relief?: number;
} = {}): ConcreteMaps {
  const { base = '#1b2228', tiles = 4, seed = 42, repeat = [2, 2], wetness = 0.55, relief = 1.0 } = options;
  const size = 512;
  const rand = mulberry32(seed + 5);

  // Fissures et joints (masque dessiné au canvas, puis lu en niveaux de gris)
  const [maskCanvas, mctx] = makeCanvas(size, size);
  mctx.fillStyle = '#000';
  mctx.fillRect(0, 0, size, size);
  const step = size / tiles;
  mctx.fillStyle = '#fff';
  for (let i = 0; i <= tiles; i++) {
    const p = Math.min(size - 3, Math.round(i * step));
    mctx.fillRect(p - 3, 0, 6, size);
    mctx.fillRect(0, p - 3, size, 6);
  }
  mctx.strokeStyle = 'rgba(255,255,255,0.85)';
  mctx.lineCap = 'round';
  for (let c = 0; c < 9; c++) {
    let x = rand() * size;
    let y = rand() * size;
    mctx.beginPath();
    mctx.moveTo(x, y);
    const segs = 5 + Math.floor(rand() * 9);
    for (let s = 0; s < segs; s++) {
      x += (rand() - 0.5) * 90;
      y += (rand() - 0.5) * 90;
      mctx.lineTo(x, y);
    }
    mctx.lineWidth = 0.8 + rand() * 1.6;
    mctx.stroke();
  }
  const maskData = mctx.getImageData(0, 0, size, size).data;

  const fbmLow = createFbm2D(seed, 4, 4);
  const fbmStain = createFbm2D(seed + 131, 7, 3);
  const fbmPuddle = createFbm2D(seed + 733, 3, 3);
  const grain = createValueNoise(seed + 977, 96);
  const n = size * size;
  const height = new Float32Array(n);
  const mask = new Float32Array(n);
  const wet = new Float32Array(n);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      const m = maskData[i * 4] / 255;
      mask[i] = m;
      const micro = grain(u * 24, v * 24) - 0.5; // bruit fin tuilé (24 cellules sur la texture)
      height[i] = Math.max(0, Math.min(1, 0.5 + (fbmLow(u, v) - 0.5) * 0.85 + micro * 0.22 - m * 0.5));
      const p = fbmPuddle(u, v);
      wet[i] = Math.min(1, Math.max(0, (p - (0.64 - wetness * 0.22)) / 0.16));
    }
  }

  // Hauteur floutée (3×3) pour extraire les creux → occlusion ambiante
  const blurH = new Float32Array(n);
  const at = (x: number, y: number): number => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += at(x + dx, y + dy);
      blurH[y * size + x] = s / 9;
    }
  }

  const baseRgb = [1, 3, 5].map((k) => parseInt(base.slice(k, k + 2), 16));
  const [colorCanvas, cctx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [normalCanvas, nctx] = makeCanvas(size, size);
  const [aoCanvas, actx] = makeCanvas(size, size);
  const cimg = cctx.createImageData(size, size);
  const rimg = rctx.createImageData(size, size);
  const nimg = nctx.createImageData(size, size);
  const aimg = actx.createImageData(size, size);
  const aoRaw = new Float32Array(n);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      const h = height[i];
      const stain = fbmStain(u, v);
      const w = wet[i] * wetness;

      // Couleur : béton teinté par la hauteur, les taches et l'humidité
      let lum = 0.8 + (h - 0.5) * 0.8 + (stain - 0.5) * 0.32 + (grain(u * 40, v * 40) - 0.5) * 0.08;
      lum *= 1 - mask[i] * 0.52;
      lum *= 1 - w * 0.42;
      const o = i * 4;
      cimg.data[o] = Math.max(0, Math.min(255, baseRgb[0] * lum + (stain - 0.5) * 10));
      cimg.data[o + 1] = Math.max(0, Math.min(255, baseRgb[1] * lum + (stain - 0.5) * 8));
      cimg.data[o + 2] = Math.max(0, Math.min(255, baseRgb[2] * lum + (stain - 0.5) * 5));
      cimg.data[o + 3] = 255;

      // Rugosité : surface lisse dans les flaques et sur les dalles usées
      const ro = Math.max(0.1, Math.min(0.97, 0.85 - (h - 0.5) * 0.3 - w * 0.66 - (grain(u * 64, v * 64) - 0.5) * 0.08));
      const rb = Math.round(ro * 255);
      rimg.data[o] = rb;
      rimg.data[o + 1] = rb;
      rimg.data[o + 2] = rb;
      rimg.data[o + 3] = 255;

      // Relief : normale issue du gradient de hauteur (Sobel)
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) * 0.25;
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) * 0.25;
      const k = 3.4 * relief;
      let nx = -dx * k;
      let ny = dy * k;
      const invLen = 1 / Math.hypot(nx, ny, 1);
      nx *= invLen;
      ny *= invLen;
      nimg.data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      nimg.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nimg.data[o + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nimg.data[o + 3] = 255;

      // Occlusion ambiante : creux, fissures et joints assombris
      aoRaw[i] = Math.max(0.32, Math.min(1, 1 - (blurH[i] - h) * 3.6 - mask[i] * 0.34));
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += aoRaw[((y + dy + size) % size) * size + ((x + dx + size) % size)];
      const av = Math.round(Math.max(0, Math.min(1, s / 9)) * 255);
      const o = i * 4;
      aimg.data[o] = av;
      aimg.data[o + 1] = av;
      aimg.data[o + 2] = av;
      aimg.data[o + 3] = 255;
    }
  }
  cctx.putImageData(cimg, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  nctx.putImageData(nimg, 0, 0);
  actx.putImageData(aimg, 0, 0);

  return {
    map: canvasTexture(colorCanvas, { repeat, anisotropy: 8 }),
    normalMap: canvasTexture(normalCanvas, { srgb: false, repeat, anisotropy: 8 }),
    roughnessMap: canvasTexture(roughCanvas, { srgb: false, repeat, anisotropy: 8 }),
    aoMap: canvasTexture(aoCanvas, { srgb: false, repeat, anisotropy: 8 }),
  };
}

/** Bandes de danger jaune / noir. */
export function createHazardTexture(repeatX = 4): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#d9a51c';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#0c0e10';
  for (let x = -64; x < 320; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 32, 64);
    ctx.lineTo(x + 78, 0);
    ctx.lineTo(x + 46, 0);
    ctx.closePath();
    ctx.fill();
  }
  // Usure
  const rand = mulberry32(11);
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = `rgba(10,10,10,${0.08 + rand() * 0.2})`;
    ctx.fillRect(rand() * 256, rand() * 64, 2 + rand() * 12, 1 + rand() * 3);
  }
  return canvasTexture(canvas, { repeat: [repeatX, 1] });
}

/** Halo radial doux (poussière, étincelles, sang). */
export function createGlowTexture(colorStops: [string, string][] = [['rgba(255,255,255,1)', '0'], ['rgba(255,255,255,0)', '1']]): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  colorStops.forEach(([color, stop]) => g.addColorStop(Number(stop), color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return canvasTexture(canvas);
}

/** Texte technique sur fond transparent, pour les écrans / panneaux. */
export function createLabelTexture(
  lines: { text: string; size: number; color: string; weight?: number; font?: string }[],
  width = 512,
  height = 256,
  background = '#050a0d',
  options: { align?: CanvasTextAlign; padding?: number; scanlines?: boolean; border?: string } = {},
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(width, height);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  if (options.scanlines) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 0; y < height; y += 4) ctx.fillRect(0, y, width, 1.5);
  }
  if (options.border) {
    ctx.strokeStyle = options.border;
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, width - 8, height - 8);
  }
  const pad = options.padding ?? 22;
  let y = pad;
  for (const line of lines) {
    ctx.font = `${line.weight ?? 600} ${line.size}px "${line.font ?? 'Barlow Condensed'}", "Arial Narrow", sans-serif`;
    ctx.fillStyle = line.color;
    ctx.textAlign = options.align ?? 'left';
    ctx.textBaseline = 'top';
    const x = options.align === 'center' ? width / 2 : options.align === 'right' ? width - pad : pad;
    ctx.fillText(line.text, x, y);
    y += line.size * 1.12;
  }
  const tex = canvasTexture(canvas);
  tex.anisotropy = 8;
  return tex;
}
