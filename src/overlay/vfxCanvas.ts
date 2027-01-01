import type { AudioMetrics, ThemePreset } from '../types';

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
  kind: 'ember' | 'bokeh' | 'spark' | 'firefly' | 'petal';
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

const BAR_COUNT = 28;

export class OverlayVfxCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 1160;
  private height = 340;
  private renderScale = 1;
  private maxParticles = 64;
  private allowShockwaves = true;
  private quality = 'high';

  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private glitchSlices: GlitchSlice[] = [];
  private specBars: number[] = new Array(BAR_COUNT).fill(0);
  private peakCaps: number[] = new Array(BAR_COUNT).fill(0);
  private peakHold: number[] = new Array(BAR_COUNT).fill(0);
  private haloBars: number[] = new Array(48).fill(0);
  private wavePhase = 0;
  private lastShockwaveMs = 0;
  private lastFrameMs = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Could not acquire 2D context for VFX canvas');
    }
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  public setQuality(quality: string) {
    if (this.quality === quality) return;
    this.quality = quality;
    if (quality === 'low') {
      this.maxParticles = 18;
      this.allowShockwaves = false;
      this.renderScale = 0.75;
    } else if (quality === 'balanced') {
      this.maxParticles = 40;
      this.allowShockwaves = true;
      this.renderScale = 1;
    } else if (quality === 'ultra') {
      this.maxParticles = 96;
      this.allowShockwaves = true;
      this.renderScale = Math.min(window.devicePixelRatio || 1, 1.5);
    } else {
      // high (default)
      this.maxParticles = 64;
      this.allowShockwaves = true;
      this.renderScale = 1;
    }
    if (this.particles.length > this.maxParticles) {
      this.particles.length = this.maxParticles;
    }
    this.resize();
  }

  public getParticleCount(): number {
    return this.particles.length;
  }

  public clear() {
    this.particles.length = 0;
    this.shockwaves.length = 0;
    this.glitchSlices.length = 0;
    this.specBars.fill(0);
    this.peakCaps.fill(0);
    this.peakHold.fill(0);
    this.haloBars.fill(0);
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  public resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(320, Math.round(rect.width || window.innerWidth));
    this.height = Math.max(180, Math.round(rect.height || window.innerHeight));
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
  ) {
    if (intensity <= 0.05) return;
    const style = preset.animationStyle;
    const spreadX = Math.max(24, Math.min(wordWidth * 0.9, 180));
    const power = Math.min(1.4, intensity * (0.85 + beatPulse * 0.55));

    if (style === 'slam' || style === 'impact') {
      // Rap / Rock: sharp fiery embers & sparks kicking off the word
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
      // EDM: crisp neon laser sparks darting outward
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
      // Ballad: warm stardust & soft lantern bokeh rising from the active word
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
      // Chill / Lo-fi: glowing fireflies drifting gently sideways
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
      // V-Pop / Acoustic (silk): delicate glowing petals & light motes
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
   * Triggers brief horizontal cyber/concert glitch slices across the lyric band on heavy drops.
   */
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

  public triggerLineBurst(preset: ThemePreset, intensity: number) {
    if (intensity <= 0.05) return;
    const cx = this.width * 0.5;
    const cy = this.height * 0.52;
    const style = preset.animationStyle;

    if (style === 'slam' || style === 'impact' || style === 'pulse') {
      if (this.allowShockwaves) {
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

      const count = Math.round(12 * Math.min(1.3, intensity));
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
        const speed = 110 + Math.random() * 210;
        this.pushParticle({
          x: cx + (Math.random() - 0.5) * 240,
          y: cy + (Math.random() - 0.5) * 36,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed * 0.55 - 35,
          size: style === 'pulse' ? 2.2 + Math.random() * 2.5 : 2 + Math.random() * 3.2,
          alpha: 0.9,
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
    visualizerStyle = 'auto',
    particleDensity = 1.0,
  ) {
    const dt = Math.min(0.05, Math.max(0.004, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    if (reactivity <= 0.02 && visualizerStyle === 'off') {
      this.particles.length = 0;
      this.shockwaves.length = 0;
      this.glitchSlices.length = 0;
      return;
    }

    const cx = this.width * 0.5;
    const cy = this.height * 0.52;
    const style = preset.animationStyle;
    const bass = audio.active ? audio.bass * reactivity : 0;
    const mid = audio.active ? audio.mid * reactivity : 0;
    const high = audio.active ? audio.high * reactivity : 0;
    const pulse = audio.active ? audio.beatPulse * reactivity : 0;

    // 1. Ambient soft aura glow behind lyrics
    const auraRadius =
      Math.min(this.width * 0.44, 360) * (0.85 + bass * 0.35 + pulse * 0.18 + interludeBoost * 0.12);
    const auraAlpha = Math.min(
      0.34,
      (0.08 + bass * 0.14 + pulse * 0.12 + interludeBoost * 0.05) * Math.min(1.2, reactivity),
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

    // 2. Beat-triggered shockwave & embers for high-energy genres
    if (
      this.allowShockwaves &&
      (style === 'slam' || style === 'pulse' || style === 'impact') &&
      pulse > 0.42 &&
      nowMs - this.lastShockwaveMs > 290
    ) {
      this.lastShockwaveMs = nowMs;
      this.shockwaves.push({
        x: cx,
        y: cy,
        radius: 36,
        maxRadius: Math.min(this.width * 0.46, 420),
        alpha: Math.min(0.45, 0.24 + pulse * 0.25),
        color: preset.accentColor,
        lineWidth: style === 'pulse' ? 2.2 : 2.8,
      });

      const burst = Math.round((style === 'slam' ? 6 : 8) * Math.min(1.6, Math.max(0, particleDensity)));
      for (let i = 0; i < burst; i++) {
        this.pushParticle({
          x: cx + (Math.random() - 0.5) * Math.min(this.width * 0.55, 520),
          y: cy + 32 + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * 90,
          vy: -75 - Math.random() * 145,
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

    // 3. Continuous ambient particles (scaled by particleDensity)
    const maxAmbient = Math.round(44 * Math.min(1.6, Math.max(0, particleDensity)));
    if (
      particleDensity > 0.02 &&
      this.particles.length < maxAmbient &&
      Math.random() < (style === 'bloom' || style === 'drift' ? 0.22 : 0.12) * Math.min(1.5, particleDensity)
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
        vx: (Math.random() - 0.5) * (kind === 'bokeh' ? 14 : 36),
        vy: kind === 'bokeh' ? -10 - Math.random() * 16 : -22 - Math.random() * 38,
        size: kind === 'bokeh' ? 6 + Math.random() * 12 : 2 + Math.random() * 3,
        alpha: kind === 'bokeh' ? 0.24 : 0.58,
        life: 0,
        maxLife: kind === 'bokeh' ? 2.6 + Math.random() * 1.8 : 1.4 + Math.random() * 1.2,
        color: Math.random() < 0.25 ? '#ffffff' : preset.accentColor,
        kind,
        phase: Math.random() * Math.PI * 2,
      });
    }

    // 4. Genre-Specific or User-Selected Audio Visualizer
    const isEnergetic = style === 'pulse' || style === 'slam' || style === 'impact';
    const visMode =
      visualizerStyle === 'bars' ||
      visualizerStyle === 'silk' ||
      visualizerStyle === 'halo' ||
      visualizerStyle === 'off'
        ? visualizerStyle
        : isEnergetic
          ? 'bars'
          : 'silk';

    if (visMode === 'bars') {
      this.drawHiFiPeakBars(
        ctx,
        cx,
        this.height - 24,
        preset,
        bass,
        mid,
        high,
        nowMs,
        dt,
        interludeBoost,
      );
    } else if (visMode === 'silk') {
      this.drawSilkWave(
        ctx,
        cx,
        this.height - 34,
        preset,
        bass,
        mid,
        high,
        dt,
        interludeBoost,
      );
    } else if (visMode === 'halo') {
      this.drawCircularHalo(
        ctx,
        cx,
        cy,
        preset,
        bass,
        mid,
        high,
        nowMs,
        dt,
        interludeBoost,
      );
    }

    // 5. Draw & update shockwaves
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

    // 6. Draw & update glitch slices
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

    // 7. Draw & update particles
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
        pt.vx * dt + Math.sin(nowMs * 0.002 + pt.phase) * (pt.kind === 'firefly' ? 18 : 6) * dt;
      pt.y += pt.vy * dt;
      if (pt.kind === 'ember' || pt.kind === 'spark') {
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
        // Fast 2-pass soft halo + crisp core (avoids expensive Canvas shadowBlur)
        ctx.fillStyle = this.withAlpha(pt.color, a * 0.28);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * 2.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = this.withAlpha(pt.color, a);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /**
   * Hi-Fi Mirrored Peak-Cap Spectrum Bars (EDM / Rap / Rock).
   */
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
    // Single shared vertical gradient for all bars (zero per-bar allocations)
    const barGrad = ctx.createLinearGradient(0, baseY, 0, baseY - maxH);
    barGrad.addColorStop(0, this.withAlpha(preset.accentColor, 0.35));
    barGrad.addColorStop(0.78, this.withAlpha(preset.accentColor, 0.92));
    barGrad.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
    const capColor = '#ffffff';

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
        ctx.fillStyle = capColor;
        ctx.fillRect(x, capY, barW, 2.2);
      }
    }
    ctx.restore();
  }

  /**
   * Fluid Silk Ribbon / Multi-Layer Audio Sine Waves (Ballad / V-Pop / Chill).
   */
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

  /**
   * Circular Halo / Sci-Fi Orbit Ring Visualizer behind the lyrics.
   * Uses fast 2-pass strokes with zero shadowBlur for silky 60fps performance.
   */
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
    // Subtle inner luminous orbit ring (2-pass soft halo + crisp core)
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

    // Symmetrical mirrored radial spectrum spikes around the orbit ring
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
      ctx.strokeStyle = this.withAlpha(
        this.haloBars[i] > 0.65 ? '#ffffff' : preset.accentColor,
        alpha,
      );
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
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
