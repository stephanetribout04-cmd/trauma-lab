/**
 * AudioEngine — bruitages procéduraux en WebAudio (aucun fichier externe).
 * Craquements d'os secs, coups sourds, coups de feu, ambiance de laboratoire.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.7;
  private ambientStarted = false;

  setVolume(volume0to100: number): void {
    this.volume = Math.max(0, Math.min(1, volume0to100 / 100));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume * 0.9, this.ctx.currentTime, 0.05);
    }
  }

  /** À appeler sur un geste utilisateur (règles d'autoplay navigateurs). */
  unlock(): void {
    if (!this.ctx) {
      try {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume * 0.9;
        this.master.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer();
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
    if (!this.ambientStarted) this.startAmbient();
  }

  private createNoiseBuffer(): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private startAmbient(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    this.ambientStarted = true;
    const bus = ctx.createGain();
    bus.gain.value = 0.055;
    bus.connect(this.master);
    this.ambientGain = bus;

    // Grondement de ventilation / néons
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 49;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.5;
    hum.connect(humGain).connect(bus);
    hum.start();
    this.ambientNodes.push(hum, humGain);

    const hum2 = ctx.createOscillator();
    hum2.type = 'triangle';
    hum2.frequency.value = 98.4;
    const hum2Gain = ctx.createGain();
    hum2Gain.gain.value = 0.12;
    hum2.connect(hum2Gain).connect(bus);
    hum2.start();
    this.ambientNodes.push(hum2, hum2Gain);

    // Souffle filtré
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 220;
    filter.Q.value = 0.6;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.28;
    noise.connect(filter).connect(noiseGain).connect(bus);
    noise.start();
    this.ambientNodes.push(noise, filter, noiseGain);
  }

  private noise(duration: number, gain: number, filterType: BiquadFilterType, freqStart: number, freqEnd: number, q = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    const now = ctx.currentTime;
    filter.frequency.setValueAtTime(freqStart, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(now, Math.random() * 0.5);
    src.stop(now + duration + 0.02);
  }

  private tone(type: OscillatorType, freqStart: number, freqEnd: number, duration: number, gain: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  ui(kind: 'click' | 'confirm' | 'close' | 'toggle'): void {
    if (!this.ctx) return;
    if (kind === 'click') this.tone('square', 680, 480, 0.045, 0.05);
    else if (kind === 'confirm') {
      this.tone('triangle', 390, 620, 0.09, 0.09);
      this.tone('triangle', 620, 900, 0.12, 0.07, 0.07);
    } else if (kind === 'close') this.tone('sine', 500, 240, 0.08, 0.06);
    else this.tone('sine', 820, 620, 0.05, 0.05);
  }

  swing(heavy: boolean): void {
    if (!this.ctx) return;
    this.noise(heavy ? 0.34 : 0.2, heavy ? 0.32 : 0.2, 'bandpass', heavy ? 280 : 520, heavy ? 900 : 1500, 1.6);
  }

  shot(kind: 'pistol' | 'shotgun'): void {
    if (!this.ctx) return;
    if (kind === 'pistol') {
      this.noise(0.16, 0.7, 'highpass', 1600, 420, 0.8);
      this.tone('sine', 160, 48, 0.16, 0.55);
      this.noise(0.36, 0.14, 'lowpass', 900, 180, 0.7);
    } else {
      this.noise(0.42, 0.95, 'lowpass', 3200, 240, 0.8);
      this.tone('sine', 110, 34, 0.42, 0.85);
      this.noise(0.65, 0.25, 'bandpass', 520, 120, 0.6);
    }
  }

  flesh(kind: 'blunt' | 'cut' | 'ballistic'): void {
    if (!this.ctx) return;
    if (kind === 'blunt') {
      this.tone('sine', 120, 44, 0.16, 0.45);
      this.noise(0.11, 0.3, 'lowpass', 480, 140, 0.9);
    } else if (kind === 'cut') {
      this.noise(0.14, 0.34, 'bandpass', 1400, 420, 1.4);
      this.tone('sine', 95, 50, 0.1, 0.24);
    } else {
      this.noise(0.13, 0.5, 'bandpass', 780, 190, 0.9);
      this.tone('sine', 150, 52, 0.14, 0.36);
    }
  }

  /** Craquement d'os sec : plusieurs clics transitoires + rupture basse. */
  boneCrack(severity: 'hairline' | 'fracture' | 'open'): void {
    if (!this.ctx || !this.master) return;
    const bursts = severity === 'hairline' ? 2 : severity === 'fracture' ? 4 : 6;
    for (let i = 0; i < bursts; i++) {
      setTimeout(() => {
        this.noise(0.035 + Math.random() * 0.03, severity === 'open' ? 0.55 : 0.4, 'bandpass', 1900 + Math.random() * 1400, 520, 3.5);
        this.tone('square', 240 + Math.random() * 160, 90, 0.03, 0.08);
      }, i * (26 + Math.random() * 16));
    }
    this.tone('sine', severity === 'open' ? 95 : 120, 36, severity === 'open' ? 0.28 : 0.16, severity === 'open' ? 0.6 : 0.34);
    if (severity === 'open') this.noise(0.26, 0.34, 'lowpass', 1300, 260, 1.0);
  }

  death(): void {
    if (!this.ctx) return;
    this.tone('sine', 880, 880, 1.6, 0.16);
    this.tone('sine', 660, 660, 1.6, 0.07, 0.05);
  }

  release(): void {
    if (!this.ctx) return;
    this.tone('sawtooth', 110, 64, 0.22, 0.12);
    this.noise(0.26, 0.24, 'highpass', 1800, 900, 1.2);
  }

  setAmbientLevel(level: number): void {
    if (!this.ambientGain || !this.ctx) return;
    this.ambientGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.2);
  }
}
