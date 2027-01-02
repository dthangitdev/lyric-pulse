import type { AudioMetrics, ThemePreset } from '../types';
import type { ResolvedVfxScene } from '../presets/scenes';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
  kind: 'ember' | 'bokeh' | 'spark' | 'firefly' | 'petal' | 'star' | 'dust';
  phase: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  lineWidth: number;
}

interface GlitchSlice {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
}

interface Star {
  x: number;
  y: number;
  z: number;
  speed: number;
}

interface MotionTrail {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
}

const BAR_COUNT = 28;
const STAR_COUNT = 44;

export class OverlayVfxCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private boundResize: () => void;
  private width = 1160;
  private height = 340;
  private renderScale = 1;
  private maxParticles = 64;
  private radialBands = 48;
  private allowShockwaves = true;
  private quality = 'high';

  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private glitchSlices: GlitchSlice[] = [];
  private trails: MotionTrail[] = [];
  private stars: Star[] = [];
  private specBars: number[] = new Array(BAR_COUNT).fill(0);
  private peakCaps: number[] = new Array(BAR_COUNT).fill(0);
  private peakHold: number[] = new Array(BAR_COUNT).fill(0);
  private haloBars: number[] = new Array(48).fill(0);
  private radialSmoothed: number[] = new Array(64).fill(0);
  private spotX = 0;
  private spotY = 0;
  private spotTargetX = 0;
  private spotTargetY = 0;
  private spotWidth = 120;
  private spotActive = false;
  private wavePhase = 0;
  private gradientPhase = 0;
  private gridOffset = 0;
  private rollingEnergy = 0.25;
  private lastShockwaveMs = 0;
  private lastFrameMs = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Could not acquire 2D context for VFX canvas');
    }
    this.ctx = ctx;
    this.initStars();
    this.boundResize = () => this.resize();
    this.resize();
    this.spotX = this.width * 0.5;
    this.spotY = this.height * 0.5;
    this.spotTargetX = this.spotX;
    this.spotTargetY = this.spotY;
    window.addEventListener('resize', this.boundResize);
  }

  /** P0: Cleanly detaches resize listener and clears all GPU/Canvas buffers. */
  public destroy() {
    window.removeEventListener('resize', this.boundResize);
    this.clear();
  }

  private initStars() {
    this.stars = [];
    for (let i = 0; i < STAR_COUNT; i++) {
      this.stars.push({
        x: (Math.random() - 0.5) * 2,
        y: (Math.random() - 0.5) * 2,
        z: Math.random() * 0.9 + 0.1,
        speed: 0.25 + Math.random() * 0.55,
      });
    }
  }

  public setQuality(quality: string) {
    if (this.quality === quality) return;
    this.quality = quality;
    if (quality === 'low') {
      this.maxParticles = 18;
      this.radialBands = 32;
      this.allowShockwaves = false;
      this.renderScale = 0.75;
    } else if (quality === 'balanced') {
      this.maxParticles = 40;
      this.radialBands = 48;
      this.allowShockwaves = true;
      this.renderScale = 1;
    } else if (quality === 'ultra') {
      this.maxParticles = 96;
      this.radialBands = 64;
      this.allowShockwaves = true;
      this.renderScale = Math.min(window.devicePixelRatio || 1, 1.5);
    } else {
      this.maxParticles = 64;
      this.radialBands = 48;
      this.allowShockwaves = true;
      this.renderScale = 1;
    }
    if (this.particles.length > this.maxParticles) {
      this.particles.length = this.maxParticles;
    }
    this.resize();
  }

  public setSpotlightTarget(x: number, y: number, width: number) {
    this.spotTargetX = x;
    this.spotTargetY = y;
    this.spotWidth = Math.max(60, Math.min(240, width * 1.4));
    this.spotActive = true;
  }

  public spawnMotionTrail(x: number, y: number, width: number, preset: ThemePreset, intensity: number) {
    if (intensity <= 0.04) return;
    const maxTrails = this.quality === 'low' ? 4 : this.quality === 'ultra' ? 16 : 10;
    if (this.trails.length >= maxTrails) {
      this.trails.shift();
    }
    this.trails.push({
      x,
      y,
      vx: -38 - Math.random() * 28,
      vy: (Math.random() - 0.5) * 14,
      width: Math.max(36, Math.min(width * 1.15, 180)),
      alpha: Math.min(0.45, 0.28 * intensity),
      life: 0,
      maxLife: 0.34,
      color: preset.accentColor,
    });
  }

  public getParticleCount(): number {
    return this.particles.length;
  }

  public getRollingEnergy(): number {
    return this.rollingEnergy;
  }

  public clear() {
    this.particles.length = 0;
    this.shockwaves.length = 0;
    this.glitchSlices.length = 0;
    this.trails.length = 0;
    this.specBars.fill(0);
    this.peakCaps.fill(0);
    this.peakHold.fill(0);
    this.haloBars.fill(0);
    this.radialSmoothed.fill(0);
    this.spotActive = false;
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  public resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(240, Math.round(rect.width || window.innerWidth));
    this.height = Math.max(120, Math.round(rect.height || window.innerHeight));
    this.canvas.width = Math.round(this.width * this.renderScale);
    this.canvas.height = Math.round(this.height * this.renderScale);
    this.ctx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
  }

  private pushParticle(p: Particle) {
    if (this.particles.length >= this.maxParticles) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  /**
   * Emits genre-tailored particles directly from the active lyric word's screen position.
   */
  public spawnWordParticles(
    x: number,
    y: number,
    wordWidth: number,
    preset: ThemePreset,
    intensity: number,
    beatPulse: number,
    golden = false,
  ) {
    if (intensity <= 0.04) return;
    const style = preset.animationStyle;
    const spreadX = Math.max(24, Math.min(wordWidth * 0.9, 180));
    const power = Math.min(1.4, intensity * (0.85 + beatPulse * 0.5));

    if (golden) {
      const count = Math.max(3, Math.round(6 * power));
      for (let i = 0; i < count; i++) {
        this.pushParticle({
          x: x + (Math.random() - 0.5) * spreadX,
          y: y + (Math.random() - 0.5) * 14,
          vx: (Math.random() - 0.5) * 42,
          vy: -18 - Math.random() * 44,
          size: 1.4 + Math.random() * 2.2,
          alpha: 0.9,
          life: 0,
          maxLife: 0.8 + Math.random() * 0.7,
          color: i % 3 === 0 ? '#FEF08A' : '#F59E0B',
          kind: 'dust',
          phase: Math.random() * Math.PI * 2,
        });
      }
      return;
    }

    if (style === 'slam' || style === 'impact') {
      const count = Math.max(3, Math.round(5 * power));
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.9;
        const speed = 55 + Math.random() * 115 * power;
        this.pushParticle({
          x: x + (Math.random() - 0.5) * spreadX,
          y: y + (Math.random() - 0.5) * 14,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 18,
          size: 1.6 + Math.random() * 2.4,
          alpha: 0.92,
          life: 0,
          maxLife: 0.42 + Math.random() * 0.36,
          color: i % 3 === 0 ? '#ffffff' : preset.accentColor,
          kind: i % 2 === 0 ? 'ember' : 'spark',
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else if (style === 'pulse') {
      const count = Math.max(4, Math.round(6 * power));
      for (let i = 0; i < count; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        this.pushParticle({
          x: x + (Math.random() - 0.5) * spreadX,
          y: y + (Math.random() - 0.5) * 16,
          vx: dir * (70 + Math.random() * 130 * power),
          vy: (Math.random() - 0.6) * 85,
          size: 1.8 + Math.random() * 2.2,
          alpha: 0.95,
          life: 0,
          maxLife: 0.38 + Math.random() * 0.3,
          color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? preset.accentColor : '#c084fc',
          kind: 'spark',
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else if (style === 'bloom') {
      const count = Math.max(2, Math.round(4 * power));
      for (let i = 0; i < count; i++) {
        const isBokeh = i === 0;
        this.pushParticle({
          x: x + (Math.random() - 0.5) * spreadX,
          y: y + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 18,
          vy: -16 - Math.random() * 28,
          size: isBokeh ? 5 + Math.random() * 7 : 1.6 + Math.random() * 2.2,
          alpha: isBokeh ? 0.38 : 0.72,
          life: 0,
          maxLife: 1.05 + Math.random() * 0.85,
          color: i % 2 === 0 ? preset.accentColor : '#fff7ed',
          kind: isBokeh ? 'bokeh' : 'firefly',
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else if (style === 'drift') {
      const count = Math.max(2, Math.round(3 * power));
      for (let i = 0; i < count; i++) {
        this.pushParticle({
          x: x + (Math.random() - 0.5) * spreadX,
          y: y + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 26,
          vy: -12 - Math.random() * 22,
          size: 1.8 + Math.random() * 2.4,
          alpha: 0.68,
          life: 0,
          maxLife: 1.15 + Math.random() * 0.75,
          color: i % 2 === 0 ? preset.accentColor : '#ffffff',
          kind: 'firefly',
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else {
      const count = Math.max(2, Math.round(4 * power));
      for (let i = 0; i < count; i++) {
        this.pushParticle({
          x: x + (Math.random() - 0.5) * spreadX,
          y: y + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 32,
          vy: -18 - Math.random() * 34,
          size: 2.0 + Math.random() * 2.6,
          alpha: 0.7,
          life: 0,
          maxLife: 0.85 + Math.random() * 0.65,
          color: i % 2 === 0 ? preset.accentColor : '#ffffff',
          kind: i % 2 === 0 ? 'petal' : 'firefly',
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
  }

  /**
   * Particle Dissolve / Golden Dust burst when an outgoing lyric line disappears.
   */
  public spawnDissolveBurst(
    cx: number,
    cy: number,
    bandWidth: number,
    preset: ThemePreset,
    intensity: number,
    golden = false,
  ) {
    if (intensity <= 0.04) return;
    const count = Math.min(30, Math.max(10, Math.round(24 * intensity)));
    const span = Math.max(160, Math.min(bandWidth, this.width * 0.75));
    for (let i = 0; i < count; i++) {
      this.pushParticle({
        x: cx + (Math.random() - 0.5) * span,
        y: cy + (Math.random() - 0.5) * 30,
        vx: (Math.random() - 0.5) * 75,
        vy: -24 - Math.random() * 68,
        size: golden ? 1.6 + Math.random() * 2.4 : 1.8 + Math.random() * 2.8,
        alpha: 0.88,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.65,
        color: golden
          ? i % 3 === 0
            ? '#FEF08A'
            : '#F59E0B'
          : i % 3 === 0
            ? '#ffffff'
            : preset.accentColor,
        kind: 'dust',
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  public triggerGlitchSlices(yCenter: number, bandHeight: number, preset: ThemePreset, intensity: number) {
    if (intensity <= 0.05) return;
    const sliceCount = preset.animationStyle === 'pulse' ? 5 : 4;
    const colors = [preset.accentColor, '#38bdf8', '#f43f5e', '#ffffff'];

    for (let i = 0; i < sliceCount; i++) {
      const w = 90 + Math.random() * Math.min(this.width * 0.42, 360);
      const h = i === 0 ? 2.5 : 1.2 + Math.random() * 2.4;
      const x = this.width * 0.5 - w * 0.5 + (Math.random() - 0.5) * Math.min(this.width * 0.45, 340);
      const y = yCenter + (Math.random() - 0.5) * Math.max(48, bandHeight);
      const dir = Math.random() < 0.5 ? -1 : 1;
      this.glitchSlices.push({
        x,
        y,
        w,
        h,
        vx: dir * (160 + Math.random() * 260),
        alpha: Math.min(0.72, (0.38 + Math.random() * 0.32) * intensity),
        life: 0,
        maxLife: 0.09 + Math.random() * 0.07,
        color: colors[i % colors.length],
      });
    }
  }

  public triggerLineBurst(preset: ThemePreset, intensity: number, allowShockwave = true) {
    if (intensity <= 0.05) return;
    const cx = this.width * 0.5;
    const cy = this.height * 0.52;
    const style = preset.animationStyle;

    if (style === 'slam' || style === 'impact' || style === 'pulse') {
      if (this.allowShockwaves && allowShockwave) {
        this.shockwaves.push({
          x: cx,
          y: cy,
          radius: 26,
          maxRadius: Math.min(this.width * 0.42, 360),
          alpha: 0.42 * Math.min(1.2, intensity),
          color: preset.accentColor,
          lineWidth: style === 'pulse' ? 2.4 : 3.2,
        });
      }

      const count = Math.round(10 * Math.min(1.3, intensity));
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
        const speed = 110 + Math.random() * 200;
        this.pushParticle({
          x: cx + (Math.random() - 0.5) * 240,
          y: cy + (Math.random() - 0.5) * 36,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed * 0.55 - 35,
          size: style === 'pulse' ? 2.2 + Math.random() * 2.5 : 2 + Math.random() * 3.0,
          alpha: 0.88,
          life: 0,
          maxLife: 0.55 + Math.random() * 0.45,
          color: i % 3 === 0 ? '#ffffff' : preset.accentColor,
          kind: style === 'pulse' ? 'spark' : 'ember',
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else {
      const count = Math.round(7 * Math.min(1.3, intensity));
      for (let i = 0; i < count; i++) {
        this.pushParticle({
          x: cx + (Math.random() - 0.5) * Math.min(this.width * 0.65, 620),
          y: cy + (Math.random() - 0.5) * 70,
          vx: (Math.random() - 0.5) * 24,
          vy: -14 - Math.random() * 28,
          size: style === 'bloom' ? 5 + Math.random() * 9 : 2.5 + Math.random() * 4,
          alpha: 0.52,
          life: 0,
          maxLife: 1.6 + Math.random() * 1.4,
          color: i % 2 === 0 ? preset.accentColor : preset.primaryColor,
          kind: style === 'bloom' ? 'bokeh' : style === 'drift' ? 'firefly' : 'petal',
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
  }

  public render(
    nowMs: number,
    preset: ThemePreset,
    audio: AudioMetrics,
    reactivity: number,
    interludeBoost = 0,
    scene: ResolvedVfxScene,
    particleDensity = 1.0,
    albumPalette: string[] = [],
  ) {
    const dt = Math.min(0.05, Math.max(0.004, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    const motionScale = scene.motionReduction ? 0.3 : 1.0;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    const masterIntensity = scene.fxIntensity * (scene.motionReduction ? 0.45 : 1.0);
    if (masterIntensity <= 0.02 && scene.visualizerStyle === 'off') {
      this.particles.length = 0;
      this.shockwaves.length = 0;
      this.glitchSlices.length = 0;
      this.trails.length = 0;
      return;
    }

    // Prefer Rust-computed Energy Curve when available; fall back gracefully on silence/missing audio
    const hasAudio = audio.active && (audio.rms > 0.008 || audio.bass > 0.01);
    const instantEnergy = hasAudio
      ? typeof audio.energyCurve === 'number' && audio.energyCurve > 0
        ? audio.energyCurve
        : audio.rms * 0.75 + audio.bass * 0.55
      : 0.08;
    const alphaSmooth = Math.min(1, dt * 0.65);
    this.rollingEnergy = this.rollingEnergy * (1 - alphaSmooth) + instantEnergy * alphaSmooth;
    const energyFactor = scene.fxEnergyCurve
      ? Math.max(0.42, Math.min(1.4, 0.52 + this.rollingEnergy * 1.45))
      : 1.0;

    const effectiveReact = reactivity * masterIntensity * energyFactor;
    const cx = this.width * 0.5;
    const cy = this.height * 0.52;
    const style = preset.animationStyle;
    const bass = hasAudio ? audio.bass * effectiveReact : 0.04;
    const mid = hasAudio ? audio.mid * effectiveReact : 0.03;
    const high = hasAudio ? audio.high * effectiveReact : 0.02;
    const pulse = hasAudio ? audio.beatPulse * effectiveReact : 0;
    const isDrop =
      scene.fxBeatDrop &&
      !scene.motionReduction &&
      hasAudio &&
      (audio.beatDetected || audio.beatPulse > 0.48) &&
      audio.bass > 0.5;

    // 0. Gradient Flow (slow-moving 3-5 color album palette gradient)
    if (scene.fxGradientFlow && scene.fxGradientFlowIntensity > 0.02) {
      this.drawGradientFlow(
        ctx,
        cx,
        cy,
        preset,
        albumPalette,
        dt * motionScale,
        scene.fxGradientFlowIntensity * masterIntensity,
        bass,
      );
    }

    // 0b. Soft Spotlight (smoothly tracks active singing word)
    if (scene.fxSoftSpotlight && this.spotActive && scene.fxSoftSpotlightIntensity > 0.02) {
      const lerp = Math.min(1, dt * (scene.motionReduction ? 5 : 11));
      this.spotX += (this.spotTargetX - this.spotX) * lerp;
      this.spotY += (this.spotTargetY - this.spotY) * lerp;
      const spotR = this.spotWidth * (0.95 + bass * 0.25);
      const spotAlpha = Math.min(
        0.36,
        (0.16 + pulse * 0.12) * scene.fxSoftSpotlightIntensity * masterIntensity,
      );
      const sg = ctx.createRadialGradient(this.spotX, this.spotY, 4, this.spotX, this.spotY, spotR);
      sg.addColorStop(0, this.withAlpha('#ffffff', spotAlpha * 0.72));
      sg.addColorStop(0.42, this.withAlpha(preset.accentColor, spotAlpha));
      sg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(this.spotX, this.spotY, spotR, spotR * 0.52, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 1. Bass Aura (expands & breathes with bass)
    if (scene.fxBassAura) {
      const auraRadius =
        Math.min(this.width * 0.44, 360) *
        (0.84 + bass * 0.36 + pulse * 0.18 + (isDrop ? 0.18 : 0) + interludeBoost * 0.12);
      const auraAlpha = Math.min(
        0.38,
        (0.08 + bass * 0.15 + pulse * 0.12 + (isDrop ? 0.1 : 0) + interludeBoost * 0.05) *
          Math.min(1.2, masterIntensity),
      );
      if (auraAlpha > 0.015) {
        const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, auraRadius);
        grad.addColorStop(0, this.withAlpha(preset.accentColor, auraAlpha));
        grad.addColorStop(0.55, this.withAlpha(preset.accentColor, auraAlpha * 0.35));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(cx, cy, auraRadius * 1.4, auraRadius * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Beat Shockwave & Beat Drop bursts
    if (
      this.allowShockwaves &&
      scene.fxShockwave &&
      !scene.motionReduction &&
      pulse > 0.38 &&
      nowMs - this.lastShockwaveMs > 290
    ) {
      this.lastShockwaveMs = nowMs;
      this.shockwaves.push({
        x: cx,
        y: cy,
        radius: 36,
        maxRadius: Math.min(this.width * 0.48, isDrop ? 460 : 400),
        alpha: Math.min(0.52, (0.24 + pulse * 0.25) * (isDrop ? 1.25 : 1.0)),
        color: isDrop ? '#ffffff' : preset.accentColor,
        lineWidth: isDrop ? 3.4 : style === 'pulse' ? 2.2 : 2.8,
      });

      const burst = Math.round(
        (isDrop ? 10 : 6) * Math.min(1.5, Math.max(0, particleDensity * masterIntensity)),
      );
      for (let i = 0; i < burst; i++) {
        this.pushParticle({
          x: cx + (Math.random() - 0.5) * Math.min(this.width * 0.55, 520),
          y: cy + 32 + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * (isDrop ? 130 : 90),
          vy: -(isDrop ? 110 : 75) - Math.random() * 145,
          size: 1.8 + Math.random() * 2.8,
          alpha: 0.85,
          life: 0,
          maxLife: 0.65 + Math.random() * 0.5,
          color: i % 3 === 0 ? '#ffffff' : preset.accentColor,
          kind: style === 'pulse' ? 'spark' : 'ember',
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    // 3. Treble Sparkles (crisp high-frequency star twinkles)
    if (
      scene.fxTrebleSparkles &&
      particleDensity > 0.02 &&
      high > 0.2 &&
      Math.random() < Math.min(0.5, high * 0.65 * particleDensity)
    ) {
      this.pushParticle({
        x: cx + (Math.random() - 0.5) * Math.min(this.width * 0.72, 760),
        y: cy - 10 + (Math.random() - 0.5) * 110,
        vx: (Math.random() - 0.5) * 16,
        vy: -12 - Math.random() * 20,
        size: 2.2 + Math.random() * 2.8,
        alpha: Math.min(0.95, 0.55 + high * 0.45),
        life: 0,
        maxLife: 0.45 + Math.random() * 0.45,
        color: Math.random() < 0.5 ? '#ffffff' : preset.accentColor,
        kind: 'star',
        phase: Math.random() * Math.PI * 2,
      });
    }

    // 4. Continuous ambient particles
    const maxAmbient = Math.round(40 * Math.min(1.5, Math.max(0, particleDensity * masterIntensity)));
    if (
      particleDensity > 0.02 &&
      this.particles.length < maxAmbient &&
      Math.random() < (style === 'bloom' || style === 'drift' ? 0.2 : 0.11) * Math.min(1.5, particleDensity)
    ) {
      const kind: Particle['kind'] =
        style === 'bloom'
          ? 'bokeh'
          : style === 'drift'
            ? 'firefly'
            : style === 'silk'
              ? 'petal'
              : style === 'pulse'
                ? 'spark'
                : 'ember';
      this.pushParticle({
        x: cx + (Math.random() - 0.5) * Math.min(this.width * 0.78, 860),
        y: cy + (Math.random() - 0.5) * 140 + 30,
        vx: (Math.random() - 0.5) * (kind === 'bokeh' ? 14 : 34),
        vy: kind === 'bokeh' ? -10 - Math.random() * 16 : -20 - Math.random() * 34,
        size: kind === 'bokeh' ? 6 + Math.random() * 11 : 2 + Math.random() * 2.8,
        alpha: kind === 'bokeh' ? 0.24 : 0.56,
        life: 0,
        maxLife: kind === 'bokeh' ? 2.5 + Math.random() * 1.6 : 1.3 + Math.random() * 1.1,
        color: Math.random() < 0.25 ? '#ffffff' : preset.accentColor,
        kind,
        phase: Math.random() * Math.PI * 2,
      });
    }

    // 4b. Frequency Particles (Bass = launch force, Mid = horizontal drift/swirl, Treble = brightness/size)
    if (
      scene.fxFreqParticles &&
      scene.fxFreqParticlesIntensity > 0.02 &&
      particleDensity > 0.02 &&
      hasAudio &&
      this.particles.length < this.maxParticles
    ) {
      const fpInt = scene.fxFreqParticlesIntensity * masterIntensity;
      if (Math.random() < Math.min(0.48, (0.08 + bass * 0.42) * fpInt * particleDensity)) {
        const forceY = (26 + bass * 135) * motionScale;
        const midDrift = (mid - 0.25) * 140 * (Math.random() < 0.5 ? 1 : -1) * motionScale;
        const trebleBright = Math.min(1, 0.45 + high * 0.7);
        const trebleSize = 1.6 + high * 2.8;
        const pal = albumPalette.length > 0 ? albumPalette : [preset.accentColor, '#ffffff'];
        this.pushParticle({
          x: cx + (Math.random() - 0.5) * Math.min(this.width * 0.76, 820),
          y: cy + 45 + (Math.random() - 0.5) * 40,
          vx: midDrift,
          vy: -forceY,
          size: trebleSize,
          alpha: trebleBright,
          life: 0,
          maxLife: 0.9 + Math.random() * 0.85,
          color: high > 0.35 && Math.random() < 0.4 ? '#ffffff' : pal[Math.floor(Math.random() * pal.length)],
          kind: high > 0.35 ? 'star' : 'firefly',
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    // 5. Visualizer Renderer (11 styles including Radial Spectrum 32-64 FFT!)
    this.drawVisualizer(
      ctx,
      scene.visualizerStyle,
      cx,
      cy,
      preset,
      bass,
      mid,
      high,
      audio.bands || [],
      nowMs,
      dt * motionScale,
      interludeBoost,
    );

    // 5b. Motion Trails
    if (this.trails.length > 0 && scene.fxMotionTrails && !scene.motionReduction) {
      ctx.save();
      for (let i = this.trails.length - 1; i >= 0; i--) {
        const tr = this.trails[i];
        tr.life += dt;
        if (tr.life >= tr.maxLife) {
          this.trails.splice(i, 1);
          continue;
        }
        tr.x += tr.vx * dt;
        tr.y += tr.vy * dt;
        const fade = 1 - tr.life / tr.maxLife;
        const a = tr.alpha * fade * scene.fxMotionTrailsIntensity;
        const grad = ctx.createLinearGradient(tr.x - tr.width * 0.5, tr.y, tr.x + tr.width * 0.5, tr.y);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.5, this.withAlpha(tr.color, a));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(tr.x - tr.width * 0.5, tr.y - 3, tr.width, 6);
      }
      ctx.restore();
    }

    // 6. Shockwaves
    if (this.shockwaves.length > 0) {
      ctx.save();
      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const sw = this.shockwaves[i];
        sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dt * 6.5) + dt * 110;
        sw.alpha -= dt * 0.85;
        if (sw.alpha <= 0.01 || sw.radius >= sw.maxRadius) {
          this.shockwaves.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = this.withAlpha(sw.color, sw.alpha);
        ctx.lineWidth = sw.lineWidth;
        ctx.beginPath();
        ctx.ellipse(sw.x, sw.y, sw.radius * 1.45, sw.radius * 0.36, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. Glitch slices
    if (this.glitchSlices.length > 0) {
      ctx.save();
      for (let i = this.glitchSlices.length - 1; i >= 0; i--) {
        const sl = this.glitchSlices[i];
        sl.life += dt;
        if (sl.life >= sl.maxLife) {
          this.glitchSlices.splice(i, 1);
          continue;
        }
        sl.x += sl.vx * dt;
        const fade = 1 - sl.life / sl.maxLife;
        ctx.fillStyle = this.withAlpha(sl.color, sl.alpha * fade);
        ctx.fillRect(sl.x, sl.y, sl.w, sl.h);
      }
      ctx.restore();
    }

    // 8. Particles (zero shadowBlur for 60fps WebView2!)
    if (this.particles.length > 0) {
      ctx.save();
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          this.particles.splice(i, 1);
          continue;
        }
        const prog = pt.life / pt.maxLife;
        const fade = prog < 0.16 ? prog / 0.16 : 1 - (prog - 0.16) / 0.84;
        const a = pt.alpha * Math.max(0, fade);

        pt.x +=
          pt.vx * dt +
          Math.sin(nowMs * 0.002 + pt.phase) * (pt.kind === 'firefly' || pt.kind === 'dust' ? 16 : 6) * dt;
        pt.y += pt.vy * dt;
        if (pt.kind === 'ember' || pt.kind === 'spark' || pt.kind === 'dust') {
          pt.vx *= 0.95;
          pt.vy *= 0.96;
        }

        if (pt.kind === 'bokeh') {
          const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, pt.size);
          g.addColorStop(0, this.withAlpha(pt.color, a * 0.9));
          g.addColorStop(0.55, this.withAlpha(pt.color, a * 0.32));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
        } else if (pt.kind === 'spark') {
          ctx.strokeStyle = this.withAlpha(pt.color, a);
          ctx.lineWidth = pt.size * 0.72;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y);
          ctx.lineTo(pt.x - pt.vx * 0.048, pt.y - pt.vy * 0.048);
          ctx.stroke();
        } else if (pt.kind === 'star') {
          // Crisp 4-point twinkle star for Treble Sparkles
          const s = pt.size * (0.7 + 0.4 * Math.sin(prog * Math.PI));
          ctx.strokeStyle = this.withAlpha(pt.color, a);
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(pt.x - s, pt.y);
          ctx.lineTo(pt.x + s, pt.y);
          ctx.moveTo(pt.x, pt.y - s);
          ctx.lineTo(pt.x, pt.y + s);
          ctx.stroke();
        } else if (pt.kind === 'petal') {
          ctx.fillStyle = this.withAlpha(pt.color, a);
          ctx.save();
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.phase + pt.life * 1.4);
          ctx.beginPath();
          ctx.ellipse(0, 0, pt.size * 1.35, pt.size * 0.65, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = this.withAlpha(pt.color, a * 0.28);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * 2.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = this.withAlpha(pt.color, a);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  private drawVisualizer(
    ctx: CanvasRenderingContext2D,
    visMode: string,
    cx: number,
    cy: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    bands: number[],
    nowMs: number,
    dt: number,
    interludeBoost: number,
  ) {
    switch (visMode) {
      case 'off':
        return;
      case 'bars':
        this.drawHiFiPeakBars(ctx, cx, this.height - 24, preset, bass, mid, high, nowMs, dt, interludeBoost);
        return;
      case 'halo':
        this.drawCircularHalo(ctx, cx, cy, preset, bass, mid, high, nowMs, dt, interludeBoost);
        return;
      case 'radialSpectrum':
        this.drawRadialSpectrum(ctx, cx, cy, preset, bass, mid, high, bands, nowMs, dt, interludeBoost);
        return;
      case 'aurora':
        this.drawAuroraWave(ctx, cx, this.height - 46, preset, bass, mid, high, dt, interludeBoost);
        return;
      case 'orbitRings':
        this.drawOrbitRings(ctx, cx, cy, preset, bass, mid, high, nowMs, dt, interludeBoost);
        return;
      case 'spectrumRibbon':
        this.drawSpectrumRibbon(ctx, cx, this.height - 40, preset, bass, mid, high, nowMs, dt, interludeBoost);
        return;
      case 'starfield':
        this.drawStarfield(ctx, cx, cy, preset, bass, high, dt);
        return;
      case 'neonGrid':
        this.drawNeonGrid(ctx, cx, this.height, preset, bass, dt);
        return;
      case 'minimalLine':
        this.drawMinimalLine(ctx, cx, this.height - 24, preset, bass, mid, dt);
        return;
      case 'silk':
      default:
        this.drawSilkWave(ctx, cx, this.height - 34, preset, bass, mid, high, dt, interludeBoost);
    }
  }

  /** P1: Gradient Flow — slow drifting 3-5 color album palette wash behind lyrics */
  private drawGradientFlow(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    preset: ThemePreset,
    palette: string[],
    dt: number,
    intensity: number,
    bass: number,
  ) {
    this.gradientPhase += dt * 0.45;
    const colors =
      palette.length >= 3
        ? palette
        : [preset.accentColor, '#38BDF8', '#A855F7', preset.primaryColor];
    const spanW = Math.min(this.width * 0.72, 740);
    const spanH = Math.min(this.height * 0.42, 130);
    const shiftX = Math.sin(this.gradientPhase) * 65;
    const alpha = Math.min(0.24, (0.1 + bass * 0.12) * intensity);

    const grad = ctx.createLinearGradient(cx - spanW * 0.5 + shiftX, cy, cx + spanW * 0.5 + shiftX, cy);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.22, this.withAlpha(colors[0], alpha));
    grad.addColorStop(0.5, this.withAlpha(colors[1 % colors.length], alpha * 1.15));
    grad.addColorStop(0.78, this.withAlpha(colors[2 % colors.length], alpha));
    grad.addColorStop(1, 'rgba(0,0,0,0)');

    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, spanW * 0.55, spanH * (0.88 + bass * 0.18), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** P1: Radial Spectrum — 32..64 FFT frequency band ring driven directly by Rust FFT bands */
  private drawRadialSpectrum(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    bands: number[],
    nowMs: number,
    dt: number,
    interludeBoost: number,
  ) {
    const count = this.radialBands; // 32 (Low), 48 (Balanced/High), 64 (Ultra)
    const baseR = Math.min(this.height * 0.33, 108) * (1 + bass * 0.1 + interludeBoost * 0.05);
    const maxLen = 40 * (1 + interludeBoost * 0.2);
    const t = nowMs * 0.003;
    this.wavePhase += dt * 0.35;

    ctx.save();
    ctx.lineCap = 'round';
    const half = count / 2;
    for (let i = 0; i < count; i++) {
      const mirror = i < half ? i : count - 1 - i;
      const norm = mirror / Math.max(1, half - 1);
      let rawVal = 0;
      if (bands.length > 0) {
        const bIdx = Math.min(bands.length - 1, Math.floor(norm * bands.length));
        rawVal = bands[bIdx] || 0;
      } else {
        const band = norm < 0.33 ? bass : norm < 0.7 ? mid : high;
        rawVal = band * (0.65 + 0.35 * Math.sin(t * 2.2 + mirror * 0.45));
      }
      const sm = rawVal > this.radialSmoothed[i] ? 0.55 : 0.24;
      this.radialSmoothed[i] = this.radialSmoothed[i] * (1 - sm) + Math.min(1, rawVal) * sm;

      const len = 3 + this.radialSmoothed[i] * maxLen;
      const angle = (Math.PI * 2 * i) / count - Math.PI * 0.5 + this.wavePhase * 0.15;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const x0 = cx + cosA * baseR;
      const y0 = cy + sinA * baseR;
      const x1 = cx + cosA * (baseR + len);
      const y1 = cy + sinA * (baseR + len);

      ctx.strokeStyle = this.withAlpha(
        this.radialSmoothed[i] > 0.68 ? '#ffffff' : preset.accentColor,
        Math.min(0.88, 0.25 + this.radialSmoothed[i] * 0.72),
      );
      ctx.lineWidth = count >= 64 ? 1.8 : 2.3;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawHiFiPeakBars(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    nowMs: number,
    dt: number,
    interludeBoost: number,
  ) {
    const count = this.specBars.length;
    const barW = 4;
    const gap = 7;
    const totalW = count * barW + (count - 1) * gap;
    const startX = cx - totalW / 2;
    const maxH = 36 * (1 + interludeBoost * 0.25);
    const t = nowMs * 0.0055;

    ctx.save();
    const barGrad = ctx.createLinearGradient(0, baseY, 0, baseY - maxH);
    barGrad.addColorStop(0, this.withAlpha(preset.accentColor, 0.35));
    barGrad.addColorStop(0.78, this.withAlpha(preset.accentColor, 0.92));
    barGrad.addColorStop(1, 'rgba(255, 255, 255, 0.95)');

    for (let i = 0; i < count; i++) {
      const distNorm = Math.abs((i - (count - 1) / 2) / ((count - 1) / 2));
      const bandVal =
        distNorm < 0.34
          ? bass
          : distNorm < 0.7
            ? bass * 0.32 + mid * 0.68
            : mid * 0.32 + high * 0.68;
      const wave = 0.64 + 0.36 * Math.sin(t * (1.8 + distNorm * 2.2) + i * 0.72);
      const target = Math.min(1, bandVal * wave * (1.18 - distNorm * 0.42));

      const smooth = target > this.specBars[i] ? 0.55 : 0.22;
      this.specBars[i] = this.specBars[i] * (1 - smooth) + target * smooth;

      if (this.specBars[i] >= this.peakCaps[i]) {
        this.peakCaps[i] = this.specBars[i];
        this.peakHold[i] = 0.18;
      } else if (this.peakHold[i] > 0) {
        this.peakHold[i] -= dt;
      } else {
        this.peakCaps[i] = Math.max(this.specBars[i], this.peakCaps[i] - dt * 0.92);
      }

      const h = Math.max(2, this.specBars[i] * maxH);
      const x = startX + i * (barW + gap);
      const edgeFade = 1 - distNorm * 0.52;
      const alpha = Math.min(0.88, 0.62 * edgeFade * (0.35 + this.specBars[i] * 0.95));
      if (alpha < 0.03) continue;

      ctx.globalAlpha = alpha;
      ctx.fillStyle = barGrad;
      ctx.fillRect(x, baseY - h, barW, h);

      const peakH = this.peakCaps[i] * maxH;
      if (peakH > 4.5) {
        const capY = baseY - peakH - 3.5;
        ctx.globalAlpha = Math.min(0.88, edgeFade * (0.35 + this.peakCaps[i] * 0.75));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, capY, barW, 2.2);
      }
    }
    ctx.restore();
  }

  private drawSilkWave(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    dt: number,
    interludeBoost: number,
  ) {
    const energy = Math.max(0.08, bass * 0.45 + mid * 0.45 + high * 0.25 + interludeBoost * 0.22);
    this.wavePhase += dt * (1.8 + energy * 3.2);

    const spanW = Math.min(this.width * 0.74, 720);
    const leftX = cx - spanW * 0.5;
    const rightX = cx + spanW * 0.5;
    const segments = 44;

    const layers = [
      {
        amp: (10 + energy * 22) * (1 + interludeBoost * 0.3),
        freq: 2.2,
        speed: 1.0,
        phaseOffset: 0,
        alpha: 0.52 + Math.min(0.28, energy * 0.35),
        lineWidth: 2.2,
        color: preset.accentColor,
        halo: true,
      },
      {
        amp: (7 + (mid * 0.7 + high * 0.4) * 18) * (1 + interludeBoost * 0.25),
        freq: 3.6,
        speed: -1.35,
        phaseOffset: 1.9,
        alpha: 0.32 + Math.min(0.22, energy * 0.25),
        lineWidth: 1.5,
        color: preset.primaryColor,
        halo: false,
      },
      {
        amp: (5 + bass * 16) * (1 + interludeBoost * 0.2),
        freq: 1.5,
        speed: 0.7,
        phaseOffset: 3.7,
        alpha: 0.22 + Math.min(0.18, energy * 0.2),
        lineWidth: 1.2,
        color: preset.accentColor,
        halo: false,
      },
    ];

    ctx.save();
    ctx.lineCap = 'round';
    for (const layer of layers) {
      const grad = ctx.createLinearGradient(leftX, baseY, rightX, baseY);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.18, this.withAlpha(layer.color, layer.alpha * 0.65));
      grad.addColorStop(0.5, this.withAlpha(layer.color, layer.alpha));
      grad.addColorStop(0.82, this.withAlpha(layer.color, layer.alpha * 0.65));
      grad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.beginPath();
      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        const x = leftX + u * spanW;
        const env = Math.sin(u * Math.PI);
        const envSq = env * env;
        const yOffset =
          Math.sin(u * Math.PI * 2 * layer.freq + this.wavePhase * layer.speed + layer.phaseOffset) *
            layer.amp *
            envSq +
          Math.cos(u * Math.PI * 3.1 - this.wavePhase * 0.8 + layer.phaseOffset) *
            (layer.amp * 0.28) *
            envSq;
        const y = baseY + yOffset;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      if (layer.halo) {
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.strokeStyle = grad;
        ctx.lineWidth = layer.lineWidth * 3.2;
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = layer.lineWidth;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCircularHalo(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    nowMs: number,
    dt: number,
    interludeBoost: number,
  ) {
    const count = this.haloBars.length;
    const baseR = Math.min(this.height * 0.34, 112) * (1 + bass * 0.09 + interludeBoost * 0.06);
    const maxSpike = 32 * (1 + interludeBoost * 0.25);
    const t = nowMs * 0.0022;
    this.wavePhase += dt * (0.45 + bass * 0.9);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
    ctx.strokeStyle = this.withAlpha(preset.accentColor, 0.16 + bass * 0.14);
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
    ctx.strokeStyle = this.withAlpha(preset.accentColor, 0.42 + bass * 0.22);
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.lineCap = 'round';
    const half = count / 2;
    for (let i = 0; i < count; i++) {
      const mirrorIdx = i < half ? i : count - 1 - i;
      const norm = mirrorIdx / (half - 1);
      const bandVal =
        norm < 0.33
          ? bass
          : norm < 0.68
            ? bass * 0.35 + mid * 0.65
            : mid * 0.3 + high * 0.7;
      const wave = 0.62 + 0.38 * Math.sin(t * 2.4 + mirrorIdx * 0.55);
      const target = Math.min(1, bandVal * wave * (1.12 - norm * 0.28));
      const smooth = target > this.haloBars[i] ? 0.5 : 0.2;
      this.haloBars[i] = this.haloBars[i] * (1 - smooth) + target * smooth;

      const spike = 3 + this.haloBars[i] * maxSpike;
      const angle = (Math.PI * 2 * i) / count - Math.PI * 0.5 + this.wavePhase * 0.18;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const x0 = cx + cosA * (baseR + 3);
      const y0 = cy + sinA * (baseR + 3);
      const x1 = cx + cosA * (baseR + 3 + spike);
      const y1 = cy + sinA * (baseR + 3 + spike);

      const alpha = Math.min(0.82, 0.24 + this.haloBars[i] * 0.65);
      ctx.strokeStyle = this.withAlpha(this.haloBars[i] > 0.65 ? '#ffffff' : preset.accentColor, alpha);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Aurora Wave — multi-color Northern Lights ribbons */
  private drawAuroraWave(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    dt: number,
    interludeBoost: number,
  ) {
    const energy = Math.max(0.1, bass * 0.45 + mid * 0.4 + high * 0.25 + interludeBoost * 0.2);
    this.wavePhase += dt * (0.95 + energy * 1.4);
    const spanW = Math.min(this.width * 0.86, 860);
    const leftX = cx - spanW * 0.5;
    const rightX = cx + spanW * 0.5;
    const segs = 36;

    const ribbons = [
      { c1: preset.accentColor, c2: '#38BDF8', amp: 16 + energy * 24, freq: 1.4, shift: 0, alpha: 0.26, thick: 22 },
      { c1: '#A855F7', c2: '#34D399', amp: 12 + mid * 22, freq: 2.1, shift: 2.2, alpha: 0.2, thick: 16 },
      { c1: '#F472B6', c2: preset.accentColor, amp: 8 + high * 18, freq: 2.9, shift: 4.1, alpha: 0.16, thick: 10 },
    ];

    ctx.save();
    ctx.lineCap = 'round';
    for (const r of ribbons) {
      const grad = ctx.createLinearGradient(leftX, baseY, rightX, baseY);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.25, this.withAlpha(r.c1, r.alpha));
      grad.addColorStop(0.75, this.withAlpha(r.c2, r.alpha));
      grad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const x = leftX + u * spanW;
        const env = Math.sin(u * Math.PI);
        const y = baseY + Math.sin(u * Math.PI * 2 * r.freq + this.wavePhase + r.shift) * r.amp * env * env;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = r.thick;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Orbit Rings — 3 rhythmic tilted orbital rings with glowing satellites */
  private drawOrbitRings(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    nowMs: number,
    dt: number,
    interludeBoost: number,
  ) {
    this.wavePhase += dt * (1.2 + bass * 2.1);
    const t = nowMs * 0.0014;
    const rings = [
      { rx: Math.min(this.width * 0.3, 280) * (1 + bass * 0.12), ry: 52 * (1 + bass * 0.15), rot: 0.18, speed: 1.0, color: preset.accentColor, alpha: 0.45 },
      { rx: Math.min(this.width * 0.24, 220) * (1 + mid * 0.1), ry: 68 * (1 + mid * 0.12), rot: -0.24, speed: -1.35, color: '#38BDF8', alpha: 0.35 },
      { rx: Math.min(this.width * 0.18, 165) * (1 + high * 0.12 + interludeBoost * 0.08), ry: 42, rot: 0.42, speed: 1.75, color: '#ffffff', alpha: 0.3 },
    ];

    ctx.save();
    for (const ring of rings) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ring.rot + Math.sin(t * 0.6) * 0.06);

      ctx.strokeStyle = this.withAlpha(ring.color, ring.alpha * 0.4);
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, ring.rx, ring.ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = this.withAlpha(ring.color, ring.alpha);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, ring.rx, ring.ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Orbiting glowing node
      const ang = this.wavePhase * ring.speed;
      const nx = Math.cos(ang) * ring.rx;
      const ny = Math.sin(ang) * ring.ry;
      ctx.fillStyle = this.withAlpha(ring.color, 0.32);
      ctx.beginPath();
      ctx.arc(nx, ny, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(nx, ny, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
    ctx.restore();
  }

  /** Spectrum Ribbon — filled mirrored frequency wave ribbon */
  private drawSpectrumRibbon(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    high: number,
    nowMs: number,
    dt: number,
    interludeBoost: number,
  ) {
    this.wavePhase += dt * (2.0 + bass * 2.5);
    const spanW = Math.min(this.width * 0.76, 760);
    const leftX = cx - spanW * 0.5;
    const rightX = cx + spanW * 0.5;
    const segs = 40;
    const maxH = (22 + bass * 26) * (1 + interludeBoost * 0.25);
    const t = nowMs * 0.004;

    const grad = ctx.createLinearGradient(leftX, baseY, rightX, baseY);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.2, this.withAlpha(preset.accentColor, 0.35));
    grad.addColorStop(0.5, this.withAlpha('#ffffff', 0.48));
    grad.addColorStop(0.8, this.withAlpha(preset.accentColor, 0.35));
    grad.addColorStop(1, 'rgba(0,0,0,0)');

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const x = leftX + u * spanW;
      const dist = Math.abs(u - 0.5) * 2;
      const band = dist < 0.35 ? bass : dist < 0.7 ? mid : high;
      const env = Math.sin(u * Math.PI);
      const h = (4 + band * maxH * (0.65 + 0.35 * Math.sin(t * 2 + i * 0.55))) * env;
      if (i === 0) ctx.moveTo(x, baseY - h);
      else ctx.lineTo(x, baseY - h);
    }
    for (let i = segs; i >= 0; i--) {
      const u = i / segs;
      const x = leftX + u * spanW;
      const dist = Math.abs(u - 0.5) * 2;
      const band = dist < 0.35 ? bass : dist < 0.7 ? mid : high;
      const env = Math.sin(u * Math.PI);
      const h = (4 + band * maxH * 0.55 * (0.65 + 0.35 * Math.cos(t * 2 + i * 0.55))) * env;
      ctx.lineTo(x, baseY + h);
    }
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  /** Starfield — depth-projected audio-reactive stars */
  private drawStarfield(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    preset: ThemePreset,
    bass: number,
    high: number,
    dt: number,
  ) {
    const boost = 0.45 + bass * 2.4;
    ctx.save();
    for (const s of this.stars) {
      s.z -= dt * s.speed * boost;
      if (s.z <= 0.04) {
        s.x = (Math.random() - 0.5) * 2;
        s.y = (Math.random() - 0.5) * 2;
        s.z = 1.0;
      }
      const px = cx + (s.x / s.z) * (this.width * 0.36);
      const py = cy + (s.y / s.z) * (this.height * 0.42);
      if (px < 0 || px > this.width || py < 0 || py > this.height) {
        s.z = 1.0;
        continue;
      }
      const depth = 1 - s.z;
      const r = 0.8 + depth * (2.2 + high * 1.4);
      const a = Math.min(0.9, depth * 0.85);
      ctx.fillStyle = this.withAlpha(depth > 0.72 ? '#ffffff' : preset.accentColor, a);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Neon Grid — retro synthwave perspective horizon grid */
  private drawNeonGrid(
    ctx: CanvasRenderingContext2D,
    cx: number,
    height: number,
    preset: ThemePreset,
    bass: number,
    dt: number,
  ) {
    const horizonY = height * 0.56;
    const bottomY = height - 4;
    const span = Math.min(this.width * 0.82, 880);
    this.gridOffset = (this.gridOffset + dt * (0.9 + bass * 2.4)) % 1;

    ctx.save();
    // Horizon glow line
    const hGrad = ctx.createLinearGradient(cx - span * 0.5, horizonY, cx + span * 0.5, horizonY);
    hGrad.addColorStop(0, 'rgba(0,0,0,0)');
    hGrad.addColorStop(0.5, this.withAlpha(preset.accentColor, 0.55 + bass * 0.3));
    hGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.strokeStyle = hGrad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - span * 0.5, horizonY);
    ctx.lineTo(cx + span * 0.5, horizonY);
    ctx.stroke();

    // Perspective vertical rays
    const cols = 10;
    ctx.lineWidth = 1;
    for (let i = -cols / 2; i <= cols / 2; i++) {
      const ratio = i / (cols / 2);
      const topX = cx + ratio * (span * 0.24);
      const botX = cx + ratio * (span * 0.52);
      const alpha = (1 - Math.abs(ratio) * 0.72) * (0.26 + bass * 0.22);
      ctx.strokeStyle = this.withAlpha(preset.accentColor, alpha);
      ctx.beginPath();
      ctx.moveTo(topX, horizonY);
      ctx.lineTo(botX, bottomY);
      ctx.stroke();
    }

    // Scrolling horizontal depth lines
    const rows = 6;
    for (let r = 0; r < rows; r++) {
      const prog = ((r + this.gridOffset) / rows);
      const eased = prog * prog;
      const y = horizonY + eased * (bottomY - horizonY);
      const halfW = span * (0.24 + eased * 0.28);
      const alpha = (0.14 + eased * 0.32) * (1 + bass * 0.4);
      ctx.strokeStyle = this.withAlpha(preset.accentColor, Math.min(0.65, alpha));
      ctx.beginPath();
      ctx.moveTo(cx - halfW, y);
      ctx.lineTo(cx + halfW, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Minimal Line — ultra-thin distraction-free audio hairline */
  private drawMinimalLine(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    preset: ThemePreset,
    bass: number,
    mid: number,
    dt: number,
  ) {
    this.wavePhase += dt * (1.6 + mid * 2.2);
    const spanW = Math.min(this.width * 0.58, 540);
    const leftX = cx - spanW * 0.5;
    const rightX = cx + spanW * 0.5;
    const segs = 36;
    const amp = 3 + (bass * 0.5 + mid * 0.7) * 12;

    const grad = ctx.createLinearGradient(leftX, baseY, rightX, baseY);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.2, this.withAlpha(preset.accentColor, 0.55));
    grad.addColorStop(0.5, 'rgba(255,255,255,0.75)');
    grad.addColorStop(0.8, this.withAlpha(preset.accentColor, 0.55));
    grad.addColorStop(1, 'rgba(0,0,0,0)');

    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const x = leftX + u * spanW;
      const env = Math.sin(u * Math.PI);
      const y = baseY + Math.sin(u * Math.PI * 3 + this.wavePhase) * amp * env * env;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private withAlpha(hexOrRgba: string, alpha: number): string {
    const a = Math.max(0, Math.min(1, alpha)).toFixed(3);
    if (hexOrRgba.startsWith('#')) {
      let hex = hexOrRgba.slice(1);
      if (hex.length === 3) {
        hex = hex
          .split('')
          .map((c) => c + c)
          .join('');
      }
      if (hex.length === 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${a})`;
      }
    }
    return `rgba(255, 255, 255, ${a})`;
  }
}
