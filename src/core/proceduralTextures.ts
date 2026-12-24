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
