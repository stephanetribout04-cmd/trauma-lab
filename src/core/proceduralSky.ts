import * as THREE from 'three';
import { createFbm2D, createValueNoise, mulberry32 } from './proceduralTextures';

/** Direction (normalisée) de la lune : sert au ciel ET à la lumière directionnelle. */
export const MOON_DIRECTION = new THREE.Vector3(-0.34, 0.66, -0.67).normalize();

/**
 * Ciel HDRI procédural (nuit d'orage) : carte équirectangulaire en virgule flottante
 * (HalfFloat, valeurs linéaires > 1 pour la lune et les éclairs de nuages).
 * Aucun fichier externe : tout est calculé par bruit fractal.
 */
export function createProceduralSky(seed = 3131, width = 768, height = 384): THREE.DataTexture {
  const data = new Uint16Array(width * height * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;

  // Nuages : deux couches de bruit projetées sur la voûte (sans couture au méridien)
  const cloudLow = createFbm2D(seed, 5, 4);
  const cloudHigh = createFbm2D(seed + 91, 11, 3);
  const streak = createValueNoise(seed + 407, 16);
  const rand = mulberry32(seed + 17);
  const stars: { x: number; y: number; b: number }[] = [];
  for (let i = 0; i < 260; i++) stars.push({ x: rand(), y: rand(), b: 0.4 + rand() * 1.6 });

  const moon = MOON_DIRECTION;
  // Azimut de la lueur urbaine à l'horizon (orage orange)
  const glowAz = 0.62;
  const glowX = Math.sin(glowAz);
  const glowZ = Math.cos(glowAz);

  for (let y = 0; y < height; y++) {
    const fy = (y + 0.5) / height;
    const elev = (fy - 0.5) * Math.PI; // -π/2 (nadir) … +π/2 (zénith)
    const sy = Math.sin(elev);
    const cy = Math.cos(elev);
    const up = Math.max(0, sy);

    for (let x = 0; x < width; x++) {
      const fx = (x + 0.5) / width;
      const az = (fx - 0.5) * Math.PI * 2;
      const dx = cy * Math.sin(az);
      const dz = cy * Math.cos(az);
      const dy = sy;

      // Dégradé de fond : nuit froide, plus clair vers l'horizon
      const horizon = Math.pow(1 - Math.min(1, Math.abs(dy)), 3.2);
      let r = 0.012 + horizon * 0.05 + up * 0.008;
      let g = 0.02 + horizon * 0.075 + up * 0.014;
      let b = 0.045 + horizon * 0.125 + up * 0.032;

      if (dy > -0.02) {
        // Lueur d'orage orange à l'horizon
        const hLen = Math.hypot(dx, dz) || 1;
        const toward = Math.max(0, (dx / hLen) * glowX + (dz / hLen) * glowZ);
        const glow = Math.pow(toward, 5) * Math.exp(-Math.max(0, dy) * 5.5);
        r += glow * 0.95;
        g += glow * 0.34;
        b += glow * 0.1;
        // Éclair lointain dans les nuages
        const flash = Math.pow(toward, 14) * Math.exp(-Math.max(0, dy - 0.18) * 3.0) * (0.55 + 0.45 * Math.sin(az * 9.0 + seed));
        r += Math.max(0, flash) * 0.16;
        g += Math.max(0, flash) * 0.2;
        b += Math.max(0, flash) * 0.34;

        // Voûte nuageuse (projection stéréographique du dessus)
        const inv = 1 / Math.max(0.16, dy + 0.22);
        const px = (dx * inv) * 0.42 + 0.5;
        const pz = (dz * inv) * 0.42 + 0.5;
        const low = cloudLow(px % 1, pz % 1);
        const high = cloudHigh((px * 2.1) % 1, (pz * 2.1) % 1);
        const bands = streak((az * 3.2) % 1, (fy * 5.0) % 1);
        const density = THREE.MathUtils.smoothstep(low * 0.72 + high * 0.28 + bands * 0.1, 0.44, 0.7);
        const cover = THREE.MathUtils.smoothstep(dy, 0.0, 0.16);
        const cloudAmt = density * cover;

        // Nuages éclairés par la lune (bord argenté) et par l'orage (dessous cuivré)
        const moonDot = Math.max(0, dx * moon.x + dy * moon.y + dz * moon.z);
        const silver = Math.pow(moonDot, 6) * (0.35 + 0.65 * high);
        const under = glow * 0.9 * (1 - high);
        let cr = 0.022 + silver * 0.42 + under * 0.55;
        let cg = 0.028 + silver * 0.5 + under * 0.2;
        let cb = 0.044 + silver * 0.66 + under * 0.06;
        // Contraste interne des nuages
        const shade = 0.55 + 0.45 * THREE.MathUtils.smoothstep(low, 0.42, 0.78);
        cr *= shade;
        cg *= shade;
        cb *= shade;
        r = r * (1 - cloudAmt) + cr * cloudAmt;
        g = g * (1 - cloudAmt) + cg * cloudAmt;
        b = b * (1 - cloudAmt) + cb * cloudAmt;

        // Étoiles (visibles dans les trouées)
        if (dy > 0.08) {
          const su = fx * 190;
          const sv = fy * 190;
          const sx = Math.floor(su);
          const syv = Math.floor(sv);
          const h = Math.abs(Math.sin(sx * 12.9898 + syv * 78.233) * 43758.5453) % 1;
          if (h > 0.988) {
            const tw = Math.abs(Math.sin(sx * 3.7 + syv * 9.1) * 43758.5453) % 1;
            const star = Math.pow(Math.max(0, 1 - Math.hypot(su - sx - 0.5, sv - syv - 0.5) * 1.9), 4) * (0.5 + tw * 2.2);
            const vis = (1 - cloudAmt) * cover * Math.pow(dy, 0.6);
            r += star * vis * 0.8;
            g += star * vis * 0.9;
            b += star * vis * 1.1;
          }
        }

        // Disque lunaire + halo glacé
        const md = Math.min(1, Math.acos(Math.max(-1, Math.min(1, dx * moon.x + dy * moon.y + dz * moon.z))));
        const disc = 1 - THREE.MathUtils.smoothstep(md, 0.036, 0.048);
        const halo = Math.exp(-md * 7.5) * 0.5 + Math.exp(-md * 22) * 0.8;
        const moonVis = 1 - cloudAmt * 0.72;
        r += (disc * 3.1 + halo * 0.3) * moonVis;
        g += (disc * 3.5 + halo * 0.42) * moonVis;
        b += (disc * 4.2 + halo * 0.62) * moonVis;
      } else {
        // Sous l'horizon : sol urbain sombre et brumeux
        const ground = THREE.MathUtils.smoothstep(-dy, 0.0, 0.35);
        r = r * (1 - ground) + 0.008 * ground;
        g = g * (1 - ground) + 0.012 * ground;
        b = b * (1 - ground) + 0.018 * ground;
      }

      const i = (y * width + x) * 4;
      data[i] = toHalf(Math.min(6, Math.max(0, r)));
      data[i + 1] = toHalf(Math.min(6, Math.max(0, g)));
      data[i + 2] = toHalf(Math.min(6, Math.max(0, b)));
      data[i + 3] = toHalf(1);
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.name = 'ProceduralSkyHDRI';
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
