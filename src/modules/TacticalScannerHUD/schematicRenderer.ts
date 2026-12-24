import type { SchematicState, SchematicZone, ZoneStatus, Vitals } from '../../core/contracts';

const W = 160;
const H = 264;

interface ZonePaint {
  line: string;
  fill: string;
  glow: number;
  alpha: number;
}

function styleFor(z: ZoneStatus, time: number, phase = 0): ZonePaint {
  const blink = 0.55 + 0.45 * Math.sin(time * 11 + phase);
  switch (z.level) {
    case 3:
      return {
        line: z.bleeding ? '#ff2f45' : '#ff4a4f',
        fill: z.bleeding ? 'rgba(154, 20, 38, 0.95)' : 'rgba(128, 26, 34, 0.9)',
        glow: 11 + (z.bleeding ? 8 * blink : 0),
        alpha: z.bleeding ? 0.6 + 0.4 * blink : 0.82 + 0.18 * blink,
      };
    case 2:
      return { line: '#ff7b33', fill: 'rgba(122, 52, 20, 0.9)', glow: 7, alpha: 0.9 + 0.1 * blink };
    case 1:
      return { line: '#ffb54c', fill: 'rgba(112, 78, 28, 0.86)', glow: 5, alpha: 1 };
    default:
      return { line: '#74ffc3', fill: 'rgba(22, 84, 72, 0.78)', glow: 4, alpha: 1 };
  }
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Schéma anatomique complet (vue de face).
 * Côté gauche de l'écran = côté droit du sujet (R), côté droit = côté gauche (L).
 */
export function drawSchematic(canvas: HTMLCanvasElement, state: SchematicState, time: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // Grille de fond
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = 'rgba(92, 200, 230, 0.08)';
  for (let x = 8; x < W; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 8; y < H; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  // Croix de centrage
  ctx.strokeStyle = 'rgba(110, 225, 255, 0.16)';
  ctx.beginPath();
  ctx.moveTo(80, 2);
  ctx.lineTo(80, 10);
  ctx.moveTo(80, H - 10);
  ctx.lineTo(80, H - 2);
  ctx.moveTo(2, 136);
  ctx.lineTo(10, 136);
  ctx.moveTo(W - 10, 136);
  ctx.lineTo(W - 2, 136);
  ctx.stroke();

  const paint = (zone: SchematicZone, phase: number): ZonePaint => styleFor(state[zone], time, phase);

  const strokeSegment = (zone: SchematicZone, x1: number, y1: number, x2: number, y2: number, width: number, phase: number) => {
    const p = paint(zone, phase);
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.lineCap = 'round';
    ctx.shadowColor = p.line;
    ctx.shadowBlur = p.glow;
    ctx.strokeStyle = p.fill;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = p.line;
    ctx.lineWidth = width + 2.2;
    ctx.globalAlpha = p.alpha * 0.32;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };

  const fillShape = (zone: SchematicZone, phase: number, path: () => void, lineWidth = 1.6) => {
    const p = paint(zone, phase);
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.shadowColor = p.line;
    ctx.shadowBlur = p.glow;
    path();
    ctx.fillStyle = p.fill;
    ctx.fill();
    ctx.strokeStyle = p.line;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
  };

  // ── Jambes ──────────────────────────────────────────────────────────────
  strokeSegment('thighR', 71, 154, 65, 190, 15, 0.2);
  strokeSegment('thighL', 89, 154, 95, 190, 15, 1.1);
  fillShape('kneeR', 0.4, () => {
    ctx.beginPath();
    ctx.arc(64.5, 195, 6.2, 0, Math.PI * 2);
  });
  fillShape('kneeL', 1.3, () => {
    ctx.beginPath();
    ctx.arc(95.5, 195, 6.2, 0, Math.PI * 2);
  });
  strokeSegment('shinR', 64, 202, 59, 232, 11, 0.6);
  strokeSegment('shinL', 96, 202, 101, 232, 11, 1.5);
  fillShape('footR', 0.8, () => {
    ctx.beginPath();
    ctx.ellipse(56, 240.5, 10, 5.6, -0.1, 0, Math.PI * 2);
  });
  fillShape('footL', 1.7, () => {
    ctx.beginPath();
    ctx.ellipse(104, 240.5, 10, 5.6, 0.1, 0, Math.PI * 2);
  });

  // ── Bras ────────────────────────────────────────────────────────────────
  strokeSegment('upperArmR', 47, 71.5, 38.5, 100, 12, 0.3);
  strokeSegment('upperArmL', 113, 71.5, 121.5, 100, 12, 1.2);
  strokeSegment('forearmR', 37.2, 105.5, 29.5, 136, 10, 0.5);
  strokeSegment('forearmL', 122.8, 105.5, 130.5, 136, 10, 1.4);
  fillShape('handR', 0.9, () => {
    ctx.beginPath();
    ctx.ellipse(27.5, 146.5, 5.4, 9.2, 0.12, 0, Math.PI * 2);
  });
  fillShape('handL', 1.8, () => {
    ctx.beginPath();
    ctx.ellipse(132.5, 146.5, 5.4, 9.2, -0.12, 0, Math.PI * 2);
  });

  // ── Tronc / bassin ──────────────────────────────────────────────────────
  fillShape('pelvis', 0.1, () => {
    ctx.beginPath();
    ctx.moveTo(63.5, 131);
    ctx.lineTo(96.5, 131);
    ctx.quadraticCurveTo(99.5, 142, 94.5, 150.5);
    ctx.lineTo(83, 153);
    ctx.lineTo(80, 149);
    ctx.lineTo(77, 153);
    ctx.lineTo(65.5, 150.5);
    ctx.quadraticCurveTo(60.5, 142, 63.5, 131);
    ctx.closePath();
  });
  fillShape('torso', 0.7, () => {
    ctx.beginPath();
    ctx.moveTo(62.5, 93.5);
    ctx.lineTo(97.5, 93.5);
    ctx.quadraticCurveTo(97, 114, 94, 127.5);
    ctx.lineTo(66, 127.5);
    ctx.quadraticCurveTo(63, 114, 62.5, 93.5);
    ctx.closePath();
  });
  fillShape('torso', 0.0, () => {
    ctx.beginPath();
    ctx.moveTo(61, 56.5);
    ctx.quadraticCurveTo(80, 51.5, 99, 56.5);
    ctx.lineTo(101.5, 86);
    ctx.quadraticCurveTo(80, 93.5, 58.5, 86);
    ctx.closePath();
  });
  // Ligne médiane (sternum / ligne blanche)
  ctx.save();
  ctx.strokeStyle = 'rgba(200, 250, 255, 0.22)';
  ctx.lineWidth = 0.9;
  ctx.setLineDash([2.2, 2.4]);
  ctx.beginPath();
  ctx.moveTo(80, 60);
  ctx.lineTo(80, 146);
  ctx.stroke();
  ctx.restore();

  fillShape('shoulderR', 0.35, () => {
    ctx.beginPath();
    ctx.arc(51, 64.5, 7.5, 0, Math.PI * 2);
  });
  fillShape('shoulderL', 1.25, () => {
    ctx.beginPath();
    ctx.arc(109, 64.5, 7.5, 0, Math.PI * 2);
  });

  // ── Cou / tête ──────────────────────────────────────────────────────────
  fillShape('neck', 0.25, () => {
    rr(ctx, 73.8, 42.5, 12.4, 13, 3.4);
  });
  fillShape('head', 0.55, () => {
    ctx.beginPath();
    ctx.ellipse(80, 26, 13.4, 17.4, 0, 0, Math.PI * 2);
  });
  // Mâchoire / traits
  ctx.save();
  ctx.strokeStyle = 'rgba(190, 250, 255, 0.25)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(72, 21);
  ctx.lineTo(76.5, 21);
  ctx.moveTo(83.5, 21);
  ctx.lineTo(88, 21);
  ctx.moveTo(77, 33.5);
  ctx.lineTo(83, 33.5);
  ctx.stroke();
  ctx.restore();

  // Cercle de zone crânienne
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 235, 255, 0.22)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.arc(80, 28, 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Étiquettes D / G
  ctx.save();
  ctx.font = '700 10px "Share Tech Mono", monospace';
  ctx.fillStyle = 'rgba(150, 225, 245, 0.65)';
  ctx.fillText('D', 5, 30);
  ctx.textAlign = 'right';
  ctx.fillText('G', W - 5, 30);
  ctx.fillStyle = 'rgba(130, 210, 230, 0.42)';
  ctx.font = '400 7px "Share Tech Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('ANTÉRIEUR', 5, H - 5);
  ctx.textAlign = 'right';
  ctx.fillText('BALAYAGE', W - 5, H - 5);
  ctx.restore();

  // Ligne de balayage
  const scanY = (time * 46) % H;
  const grad = ctx.createLinearGradient(0, scanY - 14, 0, scanY + 3);
  grad.addColorStop(0, 'rgba(105, 235, 255, 0)');
  grad.addColorStop(0.82, 'rgba(105, 235, 255, 0.14)');
  grad.addColorStop(1, 'rgba(160, 248, 255, 0.5)');
  ctx.fillStyle = grad;
  ctx.fillRect(8, scanY - 14, W - 16, 17);
  ctx.fillStyle = 'rgba(180, 250, 255, 0.72)';
  ctx.fillRect(8, scanY + 2.5, W - 16, 0.8);
}

/** Trace un ECG style moniteur militaire, défilant avec le pouls réel. */
export function drawEcg(canvas: HTMLCanvasElement, vitals: Vitals, time: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Grille
  ctx.strokeStyle = 'rgba(94, 235, 200, 0.09)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 18) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const status = vitals.statusKey;
  const color = status === 'dead' ? '#ff4a55' : status === 'critical' ? '#ff4050' : status === 'unstable' ? '#ffad45' : '#5dffc0';
  const beatsAcross = 2.35;
  const ekg = (p: number): number => {
    let v = 0;
    v += 0.12 * Math.exp(-Math.pow((p - 0.16) / 0.032, 2));
    v -= 0.18 * Math.exp(-Math.pow((p - 0.262) / 0.012, 2));
    v += 1.0 * Math.exp(-Math.pow((p - 0.29) / 0.011, 2));
    v -= 0.36 * Math.exp(-Math.pow((p - 0.318) / 0.014, 2));
    v += 0.25 * Math.exp(-Math.pow((p - 0.475) / 0.056, 2));
    return v;
  };

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  const steps = 150;
  const baseY = h * 0.68;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = t * w;
    let v = 0;
    if (vitals.alive && vitals.bpm > 8) {
      const phase = ((vitals.heartPhase - (1 - t) * beatsAcross) % 1 + 1) % 1;
      v = ekg(phase) * 58;
      v += Math.sin(time * 31 + i * 1.7) * 1.2 + Math.sin(time * 7 + i * 0.35) * 2.2;
      // Légère dérive de ligne de base
      v += Math.sin(time * 1.4) * 3;
      // Aplatissement en cas de bradycardie sévère
      const amp = Math.min(1, Math.max(0.25, vitals.bpm / 70));
      v *= amp;
    } else {
      v = Math.sin(time * 42 + i * 2.1) * 0.9;
    }
    const y = baseY - v;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();

  // Curseur lumineux à droite
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(w - 3, baseY, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = 'rgba(170, 220, 235, 0.55)';
  ctx.font = '500 13px "Share Tech Mono", monospace';
  ctx.fillText('DII', 8, 17);
}
