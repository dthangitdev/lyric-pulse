import gsap from 'gsap';
import type {
  AudioMetrics,
  FullStatePayload,
  LyricLine,
  ParsedLyrics,
  ThemePreset,
} from '../types';
import { DEFAULT_PRESETS } from '../presets/defaultPresets';
import { resolveVfxScene, type ResolvedVfxScene } from '../presets/scenes';
import { findActiveLineIndex, parseLrc } from '../services/lrcParser';
import { bridge, isTauriEnv } from '../services/bridge';
import { DEMO_TRACKS, synthesizeDemoAudio } from '../services/demoEngine';
import { OverlayVfxCanvas } from './vfxCanvas';

export class OverlayRenderer {
  private root: HTMLElement;
  private stageEl!: HTMLElement;
  private shellEl!: HTMLElement;
  private ghostLineEl!: HTMLElement;
  private microBarEl!: HTMLElement;
  private vinylDiscEl!: HTMLElement;
  private vinylArtEl!: HTMLImageElement;
  private genreTagEl!: HTMLElement;
  private trackLabelEl!: HTMLElement;
  private beatBars!: HTMLElement[];
  private prevLineEl!: HTMLElement;
  private currentLineEl!: HTMLElement;
  private nextLineEl!: HTMLElement;
  private nextLine2El!: HTMLElement;
  private vfx!: OverlayVfxCanvas;

  private state: FullStatePayload | null = null;
  private activePreset: ThemePreset = DEFAULT_PRESETS[5];
  private activeScene: ResolvedVfxScene = {
    textEffect: 'lightSweep',
    lineTransition: 'morph',
    visualizerStyle: 'silk',
    fxShockwave: true,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: true,
    fxEnergyCurve: true,
    fxIntensity: 0.85,
    fxGradientFlow: true,
    fxGradientFlowIntensity: 0.75,
    fxMotionTrails: false,
    fxMotionTrailsIntensity: 0.75,
    fxSoftSpotlight: true,
    fxSoftSpotlightIntensity: 0.75,
    fxFreqParticles: true,
    fxFreqParticlesIntensity: 0.75,
    motionReduction: false,
  };
  private parsedLyrics: ParsedLyrics = { isSynced: false, fileOffsetMs: 0, lines: [] };
  private activeLineIndex = -2;
  private lastActiveWordIndex = -1;
  private previousLineText = '';
  private currentWordEls: HTMLElement[] = [];
  private interludeDotEls: HTMLElement[] = [];
  private isInterludeActive = false;
  private lastGlitchMs = 0;
  private glitchResetTimer: number | null = null;
  private lastGlowRounded = -1;
  private lastChromaKey = '';
  private wordProgressCache: number[] = [];

  private audio: AudioMetrics = {
    bass: 0,
    mid: 0,
    high: 0,
    rms: 0,
    beatPulse: 0,
    bpm: 0,
    active: false,
    suggestedPreset: null,
  };

  private lastLyricSignature = '';
  private lastPresetId = '';
  private rafId = 0;
  private pausedSinceMs: number | null = null;
  private isSleeping = false;
  private lastTickPerf = 0;
  private frameAccumMs = 0;
  private perfFrames = 0;
  private perfWindowStart = performance.now();
  private perfFrameTimeAccum = 0;
  private slowSecStreak = 0;
  private effectiveQuality = 'high';
  private currentTargetFps = 60;
  private demoStartTimeMs = performance.now();
  private currentDemoTrackId = DEMO_TRACKS[0].id;

  constructor(root: HTMLElement) {
    this.root = root;
    this.mountDom();
  }

  private mountDom() {
    const inBrowser = !isTauriEnv();
    if (inBrowser) {
      document.body.classList.add('browser-preview');
    }

    this.root.innerHTML = `
      ${inBrowser ? '<div class="preview-wallpaper-orb"></div>' : ''}
      <canvas class="vfx-canvas" id="vfx-canvas"></canvas>
      ${
        inBrowser
          ? `<div class="preview-toolbar" id="preview-toolbar">
              <span style="opacity:.72;padding:0 4px;">Demo Live Wallpaper:</span>
              <button data-demo="demo-rap" class="active">Rap</button>
              <button data-demo="demo-ballad">Ballad</button>
              <button data-demo="demo-edm">EDM</button>
              <button data-demo="demo-chill">Chill</button>
              <a href="/control.html" target="_blank">Control Center ↗</a>
            </div>`
          : ''
      }
      <div class="overlay-stage" id="overlay-stage">
        <div class="reposition-bar" id="reposition-bar">
          <span>Chế độ di chuyển Overlay — kéo để đặt vị trí trên Live Wallpaper</span>
          <button class="reposition-btn" id="lock-overlay-btn">Lưu & Khóa xuyên chuột</button>
        </div>

        <div class="lyric-shell" id="lyric-shell">
          <div class="lyric-ghost-line" id="lyric-ghost-line" aria-hidden="true"></div>

          <div class="track-micro-bar" id="track-micro-bar">
            <span class="vinyl-disc" id="vinyl-disc" aria-hidden="true">
              <img id="vinyl-art" alt="" />
              <span class="vinyl-hole"></span>
            </span>
            <span class="genre-tag-pill" id="genre-tag">POP</span>
            <span class="micro-sep">•</span>
            <span id="track-label">LyricPulse</span>
            <span class="beat-bars" id="beat-bars">
              <span></span><span></span><span></span>
            </span>
          </div>

          <div class="lyric-prev-line" id="lyric-prev-line" aria-hidden="true"></div>

          <div class="lyric-current-wrap">
            <div class="lyric-current-line" id="lyric-current-line"></div>
          </div>

          <div class="lyric-next-line" id="lyric-next-line"></div>
          <div class="lyric-next-line-2" id="lyric-next-line-2" aria-hidden="true"></div>
        </div>
      </div>
    `;

    this.stageEl = this.root.querySelector('#overlay-stage')!;
    this.shellEl = this.root.querySelector('#lyric-shell')!;
    this.ghostLineEl = this.root.querySelector('#lyric-ghost-line')!;
    this.microBarEl = this.root.querySelector('#track-micro-bar')!;
    this.vinylDiscEl = this.root.querySelector('#vinyl-disc')!;
    this.vinylArtEl = this.root.querySelector('#vinyl-art')!;
    this.genreTagEl = this.root.querySelector('#genre-tag')!;
    this.trackLabelEl = this.root.querySelector('#track-label')!;
    this.beatBars = Array.from(this.root.querySelectorAll('#beat-bars span'));
    this.prevLineEl = this.root.querySelector('#lyric-prev-line')!;
    this.currentLineEl = this.root.querySelector('#lyric-current-line')!;
    this.nextLineEl = this.root.querySelector('#lyric-next-line')!;
    this.nextLine2El = this.root.querySelector('#lyric-next-line-2')!;
    this.vfx = new OverlayVfxCanvas(this.root.querySelector('#vfx-canvas')!);

    // Dragging in interactive reposition mode
    this.stageEl.addEventListener('mousedown', (ev) => {
      if (!this.state || this.state.config.clickThrough) return;
      if ((ev.target as HTMLElement).closest('button')) return;
      void bridge.startOverlayDrag();
    });

    const lockBtn = this.root.querySelector('#lock-overlay-btn');
    lockBtn?.addEventListener('click', async () => {
      await bridge.saveCustomOverlayBounds();
      await bridge.toggleClickThrough();
    });

    // Browser preview quick demo switcher
    const toolbar = this.root.querySelector('#preview-toolbar');
    toolbar?.addEventListener('click', async (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-demo]');
      if (!btn) return;
      const demoId = btn.dataset.demo!;
      this.currentDemoTrackId = demoId;
      this.demoStartTimeMs = performance.now();
      toolbar.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const next = await bridge.selectDemoTrack(demoId);
      this.applyState(next);
    });
  }

  public applyState(state: FullStatePayload) {
    this.state = state;
    const basePreset =
      state.presets.find((p) => p.id === state.activePresetId) ||
      state.presets[0] ||
      DEFAULT_PRESETS[5];

    // Build effective preset applying Adaptive Album Color & VFX Studio overrides
    const adaptiveHex =
      state.config.adaptiveAlbumColor && state.albumAccentColor ? state.albumAccentColor : null;
    const effectiveAccent = adaptiveHex || basePreset.accentColor;
    const effectiveGlow = adaptiveHex
      ? this.hexToRgba(adaptiveHex, 0.56)
      : basePreset.glowColor;
    const effectiveFont = state.config.fontFamilyOverride?.trim()
      ? `${state.config.fontFamilyOverride}, 'Be Vietnam Pro', 'Segoe UI', sans-serif`
      : basePreset.fontFamily;
    const effectiveHighlight =
      state.config.wordHighlightOverride && state.config.wordHighlightOverride !== 'auto'
        ? state.config.wordHighlightOverride
        : basePreset.wordHighlightMode || 'karaoke';

    const preset: ThemePreset = {
      ...basePreset,
      fontFamily: effectiveFont,
      accentColor: effectiveAccent,
      glowColor: effectiveGlow,
      wordHighlightMode: effectiveHighlight,
    };
    this.activePreset = preset;
    this.activeScene = resolveVfxScene(state.config, state.activePresetId);

    // Reposition mode frame, Cinematic 3-line mode, Glass Pill, Readability Mode & Quality Preset
    this.stageEl.classList.toggle('reposition-mode', !state.config.clickThrough);
    this.stageEl.classList.toggle('motion-reduced', this.activeScene.motionReduction);
    this.stageEl.classList.toggle('readability-mode', Boolean(state.config.readabilityMode));
    this.shellEl.classList.toggle('cinematic-mode', Boolean(state.config.cinematicMultiLine));
    this.shellEl.classList.toggle('glass-pill', Boolean(state.config.glassBackdrop));
    this.effectiveQuality = state.config.qualityPreset || 'high';
    this.slowSecStreak = 0;
    this.vfx.setQuality(this.effectiveQuality);
    this.syncPlaybackSleepState();

    // Apply CSS variables from effective Theme Preset + user config
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--lp-font', preset.fontFamily);
    rootStyle.setProperty('--lp-font-secondary', preset.secondaryFontFamily);
    rootStyle.setProperty('--lp-weight', String(preset.fontWeight));
    rootStyle.setProperty('--lp-size', `${preset.fontSizePx}px`);
    rootStyle.setProperty('--lp-tracking', preset.letterSpacing);
    rootStyle.setProperty('--lp-leading', String(preset.lineHeight));
    rootStyle.setProperty('--lp-transform', preset.textTransform);
    rootStyle.setProperty('--lp-align', preset.textAlign);
    rootStyle.setProperty('--lp-primary', preset.primaryColor);
    rootStyle.setProperty('--lp-secondary', preset.secondaryColor);
    rootStyle.setProperty('--lp-accent', preset.accentColor);
    rootStyle.setProperty('--lp-glow-color', preset.glowColor);
    rootStyle.setProperty('--lp-glow-strength', `${preset.glowStrength}px`);
    rootStyle.setProperty('--lp-shadow', preset.shadow);
    rootStyle.setProperty('--lp-backdrop-blur', `${preset.backdropBlur}px`);
    rootStyle.setProperty('--lp-backdrop-color', preset.backdropColor);
    rootStyle.setProperty('--lp-scale', String(state.config.scale));
    rootStyle.setProperty('--lp-opacity', String(state.config.opacity));
    rootStyle.setProperty('--lp-max-width', `${state.config.maxWidthPx}px`);

    this.shellEl.classList.toggle('align-left', preset.textAlign === 'left');
    this.shellEl.classList.toggle('align-right', preset.textAlign === 'right');

    // Word highlight mode + v0.6 Text Effect class
    this.currentLineEl.classList.remove(
      'mode-pop',
      'mode-glow',
      'mode-karaoke',
      'mode-underline',
      'fx-liquidInk',
      'fx-neonTrace',
      'fx-chromaticGlitch',
      'fx-glassRefraction',
      'fx-waveTypography',
      'fx-goldenDust',
      'fx-elasticBounce',
      'fx-lightSweep',
    );
    this.currentLineEl.classList.add(`mode-${effectiveHighlight}`);
    this.currentLineEl.classList.add(`fx-${this.activeScene.textEffect}`);

    // Track badge, Spinning Vinyl & Multi-Line visibility
    this.microBarEl.classList.toggle('hidden', !state.config.showTrackBadge || !state.track);
    this.vinylDiscEl.classList.toggle('hidden', !state.config.showSpinningVinyl);
    this.vinylDiscEl.classList.toggle('playing', Boolean(state.track?.isPlaying));
    if (state.albumArtDataUrl) {
      if (this.vinylArtEl.src !== state.albumArtDataUrl) {
        this.vinylArtEl.src = state.albumArtDataUrl;
      }
      this.vinylArtEl.classList.add('has-art');
    } else {
      this.vinylArtEl.removeAttribute('src');
      this.vinylArtEl.classList.remove('has-art');
    }

    const showCinematic = Boolean(state.config.cinematicMultiLine);
    const showUpcoming = Boolean(state.config.showUpcomingLine);
    this.prevLineEl.classList.toggle('hidden', !showCinematic);
    this.nextLineEl.classList.toggle('hidden', !showUpcoming);
    this.nextLine2El.classList.toggle('hidden', !showCinematic || !showUpcoming);

    if (state.track) {
      const artistPart = state.track.cleanArtist ? `${state.track.cleanArtist} — ` : '';
      this.trackLabelEl.textContent = `${artistPart}${state.track.cleanTitle}`;
    } else {
      this.trackLabelEl.textContent = 'LyricPulse';
    }
    this.genreTagEl.textContent = preset.shortLabel || preset.name;

    // Re-parse LRC only when selected lyric candidate changes
    const selectedCand =
      state.candidates.find((c) => c.id === state.selectedLyricId) || state.candidates[0] || null;
    const sig = selectedCand
      ? `${state.track?.trackKey || ''}::${selectedCand.id}::${selectedCand.syncedLyrics?.length || 0}`
      : `${state.track?.trackKey || ''}::none`;

    if (sig !== this.lastLyricSignature) {
      this.lastLyricSignature = sig;
      this.parsedLyrics = selectedCand
        ? parseLrc(selectedCand.syncedLyrics, selectedCand.plainLyrics)
        : { isSynced: false, fileOffsetMs: 0, lines: [] };
      this.activeLineIndex = -2;
      this.lastActiveWordIndex = -1;
      this.isInterludeActive = false;
      this.interludeDotEls = [];
      if (state.track?.trackKey.startsWith('demo_')) {
        this.demoStartTimeMs = performance.now();
      }
    }

    // Re-trigger line entrance animation smoothly when preset changes live
    if (this.lastPresetId && this.lastPresetId !== preset.id && this.activeLineIndex >= 0) {
      const line = this.parsedLyrics.lines[this.activeLineIndex];
      if (line) {
        this.renderActiveLine(
          line,
          this.parsedLyrics.lines[this.activeLineIndex + 1] || null,
          this.parsedLyrics.lines[this.activeLineIndex - 1] || null,
          this.parsedLyrics.lines[this.activeLineIndex + 2] || null,
        );
      }
    }
    this.lastPresetId = preset.id;
  }

  public applyPlaybackTick(track: FullStatePayload['track']) {
    if (!this.state || !track) return;
    this.state.track = track;
    this.vinylDiscEl.classList.toggle('playing', Boolean(track.isPlaying));
    this.syncPlaybackSleepState();
  }

  public applyAudioMetrics(metrics: AudioMetrics) {
    this.audio = metrics;
  }

  public startLoop() {
    this.ensureLoopRunning();
  }

  private ensureLoopRunning() {
    if (this.rafId !== 0) return;
    this.lastTickPerf = performance.now();
    this.frameAccumMs = 0;
    const tick = (nowPerf: number) => {
      if (this.isSleeping) {
        this.rafId = 0;
        return;
      }
      this.rafId = requestAnimationFrame(tick);

      // P0: Time-accumulator frame pacing accurately caps 60 or 30 FPS across 60/75/120/144/165/240 Hz monitors
      const dtTick = Math.min(100, Math.max(0, nowPerf - this.lastTickPerf));
      this.lastTickPerf = nowPerf;

      const quality = this.effectiveQuality;
      const adaptive = this.state?.config.adaptiveFps ?? true;
      const isCalm =
        !this.audio.active || (this.audio.rms < 0.08 && this.audio.beatPulse < 0.16 && !this.isInterludeActive);
      const targetFps = quality === 'low' || (adaptive && isCalm) ? 30 : 60;
      this.currentTargetFps = targetFps;

      const targetStepMs = targetFps === 30 ? 1000 / 30 : 1000 / 60;
      this.frameAccumMs += dtTick;
      // Allow slight 1.2ms tolerance so native 60Hz vsync never drops a frame
      if (this.frameAccumMs + 1.2 < targetStepMs) {
        return;
      }
      this.frameAccumMs = this.frameAccumMs % targetStepMs;

      const t0 = performance.now();
      this.renderFrame(nowPerf);
      const dtMs = performance.now() - t0;

      this.perfFrames++;
      this.perfFrameTimeAccum += dtMs;
      const elapsed = nowPerf - this.perfWindowStart;
      if (elapsed >= 1000) {
        const fps = Math.round((this.perfFrames * 1000) / elapsed);
        const avgMs = Number((this.perfFrameTimeAccum / Math.max(1, this.perfFrames)).toFixed(2));

        // P2: Auto Quality — gracefully step down quality if render frame time stays > 11ms for 4s
        if (this.state?.config.autoQuality) {
          if (avgMs > 11.0) {
            this.slowSecStreak++;
            if (this.slowSecStreak >= 4) {
              this.slowSecStreak = 0;
              const order = ['ultra', 'high', 'balanced', 'low'];
              const idx = order.indexOf(this.effectiveQuality);
              if (idx >= 0 && idx < order.length - 1) {
                this.effectiveQuality = order[idx + 1];
                this.vfx.setQuality(this.effectiveQuality);
              }
            }
          } else {
            this.slowSecStreak = Math.max(0, this.slowSecStreak - 1);
          }
        }

        const memInfo = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const memoryMb = memInfo ? Math.round(memInfo.usedJSHeapSize / (1024 * 1024)) : null;
        void bridge.emitPerfMetrics({
          fps,
          targetFps: this.currentTargetFps,
          frameTimeMs: avgMs,
          particles: this.vfx.getParticleCount(),
          sleeping: false,
          quality: this.effectiveQuality,
          memoryMb,
        });
        this.perfFrames = 0;
        this.perfFrameTimeAccum = 0;
        this.perfWindowStart = nowPerf;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private syncPlaybackSleepState() {
    if (!this.state) return;

    // Smart Sleep immediately when overlay is hidden (Ctrl+Shift+H or Tray)
    if (!this.state.config.overlayVisible) {
      this.enterSleepMode(false);
      return;
    }

    const isActive =
      !this.state.config.clickThrough ||
      this.state.config.demoMode ||
      !isTauriEnv() ||
      Boolean(this.state.track?.isPlaying);

    if (isActive) {
      this.pausedSinceMs = null;
      if (this.isSleeping) {
        this.isSleeping = false;
        this.stageEl.classList.remove('is-auto-hidden', 'is-sleeping');
      }
      this.ensureLoopRunning();
    } else {
      if (this.pausedSinceMs === null) {
        this.pausedSinceMs = Date.now();
      }
      // If user toggled autoHideOnPause off while hidden, wake up briefly to re-evaluate
      if (this.isSleeping && !this.state.config.autoHideOnPause && this.stageEl.classList.contains('is-auto-hidden')) {
        this.isSleeping = false;
        this.stageEl.classList.remove('is-auto-hidden', 'is-sleeping');
        this.ensureLoopRunning();
      }
    }
  }

  private enterSleepMode(autoHide: boolean) {
    this.isSleeping = true;
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.vfx.clear();
    this.shellEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
    this.beatBars.forEach((b) => {
      b.style.height = '2px';
    });
    if (autoHide) {
      this.stageEl.classList.add('is-auto-hidden');
      this.stageEl.classList.remove('is-sleeping');
    } else {
      this.stageEl.classList.add('is-sleeping');
      this.stageEl.classList.remove('is-auto-hidden');
    }
    void bridge.emitPerfMetrics({
      fps: 0,
      targetFps: 0,
      frameTimeMs: 0,
      particles: 0,
      sleeping: true,
      quality: this.state?.config.qualityPreset || 'high',
      memoryMb: null,
    });
  }

  public destroy() {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.glitchResetTimer !== null) {
      window.clearTimeout(this.glitchResetTimer);
      this.glitchResetTimer = null;
    }
    this.vfx.destroy();
  }

  private getEffectivePositionMs(nowPerf: number): number {
    if (!this.state || !this.state.track) return 0;
    const track = this.state.track;

    let baseMs = track.positionMs;
    if (this.state.config.demoMode || !isTauriEnv()) {
      const dur = Math.max(track.durationMs || 40000, 10000);
      baseMs = (nowPerf - this.demoStartTimeMs) % dur;
    } else if (track.isPlaying) {
      const elapsed = Math.max(0, Date.now() - track.updatedAtMs);
      baseMs = track.positionMs + elapsed;
      if (track.durationMs > 0) {
        baseMs = Math.min(baseMs, track.durationMs);
      }
    }

    // Combine per-track offset + global offset + LRC file [offset:] header
    return (
      baseMs +
      this.state.trackOffsetMs +
      this.state.config.globalOffsetMs -
      this.parsedLyrics.fileOffsetMs
    );
  }

  private renderFrame(nowPerf: number) {
    if (!this.state) return;

    // Smart Sleep / Auto-Hide check when music is paused (0% GPU/CPU when sleeping)
    const isPausedLive =
      isTauriEnv() &&
      !this.state.config.demoMode &&
      this.state.config.clickThrough &&
      !this.state.track?.isPlaying;

    if (isPausedLive) {
      if (this.pausedSinceMs === null) {
        this.pausedSinceMs = Date.now();
      }
      const pausedMs = Date.now() - this.pausedSinceMs;
      if (this.state.config.autoHideOnPause && pausedMs >= 2500) {
        this.enterSleepMode(true);
        return;
      }
      const sleepMin = this.state.config.sleepAfterPauseMin ?? 5;
      if (sleepMin > 0 && pausedMs >= sleepMin * 60_000) {
        this.enterSleepMode(false);
        return;
      }
    }

    // Synthesize lively beat telemetry during Demo Mode or Browser Preview
    if (this.state.config.demoMode || !isTauriEnv()) {
      const demoTrack =
        DEMO_TRACKS.find((d) => d.track.trackKey === this.state?.track?.trackKey) ||
        DEMO_TRACKS.find((d) => d.id === this.currentDemoTrackId) ||
        DEMO_TRACKS[0];
      this.audio = synthesizeDemoAudio(demoTrack.bpm, demoTrack.bassWeight, nowPerf / 1000);
    }

    this.applyBeatReactivity(nowPerf);

    if (!this.state.track) {
      this.isInterludeActive = false;
      if (this.activeLineIndex !== -99) {
        this.activeLineIndex = -99;
        this.lastActiveWordIndex = -1;
        this.currentWordEls = [];
        this.interludeDotEls = [];
        this.currentLineEl.innerHTML = `<span class="lyric-idle">Đang chờ nhạc từ Spotify, YouTube hoặc trình phát nhạc...</span>`;
        this.prevLineEl.textContent = '';
        this.nextLineEl.textContent = '';
        this.nextLine2El.textContent = '';
      }
      return;
    }

    if (this.parsedLyrics.lines.length === 0) {
      this.isInterludeActive = false;
      if (this.activeLineIndex !== -98) {
        this.activeLineIndex = -98;
        this.lastActiveWordIndex = -1;
        this.currentWordEls = [];
        this.interludeDotEls = [];
        const msg = this.state.lyricsLoading
          ? `Đang đồng bộ lyric cho "${this.state.track.cleanTitle}"...`
          : `♪  ${this.state.track.cleanTitle}`;
        this.currentLineEl.innerHTML = `<span class="lyric-idle">${this.escapeHtml(msg)}</span>`;
        this.prevLineEl.textContent = '';
        this.nextLineEl.textContent = this.state.track.cleanArtist || '';
        this.nextLine2El.textContent = '';
      }
      return;
    }

    const effectiveMs = this.getEffectivePositionMs(nowPerf);
    let idx = findActiveLineIndex(this.parsedLyrics.lines, effectiveMs);

    // Handle instrumental intro countdown before the first lyric line (> 1.0s lead-in)
    const firstLine = this.parsedLyrics.lines[0];
    if (idx < 0 && this.parsedLyrics.isSynced && firstLine && firstLine.timeMs - effectiveMs > 1000) {
      this.isInterludeActive = true;
      if (this.activeLineIndex !== -50) {
        this.activeLineIndex = -50;
        this.lastActiveWordIndex = -1;
        this.renderInterludeDots(firstLine.text);
      }
      const introProgress = Math.max(0, Math.min(1, effectiveMs / Math.max(1, firstLine.timeMs)));
      this.updateInterludeDots(introProgress, nowPerf);
      return;
    }

    if (idx < 0) idx = 0;

    if (idx !== this.activeLineIndex) {
      this.activeLineIndex = idx;
      this.lastActiveWordIndex = -1;
      const prev = idx > 0 ? this.parsedLyrics.lines[idx - 1] || null : null;
      const current = this.parsedLyrics.lines[idx];
      const next = this.parsedLyrics.lines[idx + 1] || null;
      const next2 = this.parsedLyrics.lines[idx + 2] || null;
      this.renderActiveLine(current, next, prev, next2);
    }

    // Update interlude breathing dots if current line is an instrumental break
    const activeLine = this.parsedLyrics.lines[this.activeLineIndex];
    if (activeLine && !activeLine.text) {
      this.isInterludeActive = true;
      const span = Math.max(1, activeLine.endMs - activeLine.timeMs);
      const prog = Math.max(0, Math.min(1, (effectiveMs - activeLine.timeMs) / span));
      this.updateInterludeDots(prog, nowPerf);
      return;
    }

    this.isInterludeActive = false;

    // Update smooth Liquid Karaoke progress & Word-Anchored Particles (avoiding layout thrash)
    if (activeLine && this.currentWordEls.length > 0 && this.parsedLyrics.isSynced) {
      let currentWordIdx = -1;
      for (let i = 0; i < activeLine.words.length; i++) {
        const w = activeLine.words[i];
        if (effectiveMs >= w.startMs && effectiveMs < w.endMs) {
          currentWordIdx = i;
          break;
        }
      }

      // Read layout BEFORE mutating styles to avoid forced synchronous reflow
      if (currentWordIdx >= 0 && currentWordIdx !== this.lastActiveWordIndex) {
        this.lastActiveWordIndex = currentWordIdx;
        const wordEl = this.currentWordEls[currentWordIdx];
        const reactivity = this.state?.config.beatReactivity ?? 1.0;
        const density = this.state?.config.particleDensity ?? 1.0;
        const fxScale = this.activeScene.fxIntensity * (this.activeScene.motionReduction ? 0.35 : 1.0);
        if (wordEl) {
          const rect = wordEl.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const wx = rect.left + rect.width * 0.5;
            const wy = rect.top + rect.height * 0.5;
            // P1: Update Soft Spotlight target to smoothly follow active singing word
            if (this.activeScene.fxSoftSpotlight) {
              this.vfx.setSpotlightTarget(wx, wy, rect.width);
            }
            // P1: Spawn short Motion Trail behind moving word highlight
            if (this.activeScene.fxMotionTrails && !this.activeScene.motionReduction) {
              this.vfx.spawnMotionTrail(
                wx,
                wy,
                rect.width,
                this.activePreset,
                this.activeScene.fxMotionTrailsIntensity * this.activeScene.fxIntensity,
              );
            }
            if (reactivity > 0.05 && density > 0.02 && fxScale > 0.05) {
              this.vfx.spawnWordParticles(
                wx,
                wy,
                rect.width,
                this.activePreset,
                reactivity * density * fxScale,
                this.audio.beatPulse,
                this.activeScene.textEffect === 'goldenDust',
              );
            }
          }
        }
      }

      for (let i = 0; i < activeLine.words.length; i++) {
        const w = activeLine.words[i];
        const el = this.currentWordEls[i];
        if (!el) continue;
        const isCurrent = i === currentWordIdx;
        const isPassed = effectiveMs >= w.endMs;

        const targetPct = isCurrent
          ? Math.max(0, Math.min(100, Math.round(((effectiveMs - w.startMs) / Math.max(1, w.endMs - w.startMs)) * 100)))
          : isPassed
            ? 100
            : 0;

        if (this.wordProgressCache[i] !== targetPct) {
          this.wordProgressCache[i] = targetPct;
          el.style.setProperty('--word-progress', `${targetPct}%`);
        }

        el.classList.toggle('active', isCurrent);
        el.classList.toggle('passed', isPassed);
      }
    }
  }

  private renderActiveLine(
    line: LyricLine,
    nextLine: LyricLine | null,
    prevLine: LyricLine | null = null,
    nextLine2: LyricLine | null = null,
  ) {
    gsap.killTweensOf(this.currentLineEl);
    gsap.killTweensOf(this.currentWordEls);
    gsap.killTweensOf(this.ghostLineEl);
    gsap.killTweensOf(this.prevLineEl);
    gsap.killTweensOf(this.nextLineEl);
    gsap.killTweensOf(this.nextLine2El);

    const reactivity = this.state?.config.beatReactivity ?? 1.0;
    const density = this.state?.config.particleDensity ?? 1.0;
    const cinematic = Boolean(this.state?.config.cinematicMultiLine);
    const scene = this.activeScene;
    const fxScale = scene.fxIntensity * (scene.motionReduction ? 0.35 : 1.0);

    // Particle Dissolve / Golden Dust outgoing burst before replacing DOM
    if (
      !scene.motionReduction &&
      this.previousLineText &&
      this.previousLineText !== line.text &&
      density > 0.02 &&
      (scene.lineTransition === 'particleDissolve' || scene.textEffect === 'goldenDust')
    ) {
      const rect = this.currentLineEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.vfx.spawnDissolveBurst(
          rect.left + rect.width * 0.5,
          rect.top + rect.height * 0.5,
          rect.width,
          this.activePreset,
          reactivity * density * fxScale,
          scene.textEffect === 'goldenDust',
        );
      }
    }

    // Outgoing ghost float-up when not in 3-line cinematic mode
    if (!cinematic && !scene.motionReduction && this.previousLineText && this.previousLineText !== line.text) {
      this.ghostLineEl.textContent = this.previousLineText;
      gsap.fromTo(
        this.ghostLineEl,
        { opacity: 0.45, y: 12, scale: 0.96, filter: 'blur(0px)' },
        { opacity: 0, y: -38, scale: 0.88, filter: 'blur(7px)', duration: 0.48, ease: 'power2.out' },
      );
    }
    this.previousLineText = line.text;

    // Burst genre-specific VFX particles & shockwave on new line
    if (density > 0.02 && fxScale > 0.04) {
      this.vfx.triggerLineBurst(
        this.activePreset,
        reactivity * density * fxScale,
        scene.fxShockwave && !scene.motionReduction,
      );
    }

    if (!line.text) {
      this.renderInterludeDots(nextLine?.text || '');
      return;
    } else if (line.words.length > 0) {
      this.interludeDotEls = [];
      this.currentLineEl.innerHTML = line.words
        .map(
          (w, idx) =>
            `<span class="lp-word" style="--word-progress:0%;--w-idx:${idx}">${this.escapeHtml(w.text)}</span>`,
        )
        .join('');
      this.currentWordEls = Array.from(this.currentLineEl.querySelectorAll('.lp-word'));
      this.wordProgressCache = new Array(this.currentWordEls.length).fill(0);
      if (!this.parsedLyrics.isSynced) {
        this.currentWordEls.forEach((el, idx) => {
          el.classList.add('passed');
          el.style.setProperty('--word-progress', '100%');
          this.wordProgressCache[idx] = 100;
        });
      }
    } else {
      this.interludeDotEls = [];
      this.currentLineEl.textContent = line.text;
      this.currentWordEls = [];
    }

    this.prevLineEl.textContent = cinematic ? prevLine?.text || '' : '';
    this.nextLineEl.textContent = nextLine?.text || '';
    this.nextLine2El.textContent = cinematic ? nextLine2?.text || '' : '';

    // Line Transition via GSAP (respecting Motion Reduction & v0.6 Line Transition styles)
    const p = this.activePreset;
    const dur = Math.max(0.16, (p.enterDurationMs || 320) / 1000);

    if (scene.motionReduction) {
      gsap.fromTo(
        this.currentLineEl,
        { opacity: 0 },
        { opacity: 1, duration: 0.24, ease: 'power1.out' },
      );
    } else {
      switch (scene.lineTransition) {
        case 'curtainReveal':
          gsap.fromTo(
            this.currentLineEl,
            { opacity: 0.2, clipPath: 'inset(0 100% 0 0)', x: -10 },
            { opacity: 1, clipPath: 'inset(0 0% 0 0)', x: 0, duration: Math.max(0.32, dur), ease: 'power3.out' },
          );
          break;

        case 'depthSlide':
          gsap.fromTo(
            this.currentLineEl,
            { opacity: 0, y: 28, scale: 0.84, rotateX: 16, clipPath: 'none' },
            { opacity: 1, y: 0, scale: 1, rotateX: 0, duration: Math.max(0.28, dur), ease: 'power3.out' },
          );
          break;

        case 'focusShift':
          gsap.fromTo(
            this.currentLineEl,
            { opacity: 0, scale: 0.96, filter: 'blur(9px)', clipPath: 'none' },
            { opacity: 1, scale: 1, filter: 'blur(0px)', duration: Math.max(0.38, dur), ease: 'power2.out' },
          );
          break;

        case 'particleDissolve':
          gsap.fromTo(
            this.currentLineEl,
            { opacity: 0, y: 12, scale: 1.04, filter: 'blur(4px)', clipPath: 'none' },
            { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', duration: Math.max(0.28, dur), ease: 'power2.out' },
          );
          break;

        case 'morph':
        default:
          gsap.fromTo(
            this.currentLineEl,
            { opacity: 0, y: 18, scale: 0.95, clipPath: 'none' },
            { opacity: 1, y: 0, scale: 1, duration: dur, ease: 'power3.out' },
          );
          if (this.currentWordEls.length > 0 && scene.textEffect === 'elasticBounce') {
            gsap.fromTo(
              this.currentWordEls,
              { y: 14, scale: 0.86, opacity: 0 },
              { y: 0, scale: 1, opacity: 1, duration: dur * 0.95, stagger: 0.024, ease: 'back.out(1.9)' },
            );
          }
          break;
      }
    }

    if (cinematic && this.prevLineEl.textContent) {
      gsap.fromTo(
        this.prevLineEl,
        { opacity: 0.72, y: 14, scale: 1.03 },
        { opacity: 0.4, y: 0, scale: 1, duration: Math.min(0.46, dur + 0.1), ease: 'power2.out' },
      );
    }

    if (this.nextLineEl.textContent) {
      gsap.fromTo(
        this.nextLineEl,
        { opacity: 0, y: 12 },
        { opacity: 0.74, y: 0, duration: Math.min(0.42, dur), ease: 'power2.out' },
      );
    }

    if (cinematic && this.nextLine2El.textContent) {
      gsap.fromTo(
        this.nextLine2El,
        { opacity: 0, y: 14 },
        { opacity: 0.34, y: 0, duration: Math.min(0.48, dur + 0.08), ease: 'power2.out' },
      );
    }
  }

  private renderInterludeDots(upcomingText: string) {
    gsap.killTweensOf(this.currentLineEl);
    this.currentWordEls = [];
    this.currentLineEl.innerHTML = `
      <div class="interlude-dots" aria-label="Nhạc dạo">
        <span class="interlude-dot"></span>
        <span class="interlude-dot"></span>
        <span class="interlude-dot"></span>
      </div>
    `;
    this.interludeDotEls = Array.from(this.currentLineEl.querySelectorAll('.interlude-dot'));
    this.prevLineEl.textContent = '';
    this.nextLineEl.textContent = upcomingText;
    this.nextLine2El.textContent = '';

    gsap.fromTo(
      this.currentLineEl,
      { opacity: 0, scale: 0.9 },
      { opacity: 1, scale: 1, duration: 0.45, ease: 'power2.out' },
    );
  }

  private updateInterludeDots(progress: number, nowPerf: number) {
    if (this.interludeDotEls.length !== 3) return;
    const pulse = this.audio.active ? this.audio.beatPulse : 0;
    for (let i = 0; i < 3; i++) {
      const segStart = i / 3;
      const local = Math.max(0, Math.min(1, (progress - segStart) * 3));
      const wave = 0.5 + 0.5 * Math.sin(nowPerf * 0.0045 - i * 0.9);
      const scale = 0.78 + local * 0.36 + wave * 0.1 + pulse * 0.18;
      const opacity = 0.24 + local * 0.72 + wave * 0.08;
      const dot = this.interludeDotEls[i];
      dot.style.transform = `scale(${scale.toFixed(3)})`;
      dot.style.opacity = Math.min(1, opacity).toFixed(3);
      dot.classList.toggle('lit', local > 0.12);
    }
  }

  private applyBeatReactivity(nowPerf: number) {
    const reactivity = this.state?.config.beatReactivity ?? 1.0;
    const density = this.state?.config.particleDensity ?? 1.0;
    const p = this.activePreset;
    const scene = this.activeScene;

    // Render Canvas VFX (11 visualizers, Gradient Flow, Spotlight, Motion Trails, Frequency Particles)
    this.vfx.render(
      nowPerf,
      p,
      this.audio,
      reactivity,
      this.isInterludeActive ? 1 : 0,
      scene,
      density,
      this.state?.albumPalette || [],
    );

    if (this.beatBars.length === 3) {
      const b = Math.max(2, Math.round(2 + this.audio.bass * 9));
      const m = Math.max(2, Math.round(2 + this.audio.mid * 9));
      const h = Math.max(2, Math.round(2 + this.audio.high * 9));
      this.beatBars[0].style.height = `${b}px`;
      this.beatBars[1].style.height = `${m}px`;
      this.beatBars[2].style.height = `${h}px`;
    }

    const effReact = reactivity * scene.fxIntensity;
    if (!this.audio.active || effReact <= 0.01) {
      this.shellEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
      if (this.lastChromaKey !== 'none') {
        this.lastChromaKey = 'none';
        this.currentLineEl.style.setProperty('--lp-chroma-shadow', '0 0 0 transparent');
      }
      return;
    }

    const pulse = this.audio.beatPulse * effReact;
    const bass = this.audio.bass * effReact;
    const dropBoost =
      scene.fxBeatDrop && !scene.motionReduction && this.audio.bass > 0.52 && this.audio.beatPulse > 0.48
        ? 1.35
        : 1.0;

    // Respect Motion Reduction (no shake, minimal gentle breathing)
    if (scene.motionReduction) {
      const gentleScale = 1 + bass * p.bassScale * 0.25;
      this.shellEl.style.transform = `translate3d(0, 0, 0) scale(${gentleScale.toFixed(3)})`;
    } else {
      const scaleBoost = 1 + (bass * p.bassScale + pulse * (p.bassScale * 0.65)) * dropBoost;
      const shakeAmp = pulse > 0.18 ? pulse * p.bassShakePx * dropBoost : 0;
      const shakeX = shakeAmp * Math.sin(nowPerf * 0.065);
      const shakeY = shakeAmp * 0.55 * Math.cos(nowPerf * 0.085);
      this.shellEl.style.transform = `translate3d(${shakeX.toFixed(1)}px, ${shakeY.toFixed(1)}px, 0) scale(${scaleBoost.toFixed(3)})`;
    }

    // Quantized glow update scoped to currentLineEl
    const dynamicGlow = Math.round(
      p.glowStrength + pulse * p.glowStrength * p.beatGlowBoost * 0.7 * dropBoost,
    );
    if (Math.abs(dynamicGlow - this.lastGlowRounded) >= 2) {
      this.lastGlowRounded = dynamicGlow;
      this.currentLineEl.style.setProperty('--lp-glow-strength', `${dynamicGlow}px`);
    }

    // Chromatic Glitch + Slice burst (enabled for chromaticGlitch text effect OR energetic Beat Drop)
    const allowChroma =
      !scene.motionReduction &&
      (scene.textEffect === 'chromaticGlitch' ||
        (scene.fxBeatDrop &&
          (p.animationStyle === 'slam' || p.animationStyle === 'pulse' || p.animationStyle === 'impact')));

    if (allowChroma && pulse > 0.3) {
      const shift = Math.min(5.2, (pulse - 0.24) * 5.6 * dropBoost);
      const shiftRounded = (Math.round(shift * 2) / 2).toFixed(1);
      if (this.lastChromaKey !== shiftRounded) {
        this.lastChromaKey = shiftRounded;
        this.currentLineEl.style.setProperty(
          '--lp-chroma-shadow',
          `${shiftRounded}px 0 0 rgba(56, 189, 248, 0.62), -${shiftRounded}px 0 0 rgba(244, 63, 94, 0.62)`,
        );
      }

      if (pulse > 0.46 && nowPerf - this.lastGlitchMs > 300 && this.activeLineIndex >= 0) {
        this.lastGlitchMs = nowPerf;
        const dir = Math.random() < 0.5 ? -1 : 1;
        this.currentLineEl.style.setProperty('--glitch-x', `${(dir * (3 + Math.random() * 4)).toFixed(1)}px`);
        this.currentLineEl.style.setProperty('--glitch-skew', `${(dir * (2.5 + Math.random() * 3.5)).toFixed(1)}deg`);
        this.currentLineEl.classList.add('glitch-hit');

        if (this.glitchResetTimer !== null) {
          window.clearTimeout(this.glitchResetTimer);
        }
        this.glitchResetTimer = window.setTimeout(() => {
          this.currentLineEl.classList.remove('glitch-hit');
        }, 135);

        const rect = this.currentLineEl.getBoundingClientRect();
        if (rect.height > 0) {
          this.vfx.triggerGlitchSlices(rect.top + rect.height * 0.5, rect.height, p, effReact);
        }
      }
    } else if (this.lastChromaKey !== 'none') {
      this.lastChromaKey = 'none';
      this.currentLineEl.style.setProperty('--lp-chroma-shadow', '0 0 0 transparent');
    }
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '');
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
    return `rgba(251, 191, 36, ${alpha})`;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
