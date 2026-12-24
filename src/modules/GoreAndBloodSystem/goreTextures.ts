import * as THREE from 'three';
import { canvasTexture, makeCanvas, mulberry32 } from '../../core/proceduralTextures';

export interface GoreTextures {
  bruise: THREE.CanvasTexture;
  cut: THREE.CanvasTexture;
  gunshotEntry: THREE.CanvasTexture;
  gunshotExit: THREE.CanvasTexture;
  openFracture: THREE.CanvasTexture;
  streak: THREE.CanvasTexture;
  puddles: THREE.CanvasTexture[];
}

function blobPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, radii: number[], steps = 48): void {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const t = (i / steps) * radii.length;
    const i0 = Math.floor(t) % radii.length;
    const i1 = (i0 + 1) % radii.length;
    const f = t - Math.floor(t);
    const r = radii[i0] * (1 - f) + radii[i1] * f;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function makeBruise(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const rand = mulberry32(31);
  const g = ctx.createRadialGradient(64, 64, 3, 64, 64, 60);
  g.addColorStop(0, 'rgba(48,14,38,0.95)');
  g.addColorStop(0.32, 'rgba(80,22,48,0.9)');
  g.addColorStop(0.58, 'rgba(118,35,42,0.68)');
  g.addColorStop(0.8, 'rgba(138,58,52,0.3)');
  g.addColorStop(1, 'rgba(120,40,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2;
    const r = rand() * 42;
    const x = 64 + Math.cos(a) * r;
    const y = 64 + Math.sin(a) * r;
    const rr = 4 + rand() * 12;
    const gg = ctx.createRadialGradient(x, y, 0, x, y, rr);
    gg.addColorStop(0, rand() > 0.5 ? 'rgba(30,8,32,0.42)' : 'rgba(150,36,44,0.34)');
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  return canvasTexture(c);
}

function makeCut(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  const rand = mulberry32(57);
  const top: [number, number][] = [];
  const bot: [number, number][] = [];
  const segs = 26;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = 8 + t * 240;
    const env = Math.pow(Math.sin(Math.PI * t), 0.62);
    const cy = 64 + Math.sin(t * 6.3) * 2.5;
    const hw = env * (22 + rand() * 8);
    top.push([x, cy - hw - (rand() - 0.5) * 5]);
    bot.push([x, cy + hw + (rand() - 0.5) * 5]);
  }
  // Lèvres de la plaie
  ctx.beginPath();
  top.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  for (let i = segs; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, 30, 0, 98);
  g.addColorStop(0, 'rgba(199,104,86,0.75)');
  g.addColorStop(0.16, 'rgba(142,24,26,0.96)');
  g.addColorStop(0.5, 'rgba(34,2,5,1)');
  g.addColorStop(0.84, 'rgba(128,18,22,0.95)');
  g.addColorStop(1, 'rgba(176,80,68,0.6)');
  ctx.fillStyle = g;
  ctx.fill();

  // Ligne de coupe béante
  ctx.beginPath();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = 12 + t * 232;
    const env = Math.pow(Math.sin(Math.PI * t), 0.5);
    const y = 64 + Math.sin(t * 19) * 2.2 * env;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(8,0,1,0.95)';
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(235,72,56,0.6)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Éclats de peau / gouttelettes
  for (let i = 0; i < 14; i++) {
    const x = 20 + rand() * 216;
    const y = 64 + (rand() > 0.5 ? 1 : -1) * (20 + rand() * 26);
    ctx.fillStyle = `rgba(112,10,16,${0.35 + rand() * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 1.4 + rand() * 2.4, 1 + rand() * 1.8, rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

function makeEntry(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const rand = mulberry32(73);
  // Anneau d'abrasion
  const ring = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  ring.addColorStop(0, 'rgba(130,22,24,0.98)');
  ring.addColorStop(0.3, 'rgba(90,12,18,0.96)');
  ring.addColorStop(0.48, 'rgba(112,38,34,0.78)');
  ring.addColorStop(0.72, 'rgba(112,48,42,0.34)');
  ring.addColorStop(1, 'rgba(90,30,30,0)');
  ctx.fillStyle = ring;
  ctx.fillRect(0, 0, 128, 128);
  // Creux central
  const hole = ctx.createRadialGradient(64, 64, 1, 64, 64, 25);
  hole.addColorStop(0, 'rgba(3,0,1,1)');
  hole.addColorStop(0.67, 'rgba(16,0,2,1)');
  hole.addColorStop(0.9, 'rgba(70,4,9,0.98)');
  hole.addColorStop(1, 'rgba(88,8,12,0.4)');
  ctx.fillStyle = hole;
  ctx.beginPath();
  ctx.arc(64, 64, 25, 0, Math.PI * 2);
  ctx.fill();
  // Fissures rayonnantes
  ctx.strokeStyle = 'rgba(38,2,5,0.8)';
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + rand() * 0.4;
    const r0 = 20 + rand() * 4;
    const r1 = 36 + rand() * 20;
    ctx.lineWidth = 1 + rand() * 1.6;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * r0, 64 + Math.sin(a) * r0);
    ctx.lineTo(64 + Math.cos(a + 0.1) * ((r0 + r1) / 2), 64 + Math.sin(a + 0.1) * ((r0 + r1) / 2));
    ctx.lineTo(64 + Math.cos(a) * r1, 64 + Math.sin(a) * r1);
    ctx.stroke();
  }
  for (let i = 0; i < 18; i++) {
    const a = rand() * Math.PI * 2;
    const r = 35 + rand() * 25;
    ctx.fillStyle = `rgba(96,12,16,${0.3 + rand() * 0.4})`;
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 1 + rand() * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

function makeExit(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  const rand = mulberry32(91);
  const lobes: number[] = [];
  for (let i = 0; i < 24; i++) lobes.push(84 + Math.sin(i * 2.1) * 14 + rand() * 24);
  // Lambeaux de peau
  ctx.save();
  blobPath(ctx, 128, 128, lobes.map((r) => r + 8));
  const rim = ctx.createRadialGradient(128, 128, 55, 128, 128, 128);
  rim.addColorStop(0, 'rgba(130,30,26,0.95)');
  rim.addColorStop(0.6, 'rgba(190,110,92,0.8)');
  rim.addColorStop(1, 'rgba(170,90,75,0.25)');
  ctx.fillStyle = rim;
  ctx.fill();
  ctx.restore();
  // Tissu mou / muscle
  blobPath(ctx, 128, 128, lobes.slice(0, 20).map((r) => r * 0.8));
  const deep = ctx.createRadialGradient(120, 122, 10, 128, 128, 108);
  deep.addColorStop(0, 'rgba(6,0,1,1)');
  deep.addColorStop(0.34, 'rgba(38,1,4,1)');
  deep.addColorStop(0.7, 'rgba(112,10,16,0.98)');
  deep.addColorStop(1, 'rgba(142,46,38,0.85)');
  ctx.fillStyle = deep;
  ctx.fill();
  // Fibres musculaires
  ctx.strokeStyle = 'rgba(220,70,58,0.28)';
  for (let i = 0; i < 12; i++) {
    const a = rand() * Math.PI * 2;
    const r0 = 34 + rand() * 24;
    ctx.lineWidth = 1 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
    ctx.lineTo(128 + Math.cos(a + 0.15) * (r0 + 36), 128 + Math.sin(a + 0.15) * (r0 + 36));
    ctx.stroke();
  }
  // Caillots
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = 'rgba(4,0,1,0.85)';
    ctx.beginPath();
    ctx.ellipse(128 + (rand() - 0.5) * 70, 128 + (rand() - 0.5) * 70, 5 + rand() * 12, 3 + rand() * 8, rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Gouttes projetées
  for (let i = 0; i < 28; i++) {
    const a = rand() * Math.PI * 2;
    const r = 104 + rand() * 18;
    ctx.fillStyle = `rgba(100,8,14,${0.35 + rand() * 0.45})`;
    ctx.beginPath();
    ctx.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 1.2 + rand() * 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

function makeOpenFracture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  const rand = mulberry32(113);
  const lobes: number[] = [];
  for (let i = 0; i < 22; i++) lobes.push(78 + Math.sin(i * 1.7) * 16 + rand() * 28);
  // Bord de peau déchirée
  blobPath(ctx, 128, 128, lobes.map((r) => r + 12));
  const skin = ctx.createRadialGradient(128, 128, 50, 128, 128, 122);
  skin.addColorStop(0, 'rgba(160,40,34,0.98)');
  skin.addColorStop(0.62, 'rgba(206,140,112,0.92)');
  skin.addColorStop(0.88, 'rgba(214,168,144,0.75)');
  skin.addColorStop(1, 'rgba(200,150,130,0.15)');
  ctx.fillStyle = skin;
  ctx.fill();
  // Graisse sous-cutanée
  blobPath(ctx, 128, 128, lobes.map((r) => r + 4), 40);
  const fat = ctx.createRadialGradient(128, 128, 40, 128, 128, 112);
  fat.addColorStop(0, 'rgba(120,14,18,1)');
  fat.addColorStop(0.58, 'rgba(196,142,86,0.95)');
  fat.addColorStop(0.85, 'rgba(212,164,106,0.8)');
  fat.addColorStop(1, 'rgba(180,120,70,0.2)');
  ctx.fillStyle = fat;
  ctx.fill();
  // Muscle à vif
  blobPath(ctx, 128, 128, lobes.slice(0, 20).map((r) => r * 0.74), 40);
  const muscle = ctx.createRadialGradient(122, 124, 12, 128, 128, 96);
  muscle.addColorStop(0, 'rgba(10,0,1,1)');
  muscle.addColorStop(0.3, 'rgba(46,2,5,1)');
  muscle.addColorStop(0.66, 'rgba(136,14,18,0.99)');
  muscle.addColorStop(0.9, 'rgba(170,48,38,0.92)');
  muscle.addColorStop(1, 'rgba(120,24,22,0.4)');
  ctx.fillStyle = muscle;
  ctx.fill();
  // Déchirures rayonnantes
  ctx.strokeStyle = 'rgba(30,1,3,0.75)';
  for (let i = 0; i < 16; i++) {
    const a = rand() * Math.PI * 2;
    const r0 = 36 + rand() * 20;
    ctx.lineWidth = 1.2 + rand() * 1.8;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
    ctx.lineTo(128 + Math.cos(a + 0.12) * (r0 + 32), 128 + Math.sin(a + 0.12) * (r0 + 32));
    ctx.stroke();
  }
  // Caillots et sang
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = 'rgba(5,0,1,0.85)';
    ctx.beginPath();
    ctx.ellipse(128 + (rand() - 0.5) * 64, 128 + (rand() - 0.5) * 64, 4 + rand() * 10, 3 + rand() * 7, rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

function makeStreak(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(64, 256);
  const rand = mulberry32(131);
  const steps = 32;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = t * 250;
    const base = 9 + Math.sin(t * Math.PI) * 4 + Math.pow(t, 2) * 3;
    const wob = Math.sin(t * 10) * 3 + (rand() - 0.5) * 2.2;
    left.push([32 + wob - base * (1 - t * 0.65), y]);
    right.push([32 + wob + base * (1 - t * 0.65), y]);
  }
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(96,6,12,0.97)');
  g.addColorStop(0.45, 'rgba(112,10,15,0.86)');
  g.addColorStop(0.8, 'rgba(84,5,11,0.55)');
  g.addColorStop(1, 'rgba(70,4,9,0)');
  ctx.beginPath();
  left.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  // Reflet visqueux
  const hl = ctx.createLinearGradient(0, 0, 0, 190);
  hl.addColorStop(0, 'rgba(255,120,100,0.34)');
  hl.addColorStop(1, 'rgba(255,120,100,0)');
  ctx.strokeStyle = hl;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(28, 3);
  for (let i = 1; i <= 18; i++) {
    const t = i / 20;
    ctx.lineTo(28 + Math.sin(t * 8.5) * 3.2, t * 200);
  }
  ctx.stroke();
  // Petites gouttes le long de la traînée
  for (let i = 0; i < 9; i++) {
    const y = 30 + rand() * 200;
    const x = 32 + (rand() - 0.5) * 24;
    ctx.fillStyle = `rgba(92,6,12,${0.3 + rand() * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 1.3 + rand() * 2.2, 2.5 + rand() * 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

function makePuddle(seed: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  const rand = mulberry32(seed);
  const lobes: number[] = [];
  const k1 = 2 + Math.floor(rand() * 3);
  const k2 = 5 + Math.floor(rand() * 4);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    lobes.push(93 + Math.sin(a * k1 + seed) * 10 + Math.sin(a * k2 + seed * 0.7) * 6 + (rand() - 0.5) * 8);
  }
  // Halo très fin (sérum)
  ctx.save();
  blobPath(ctx, 128, 128, lobes.map((r) => r + 6), 64);
  ctx.fillStyle = 'rgba(64,8,12,0.28)';
  ctx.fill();
  ctx.restore();
  // Flaques satellites
  for (let i = 0; i < 10; i++) {
    const a = rand() * Math.PI * 2;
    const r = 104 + rand() * 14;
    const x = 128 + Math.cos(a) * r;
    const y = 128 + Math.sin(a) * r;
    const rr = 2 + rand() * 7;
    ctx.fillStyle = `rgba(84,5,11,${0.45 + rand() * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rr, rr * (0.6 + rand() * 0.6), rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Corps de la flaque
  blobPath(ctx, 128, 128, lobes, 64);
  const body = ctx.createRadialGradient(114, 112, 8, 128, 128, 112);
  body.addColorStop(0, '#6f0810');
  body.addColorStop(0.38, '#5c050c');
  body.addColorStop(0.72, '#450308');
  body.addColorStop(0.92, '#330206');
  body.addColorStop(1, '#250104');
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,0,2,0.78)';
  ctx.lineWidth = 4.5;
  ctx.stroke();

  // Caillots plus sombres
  for (let i = 0; i < 7; i++) {
    const a = rand() * Math.PI * 2;
    const r = rand() * 66;
    const x = 128 + Math.cos(a) * r;
    const y = 128 + Math.sin(a) * r;
    const rr = 8 + rand() * 20;
    const gg = ctx.createRadialGradient(x, y, 0, x, y, rr);
    gg.addColorStop(0, 'rgba(22,0,2,0.5)');
    gg.addColorStop(1, 'rgba(22,0,2,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  // Reflets humides (lumière de la salle)
  ctx.save();
  ctx.strokeStyle = 'rgba(255,150,140,0.17)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(120, 118, 54, Math.PI * 1.05, Math.PI * 1.48);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(160,220,255,0.11)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(122, 122, 37, Math.PI * 1.12, Math.PI * 1.36);
  ctx.stroke();
  ctx.restore();

  return canvasTexture(c);
}

export function createGoreTextures(): GoreTextures {
  return {
    bruise: makeBruise(),
    cut: makeCut(),
    gunshotEntry: makeEntry(),
    gunshotExit: makeExit(),
    openFracture: makeOpenFracture(),
    streak: makeStreak(),
    puddles: [makePuddle(7), makePuddle(23), makePuddle(41), makePuddle(67)],
  };
}
