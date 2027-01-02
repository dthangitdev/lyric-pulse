import type {
  AppConfig,
  AudioMetrics,
  CustomScene,
  FullStatePayload,
  OverlayAnchor,
  PerfMetrics,
  PlacementMode,
  ProcessStats,
  ThemePreset,
  UpdateCheckResult,
} from '../types';
import { bridge, isTauriEnv } from '../services/bridge';
import { DEMO_TRACKS, synthesizeDemoAudio } from '../services/demoEngine';
import { DEFAULT_PRESETS } from '../presets/defaultPresets';
import { BUILTIN_GENRE_SCENES, resolveVfxScene } from '../presets/scenes';
import { OverlayVfxCanvas } from '../overlay/vfxCanvas';

type TabKey = 'live' | 'fx' | 'layout' | 'presets';

export class ControlApp {
  private root: HTMLElement;
  private state: FullStatePayload | null = null;
  private activeTab: TabKey = 'live';
  private editingPresetId = 'rap-hiphop';
  private jsonDraft = '';
  private jsonFeedback: { ok: boolean; text: string } | null = null;
  private updateChecking = false;
  private updateInstalling = false;
  private updateResult: UpdateCheckResult | null = null;
  private updateError: string | null = null;
  private previewLyricId: string | null = null;
  private previewSceneId: string | null = null;
  private sceneImportFeedback: { ok: boolean; text: string } | null = null;
  private lastPerf: PerfMetrics | null = null;
  private lastProcStats: ProcessStats | null = null;
  private procStatsTimer: number | null = null;
  private previewVfx: OverlayVfxCanvas | null = null;
  private previewAudio: AudioMetrics = {
    bass: 0.4,
    mid: 0.35,
    high: 0.3,
    rms: 0.3,
    beatPulse: 0.4,
    bpm: 118,
    active: true,
    suggestedPreset: null,
  };
  private demoRaf = 0;

  // Live DOM refs for smooth updates without full re-render
  private bassBarEl: HTMLElement | null = null;
  private midBarEl: HTMLElement | null = null;
  private highBarEl: HTMLElement | null = null;
  private bpmEl: HTMLElement | null = null;
  private perfReadoutEl: HTMLElement | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  public async init() {
    this.state = await bridge.getFullState();
    this.editingPresetId = this.state.activePresetId || 'rap-hiphop';
    this.syncJsonDraft();
    this.render();

    await bridge.subscribeState((next) => {
      this.state = next;
      if (!this.jsonDraft) {
        this.syncJsonDraft();
      }
      this.render();
    });

    await bridge.subscribeAudioMetrics((m) => {
      this.previewAudio = m;
      this.updateAudioBars(m);
    });

    await bridge.subscribePerfMetrics((p) => {
      this.lastPerf = p;
      this.updatePerfReadout();
    });

    // Poll real OS process CPU% and Working Set RAM every 2 seconds while Control Center is open
    const pollStats = async () => {
      if (document.hidden) return;
      try {
        this.lastProcStats = await bridge.getProcessStats();
        this.updatePerfReadout();
      } catch {
        // Ignore transient IPC errors
      }
    };
    void pollStats();
    this.procStatsTimer = window.setInterval(() => void pollStats(), 2000);

    // Smooth meter & Live VFX Preview animation loop
    const loop = (now: number) => {
      this.demoRaf = requestAnimationFrame(loop);
      if (this.state && (this.state.config.demoMode || !isTauriEnv())) {
        const demo =
          DEMO_TRACKS.find((d) => d.track.trackKey === this.state?.track?.trackKey) ||
          DEMO_TRACKS[0];
        this.previewAudio = synthesizeDemoAudio(demo.bpm, demo.bassWeight, now / 1000);
        this.updateAudioBars(this.previewAudio);
      }
      if (this.activeTab === 'fx' && this.previewVfx && this.state) {
        const preset =
          this.state.presets.find((p) => p.id === this.state?.activePresetId) || DEFAULT_PRESETS[5];
        const effectivePreset =
          this.state.config.adaptiveAlbumColor && this.state.albumAccentColor
            ? { ...preset, accentColor: this.state.albumAccentColor }
            : preset;
        const scene = resolveVfxScene(this.state.config, this.state.activePresetId, this.previewSceneId);
        const audio = this.previewAudio.active
          ? this.previewAudio
          : synthesizeDemoAudio(112, 0.72, now / 1000);
        this.previewVfx.render(
          now,
          effectivePreset,
          audio,
          this.state.config.beatReactivity ?? 1.0,
          0,
          scene,
          this.state.config.particleDensity ?? 1.0,
          this.state.albumPalette || [],
        );
        // Animate active word highlight in preview box
        const previewWords = this.root.querySelectorAll<HTMLElement>('.fx-preview-word');
        if (previewWords.length > 0) {
          const cycle = ((now / 420) % previewWords.length);
          const idx = Math.floor(cycle);
          const pct = Math.round((cycle - idx) * 100);
          previewWords.forEach((el, i) => {
            el.classList.toggle('active', i === idx);
            el.classList.toggle('passed', i < idx);
            el.style.setProperty('--word-progress', i < idx ? '100%' : i === idx ? `${pct}%` : '0%');
          });
        }
      }
    };
    this.demoRaf = requestAnimationFrame(loop);
  }

  public destroy() {
    cancelAnimationFrame(this.demoRaf);
    if (this.procStatsTimer !== null) {
      window.clearInterval(this.procStatsTimer);
      this.procStatsTimer = null;
    }
    if (this.previewVfx) {
      this.previewVfx.destroy();
      this.previewVfx = null;
    }
  }

  private syncJsonDraft() {
    const preset = this.state?.presets.find((p) => p.id === this.editingPresetId);
    if (preset) {
      this.jsonDraft = JSON.stringify(preset, null, 2);
    }
  }

  private updateAudioBars(m: AudioMetrics) {
    if (this.bassBarEl) this.bassBarEl.style.width = `${Math.round(m.bass * 100)}%`;
    if (this.midBarEl) this.midBarEl.style.width = `${Math.round(m.mid * 100)}%`;
    if (this.highBarEl) this.highBarEl.style.width = `${Math.round(m.high * 100)}%`;
    if (this.bpmEl) {
      this.bpmEl.textContent = m.active
        ? m.bpm > 30
          ? `${Math.round(m.bpm)} BPM`
          : 'WASAPI Live'
        : 'Chờ âm thanh';
    }
  }

  private updatePerfReadout() {
    if (!this.perfReadoutEl) return;
    const p = this.lastPerf;
    const ps = this.lastProcStats;
    const procPart =
      ps && (ps.memoryMb > 0 || ps.cpuPercent > 0)
        ? ` • CPU ${ps.cpuPercent.toFixed(1)}% • RAM ${ps.memoryMb.toFixed(1)} MB`
        : '';

    if (!p) {
      if (procPart) {
        this.perfReadoutEl.textContent = procPart.replace(/^ • /, '');
      }
      return;
    }
    if (p.sleeping) {
      this.perfReadoutEl.textContent = `Sleep Mode (0 FPS • 0 ms • 0 hạt${procPart})`;
      return;
    }
    const heapPart = !ps && p.memoryMb !== null ? ` • Heap ${p.memoryMb} MB` : '';
    this.perfReadoutEl.textContent = `${p.fps}/${p.targetFps} FPS • ${p.frameTimeMs.toFixed(1)} ms • ${p.particles} hạt${procPart}${heapPart}`;
  }

  private render() {
    if (!this.state) return;
    const s = this.state;
    const cfg = s.config;

    // Preserve active text input / textarea value, focus, and cursor position across live state updates
    let savedFocus: {
      id: string;
      value: string;
      start: number | null;
      end: number | null;
      scrollTop: number;
    } | null = null;
    const activeEl = document.activeElement;
    if (
      activeEl &&
      this.root.contains(activeEl) &&
      activeEl.id &&
      (activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLInputElement &&
          (activeEl.type === 'text' || activeEl.type === 'password' || activeEl.type === 'search' || !activeEl.type)))
    ) {
      savedFocus = {
        id: activeEl.id,
        value: activeEl.value,
        start: activeEl.selectionStart,
        end: activeEl.selectionEnd,
        scrollTop: activeEl.scrollTop,
      };
    }

    // P0: Always destroy previous Live Preview Canvas before replacing DOM to prevent listener leaks
    if (this.previewVfx) {
      this.previewVfx.destroy();
      this.previewVfx = null;
    }

    this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark" aria-hidden="true">
              <span></span><span></span><span></span><span></span>
            </div>
            <div>
              <div class="brand-title">LyricPulse</div>
              <div class="brand-sub">Desktop Genre-Aware Kinetic Lyric Overlay</div>
            </div>
          </div>

          <div class="topbar-actions">
            ${
              !isTauriEnv()
                ? `<a class="btn btn-sm" href="/index.html" target="_blank" style="text-decoration:none;">Xem Overlay ↗</a>`
                : ''
            }
            <button id="btn-topbar-update" class="btn btn-sm ${this.updateResult?.hasUpdate ? 'btn-active' : ''}">
              ${
                this.updateChecking
                  ? 'Đang kiểm tra...'
                  : this.updateResult?.hasUpdate
                    ? `Có bản mới v${this.esc(this.updateResult.latestVersion)}`
                    : 'Cập nhật'
              }
            </button>
            <button id="btn-toggle-drag" class="btn btn-sm ${!cfg.clickThrough ? 'btn-active' : ''}">
              ${cfg.clickThrough ? 'Di chuyển Overlay' : 'Đang mở khóa — Khóa xuyên chuột'}
            </button>
            <button id="btn-toggle-vis" class="btn btn-sm ${cfg.overlayVisible ? 'btn-primary' : ''}">
              ${cfg.overlayVisible ? 'Overlay: Đang bật' : 'Overlay: Đang ẩn'}
            </button>
          </div>
        </header>

        <nav class="tabs-bar">
          <div class="tabs">
            <button class="tab-btn ${this.activeTab === 'live' ? 'active' : ''}" data-tab="live">
              Trực tiếp & Đồng bộ
            </button>
            <button class="tab-btn ${this.activeTab === 'fx' ? 'active' : ''}" data-tab="fx">
              Hiệu ứng v0.7
            </button>
            <button class="tab-btn ${this.activeTab === 'layout' ? 'active' : ''}" data-tab="layout">
              Lớp phủ & Hệ thống
            </button>
            <button class="tab-btn ${this.activeTab === 'presets' ? 'active' : ''}" data-tab="presets">
              JSON Presets
            </button>
          </div>
          <div class="status-note" title="${this.esc(s.statusMessage)}">${this.esc(s.statusMessage)}</div>
        </nav>

        <main class="main-content">
          ${this.activeTab === 'live' ? this.renderLiveTab(s) : ''}
          ${this.activeTab === 'fx' ? this.renderFxTab(s) : ''}
          ${this.activeTab === 'layout' ? this.renderLayoutTab(s) : ''}
          ${this.activeTab === 'presets' ? this.renderPresetsTab(s) : ''}
        </main>
      </div>
    `;

    this.bassBarEl = this.root.querySelector('#meter-bass');
    this.midBarEl = this.root.querySelector('#meter-mid');
    this.highBarEl = this.root.querySelector('#meter-high');
    this.bpmEl = this.root.querySelector('#audio-bpm');
    this.perfReadoutEl = this.root.querySelector('#perf-monitor-readout');
    this.updatePerfReadout();

    // Mount mini Live VFX Preview canvas when Hiệu ứng v0.6 tab is active
    const previewCanvas = this.root.querySelector<HTMLCanvasElement>('#fx-live-preview-canvas');
    if (previewCanvas) {
      this.previewVfx = new OverlayVfxCanvas(previewCanvas);
      this.previewVfx.setQuality(cfg.qualityPreset || 'high');
    } else {
      this.previewVfx = null;
    }

    this.bindEvents();

    // Restore focus, typed text & cursor position if user was actively typing
    if (savedFocus) {
      const target = this.root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${savedFocus.id}`);
      if (target) {
        target.value = savedFocus.value;
        target.focus();
        if (savedFocus.start !== null && savedFocus.end !== null) {
          try {
            target.setSelectionRange(savedFocus.start, savedFocus.end);
          } catch {
            // Ignore inputs that don't support selection range
          }
        }
        target.scrollTop = savedFocus.scrollTop;
      }
    }
  }

  private renderLiveTab(s: FullStatePayload): string {
    const t = s.track;
    const isAuto = s.config.activePresetOverride === null;
    const formatDur = (sec: number | null) => {
      if (!sec || sec <= 0) return '--:--';
      const m = Math.floor(sec / 60);
      const r = Math.round(sec % 60);
      return `${m}:${r.toString().padStart(2, '0')}`;
    };

    return `
      <section class="panel">
        <div class="now-playing">
          <div class="track-meta">
            <h1>${t ? this.esc(t.cleanTitle) : 'Chưa phát hiện bài nhạc'}</h1>
            <div class="track-artist">
              ${
                t
                  ? this.esc(t.cleanArtist || 'Không rõ nghệ sĩ') +
                    (t.featuredArtists.length ? ` ft. ${this.esc(t.featuredArtists.join(', '))}` : '')
                  : 'Mở Spotify, YouTube trên Chrome/Edge hoặc bật Demo bên dưới.'
              }
            </div>
            ${
              t && t.rawTitle !== t.cleanTitle
                ? `<div class="track-raw">Raw GSMTC: ${this.esc(t.rawTitle)}</div>`
                : ''
            }
            <div class="track-tags">
              ${t ? `<span class="tag">${this.esc(t.sourceApp || 'Media Session')}</span>` : ''}
              <span class="tag tag-accent">
                Thể loại: ${this.esc(s.genre.genreLabel)} (${Math.round((s.genre.confidence || 0) * 100)}% • ${this.esc(s.genre.source)})
              </span>
              ${
                s.genre.locked
                  ? `<span class="tag tag-ok">Đã khóa preset cho bài này</span>`
                  : ''
              }
            </div>
          </div>

          <div class="audio-box">
            <div class="audio-top">
              <span>WASAPI Loopback FFT</span>
              <span class="audio-bpm" id="audio-bpm">-- BPM</span>
            </div>
            <div class="meter-rows">
              <div class="meter-row">
                <span>Bass</span>
                <div class="meter-track"><div class="meter-fill bass" id="meter-bass"></div></div>
              </div>
              <div class="meter-row">
                <span>Mid</span>
                <div class="meter-track"><div class="meter-fill mid" id="meter-mid"></div></div>
              </div>
              <div class="meter-row">
                <span>High</span>
                <div class="meter-track"><div class="meter-fill high" id="meter-high"></div></div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="two-col">
        <section class="panel">
          <div class="panel-head">
            <div>
              <div class="panel-title">Đổi Preset nhanh & Khóa thể loại</div>
              <div class="panel-sub">Tự biến hóa theo thể loại hoặc chọn thủ công ngay lập tức</div>
            </div>
            ${
              t
                ? `<button id="btn-lock-track" class="btn btn-sm ${s.genre.locked ? 'btn-active' : ''}">
                    ${s.genre.locked ? 'Bỏ khóa bài này' : 'Khóa cho bài này'}
                  </button>`
                : ''
            }
          </div>
          <div class="preset-grid">
            <button class="preset-chip ${isAuto ? 'selected' : ''}" data-preset="auto">
              Auto (Genre-Aware)
            </button>
            ${s.presets
              .map(
                (p) => `
                <button
                  class="preset-chip ${!isAuto && s.config.activePresetOverride === p.id ? 'selected' : ''}"
                  data-preset="${this.esc(p.id)}"
                  title="${this.esc(p.description)}"
                >
                  ${this.esc(p.name)}
                </button>`,
              )
              .join('')}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <div class="panel-title">Chỉnh lệch nhịp (Sync Offset)</div>
              <div class="panel-sub">Tự lưu cache riêng cho từng bài hát</div>
            </div>
            <div class="offset-readout" id="offset-readout">
              ${s.trackOffsetMs >= 0 ? `+${s.trackOffsetMs}` : s.trackOffsetMs} ms
            </div>
          </div>
          <input
            id="offset-slider"
            class="slider"
            type="range"
            min="-5000"
            max="5000"
            step="50"
            value="${s.trackOffsetMs}"
          />
          <div class="nudge-row">
            <button class="btn btn-sm" data-offset-delta="-500">-500ms</button>
            <button class="btn btn-sm" data-offset-delta="-100">-100ms</button>
            <button class="btn btn-sm" data-offset-reset="1">0 ms</button>
            <button class="btn btn-sm" data-offset-delta="100">+100ms</button>
            <button class="btn btn-sm" data-offset-delta="500">+500ms</button>
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Bản Lyric dự phòng (LRCLIB & Local LRC)</div>
            <div class="panel-sub">Chọn bản khớp thời lượng nhất hoặc tìm thủ công khi YouTube đặt tên lạ</div>
          </div>
          <label class="btn btn-sm" style="cursor:pointer;">
            Nạp file .lrc
            <input id="input-local-lrc" type="file" accept=".lrc,.txt" style="display:none;" />
          </label>
        </div>

        <form class="search-row" id="manual-search-form">
          <input
            id="search-title"
            class="input"
            placeholder="Tên bài hát..."
            value="${this.esc(t?.cleanTitle || '')}"
          />
          <input
            id="search-artist"
            class="input"
            placeholder="Ca sĩ..."
            value="${this.esc(t?.cleanArtist || '')}"
          />
          <button type="submit" class="btn btn-primary" style="white-space:nowrap;">
            Tìm LRCLIB
          </button>
        </form>

        <div class="candidate-list">
          ${
            s.candidates.length === 0
              ? `<div class="panel-sub" style="padding:10px 4px;">Chưa có bản lyric nào. Phát một bài hát hoặc nhập tên bài để tìm trên LRCLIB.</div>`
              : s.candidates
                  .map((c) => {
                    const isPreviewOpen = this.previewLyricId === c.id;
                    const rawPreview = (c.syncedLyrics || c.plainLyrics || '')
                      .split(/\r?\n/)
                      .map((l) => l.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim())
                      .filter(Boolean)
                      .slice(0, 4)
                      .join('\n');
                    return `
                  <div style="display:flex;flex-direction:column;gap:4px;">
                    <div style="display:flex;gap:6px;align-items:stretch;">
                      <button
                        class="candidate-item ${c.id === s.selectedLyricId ? 'active' : ''}"
                        data-lyric-id="${this.esc(c.id)}"
                        style="flex:1;"
                      >
                        <div>
                          <div class="cand-name">${this.esc(c.trackName)} — ${this.esc(c.artistName)}</div>
                          <div class="cand-meta">${this.esc(c.albumName || c.source)} • ${formatDur(c.durationSec)} • Điểm ${Math.round(c.score)}</div>
                        </div>
                        <div class="cand-badges">
                          <span class="tag ${c.syncedLyrics ? 'tag-ok' : ''}">
                            ${c.syncedLyrics ? 'Synced LRC' : 'Plain'}
                          </span>
                        </div>
                      </button>
                      <button
                        class="btn btn-sm ${isPreviewOpen ? 'btn-active' : ''}"
                        data-preview-lyric="${this.esc(c.id)}"
                        title="Xem trước vài câu đầu trước khi chọn"
                      >
                        ${isPreviewOpen ? 'Đóng' : 'Xem'}
                      </button>
                    </div>
                    ${
                      isPreviewOpen
                        ? `<div class="msg-banner" style="margin-top:0;white-space:pre-line;font-size:12px;line-height:1.5;opacity:.9;">${this.esc(rawPreview || '(Không có nội dung xem trước)')}</div>`
                        : ''
                    }
                  </div>`;
                  })
                  .join('')
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Chế độ Demo / Xem trước nhanh các thể loại</div>
            <div class="panel-sub">Thử ngay hiệu ứng Rap, Ballad, EDM, Chill mà không cần mở trình phát nhạc</div>
          </div>
          <button id="btn-toggle-demo" class="btn btn-sm ${s.config.demoMode ? 'btn-active' : ''}">
            ${s.config.demoMode ? 'Đang bật Demo (Tắt để nghe GSMTC)' : 'Bật Demo Mode'}
          </button>
        </div>
        <div class="preset-grid">
          ${DEMO_TRACKS.map(
            (d) => `
              <button
                class="preset-chip ${s.track?.trackKey === d.track.trackKey ? 'selected' : ''}"
                data-demo-track="${d.id}"
              >
                ${this.esc(d.label)}
              </button>`,
          ).join('')}
        </div>
      </section>

      <div class="shortcut-strip">
        <span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> Hiện/Ẩn Overlay</span>
        <span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> Kéo đặt vị trí / Khóa xuyên chuột</span>
        <span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> Chỉnh offset ±100ms</span>
      </div>
    `;
  }

  private renderFxTab(s: FullStatePayload): string {
    const c = s.config;
    const resolved = resolveVfxScene(c, s.activePresetId, this.previewSceneId);
    const preset = s.presets.find((p) => p.id === s.activePresetId) || DEFAULT_PRESETS[5];
    const accent = c.adaptiveAlbumColor && s.albumAccentColor ? s.albumAccentColor : preset.accentColor;
    const palette = s.albumPalette && s.albumPalette.length > 0 ? s.albumPalette : [accent];

    const textEffects = [
      { id: 'auto', label: 'Auto (Theo Scene)' },
      { id: 'liquidInk', label: 'Liquid Ink' },
      { id: 'neonTrace', label: 'Neon Trace' },
      { id: 'chromaticGlitch', label: 'Chromatic Glitch' },
      { id: 'glassRefraction', label: 'Glass Refraction' },
      { id: 'waveTypography', label: 'Wave Typography' },
      { id: 'goldenDust', label: 'Golden Dust' },
      { id: 'elasticBounce', label: 'Elastic Bounce' },
      { id: 'lightSweep', label: 'Light Sweep' },
    ];

    const transitions = [
      { id: 'auto', label: 'Auto (Theo Scene)' },
      { id: 'morph', label: 'Morph Transition' },
      { id: 'depthSlide', label: 'Depth Slide' },
      { id: 'particleDissolve', label: 'Particle Dissolve' },
      { id: 'curtainReveal', label: 'Curtain Reveal' },
      { id: 'focusShift', label: 'Focus Shift' },
    ];

    const visualizers = [
      { id: 'auto', label: 'Auto' },
      { id: 'radialSpectrum', label: 'Radial Spectrum (32–64 FFT)' },
      { id: 'bars', label: 'Peak Bars' },
      { id: 'silk', label: 'Silk Wave' },
      { id: 'halo', label: 'Circular Halo' },
      { id: 'aurora', label: 'Aurora Wave' },
      { id: 'orbitRings', label: 'Orbit Rings' },
      { id: 'spectrumRibbon', label: 'Spectrum Ribbon' },
      { id: 'starfield', label: 'Starfield' },
      { id: 'neonGrid', label: 'Neon Grid' },
      { id: 'minimalLine', label: 'Minimal Line' },
      { id: 'off', label: 'Tắt' },
    ];

    const previewSample = ['Nhịp', 'tim', 'hòa', 'theo', 'giai', 'điệu', 'đêm', 'nay'];

    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Live Preview — Xem thử Scene & Hiệu ứng</div>
            <div class="panel-sub">
              ${
                this.previewSceneId
                  ? `<strong style="color:#fbbf24;">Đang xem thử Scene:</strong> `
                  : `Đang áp dụng: `
              }
              <strong>${this.esc(resolved.textEffect)}</strong> • <strong>${this.esc(resolved.lineTransition)}</strong> • <strong>${this.esc(resolved.visualizerStyle)}</strong>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span style="display:inline-flex;align-items:center;gap:4px;" title="Album Color Palette">
              ${palette
                .map(
                  (col) =>
                    `<span style="width:12px;height:12px;border-radius:50%;background:${this.esc(col)};border:1px solid rgba(255,255,255,0.35);display:inline-block;"></span>`,
                )
                .join('')}
            </span>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;">
              <input id="chk-motion-reduction" type="checkbox" ${c.motionReduction ? 'checked' : ''} />
              Motion Reduction
            </label>
            <button id="btn-reset-scene" class="btn btn-sm btn-ghost">Đặt lại mặc định</button>
          </div>
        </div>

        <div class="fx-preview-stage ${c.glassBackdrop ? 'glass' : ''}" style="--pv-accent:${this.esc(accent)};">
          <canvas id="fx-live-preview-canvas" class="fx-preview-canvas"></canvas>
          <div class="fx-preview-text fx-${this.esc(resolved.textEffect)} ${c.motionReduction ? 'motion-reduced' : ''}">
            ${previewSample
              .map(
                (w, i) =>
                  `<span class="fx-preview-word" style="--w-idx:${i};--word-progress:0%">${w}</span>`,
              )
              .join(' ')}
          </div>
        </div>
        ${
          this.previewSceneId
            ? `<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
                <button id="btn-cancel-preview" class="btn btn-sm btn-ghost">Hủy xem thử</button>
                <button id="btn-apply-preview" class="btn btn-sm btn-primary">Áp dụng Scene đang xem</button>
              </div>`
            : ''
        }
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Scene Mode & Import / Export JSON</div>
            <div class="panel-sub">Click để áp dụng, bấm 👁 để xem thử trước khi áp dụng, hoặc Xuất/Nhập Custom Scene bằng JSON</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button id="btn-export-scenes" class="btn btn-sm">Xuất JSON</button>
            <label class="btn btn-sm" style="cursor:pointer;">
              Nhập JSON
              <input id="input-import-scenes" type="file" accept=".json" style="display:none;" />
            </label>
          </div>
        </div>

        <div class="preset-grid" style="margin-bottom:12px;">
          <button class="preset-chip ${(c.sceneMode || 'auto') === 'auto' ? 'selected' : ''}" data-scene-mode="auto">
            Auto (Theo thể loại)
          </button>
          <button class="preset-chip ${(c.sceneMode || 'auto') === 'custom' ? 'selected' : ''}" data-scene-mode="custom">
            Custom Mixer
          </button>
          ${BUILTIN_GENRE_SCENES.map(
            (sc) => `
              <span style="display:inline-flex;align-items:center;gap:2px;">
                <button class="preset-chip ${(c.sceneMode || 'auto') === sc.id ? 'selected' : ''}" data-scene-mode="${this.esc(sc.id)}">
                  ${this.esc(sc.label)}
                </button>
                <button class="btn btn-sm btn-ghost" data-preview-scene="${this.esc(sc.id)}" title="Xem thử trước khi áp dụng" style="padding:3px 6px;">👁</button>
              </span>`,
          ).join('')}
          ${(c.customScenes || [])
            .map(
              (cs) => `
              <span style="display:inline-flex;align-items:center;gap:2px;">
                <button class="preset-chip ${(c.sceneMode || 'auto') === cs.id ? 'selected' : ''}" data-scene-mode="${this.esc(cs.id)}">
                  ★ ${this.esc(cs.name)}
                </button>
                <button class="btn btn-sm btn-ghost" data-preview-scene="${this.esc(cs.id)}" title="Xem thử" style="padding:3px 6px;">👁</button>
                <button class="btn btn-sm btn-ghost" data-del-scene="${this.esc(cs.id)}" title="Xóa Scene" style="padding:3px 7px;">×</button>
              </span>`,
            )
            .join('')}
        </div>

        <div class="search-row" style="margin-bottom:${this.sceneImportFeedback ? '8px' : '0'};">
          <input id="input-custom-scene-name" class="input" placeholder="Đặt tên Custom Scene mới (vd: Chill Đêm Khuya)..." />
          <button id="btn-save-custom-scene" class="btn btn-primary" style="white-space:nowrap;">+ Lưu Custom Scene</button>
        </div>
        ${
          this.sceneImportFeedback
            ? `<div class="msg-banner ${this.sceneImportFeedback.ok ? 'ok' : 'err'}">${this.esc(this.sceneImportFeedback.text)}</div>`
            : ''
        }
      </section>

      <div class="two-col">
        <section class="panel">
          <div class="panel-head">
            <div>
              <div class="panel-title">Hiệu ứng chữ, Chuyển câu & Visualizer</div>
              <div class="panel-sub">8 hiệu ứng chữ, 5 chuyển câu & 11 Visualizer</div>
            </div>
          </div>

          <div class="setting-row">
            <div><div class="setting-label">Hiệu ứng chữ</div></div>
            <div class="setting-control">
              <select id="sel-text-effect" class="select" style="width:220px;">
                ${textEffects
                  .map(
                    (e) =>
                      `<option value="${e.id}" ${(c.textEffect || 'auto') === e.id ? 'selected' : ''}>${e.label}</option>`,
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="setting-row">
            <div><div class="setting-label">Chuyển động giữa câu</div></div>
            <div class="setting-control">
              <select id="sel-line-transition" class="select" style="width:220px;">
                ${transitions
                  .map(
                    (t) =>
                      `<option value="${t.id}" ${(c.lineTransition || 'auto') === t.id ? 'selected' : ''}>${t.label}</option>`,
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="setting-row">
            <div><div class="setting-label">Visualizer (11 kiểu)</div></div>
            <div class="setting-control">
              <select id="sel-visualizer-v6" class="select" style="width:220px;">
                ${visualizers
                  .map(
                    (v) =>
                      `<option value="${v.id}" ${(c.visualizerStyle || 'auto') === v.id ? 'selected' : ''}>${v.label}</option>`,
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="setting-row">
            <div><div class="setting-label">Cường độ tổng (Intensity)</div></div>
            <div class="setting-control">
              <input id="rng-fx-intensity" class="slider" type="range" min="0" max="1" step="0.05" value="${c.fxIntensity ?? 0.85}" />
              <span class="range-val" id="val-fx-intensity">${Math.round((c.fxIntensity ?? 0.85) * 100)}%</span>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <div class="panel-title">Effect Mixer v0.7 (Bật/tắt & Cường độ riêng)</div>
              <div class="panel-sub">Ghi đè trực tiếp từng lớp hiệu ứng âm nhạc & thẩm mỹ</div>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;padding-bottom:10px;font-size:12.5px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-fx-shockwave" type="checkbox" ${(c.fxShockwave ?? true) ? 'checked' : ''} />
              Beat Shockwave
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-fx-bass-aura" type="checkbox" ${(c.fxBassAura ?? true) ? 'checked' : ''} />
              Bass Aura
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-fx-treble" type="checkbox" ${(c.fxTrebleSparkles ?? true) ? 'checked' : ''} />
              Treble Sparkles
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-fx-beat-drop" type="checkbox" ${(c.fxBeatDrop ?? true) ? 'checked' : ''} />
              Beat Drop Boost
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-fx-energy" type="checkbox" ${(c.fxEnergyCurve ?? true) ? 'checked' : ''} />
              Energy Curve
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-readability" type="checkbox" ${c.readabilityMode ? 'checked' : ''} />
              Readability Mode
            </label>
          </div>

          <div class="setting-row" style="padding:7px 0;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;">
              <input id="chk-fx-grad-flow" type="checkbox" ${(c.fxGradientFlow ?? true) ? 'checked' : ''} />
              Gradient Flow
            </label>
            <div class="setting-control">
              <input id="rng-fx-grad" class="slider" style="width:110px;" type="range" min="0" max="1" step="0.05" value="${c.fxGradientFlowIntensity ?? 0.75}" />
              <span class="range-val" id="val-fx-grad">${Math.round((c.fxGradientFlowIntensity ?? 0.75) * 100)}%</span>
            </div>
          </div>

          <div class="setting-row" style="padding:7px 0;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;">
              <input id="chk-fx-trails" type="checkbox" ${c.fxMotionTrails ? 'checked' : ''} />
              Motion Trails
            </label>
            <div class="setting-control">
              <input id="rng-fx-trails" class="slider" style="width:110px;" type="range" min="0" max="1" step="0.05" value="${c.fxMotionTrailsIntensity ?? 0.75}" />
              <span class="range-val" id="val-fx-trails">${Math.round((c.fxMotionTrailsIntensity ?? 0.75) * 100)}%</span>
            </div>
          </div>

          <div class="setting-row" style="padding:7px 0;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;">
              <input id="chk-fx-spotlight" type="checkbox" ${(c.fxSoftSpotlight ?? true) ? 'checked' : ''} />
              Soft Spotlight
            </label>
            <div class="setting-control">
              <input id="rng-fx-spot" class="slider" style="width:110px;" type="range" min="0" max="1" step="0.05" value="${c.fxSoftSpotlightIntensity ?? 0.75}" />
              <span class="range-val" id="val-fx-spot">${Math.round((c.fxSoftSpotlightIntensity ?? 0.75) * 100)}%</span>
            </div>
          </div>

          <div class="setting-row" style="padding:7px 0;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;">
              <input id="chk-fx-freq-part" type="checkbox" ${(c.fxFreqParticles ?? true) ? 'checked' : ''} />
              Frequency Particles
            </label>
            <div class="setting-control">
              <input id="rng-fx-freq" class="slider" style="width:110px;" type="range" min="0" max="1" step="0.05" value="${c.fxFreqParticlesIntensity ?? 0.75}" />
              <span class="range-val" id="val-fx-freq">${Math.round((c.fxFreqParticlesIntensity ?? 0.75) * 100)}%</span>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  private renderLayoutTab(s: FullStatePayload): string {
    const c = s.config;
    const visStyle = c.visualizerStyle || 'auto';
    const wordStyle = c.wordHighlightOverride || 'auto';
    const density = c.particleDensity ?? 1.0;
    const fontOv = c.fontFamilyOverride || '';
    const fontChoices = [
      { label: 'Auto (Theo Preset)', value: '' },
      { label: 'Be Vietnam Pro', value: "'Be Vietnam Pro'" },
      { label: 'Oswald (Rap/Rock)', value: "'Oswald'" },
      { label: 'Lora (Ballad Serif)', value: "'Lora'" },
      { label: 'Chakra Petch (EDM)', value: "'Chakra Petch'" },
      { label: 'Plus Jakarta Sans', value: "'Plus Jakarta Sans'" },
      { label: 'Playfair Display', value: "'Playfair Display'" },
    ];

    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Hiệu ứng & Thẩm mỹ (VFX Studio)</div>
            <div class="panel-sub">Tùy biến màu ảnh bìa, đĩa than quay, kiểu hiển thị 3 dòng, Visualizer, chữ chạy & Font mà không cần sửa JSON</div>
          </div>
          ${
            s.albumAccentColor
              ? `<span class="tag" style="display:inline-flex;align-items:center;gap:6px;">
                  <span style="width:10px;height:10px;border-radius:50%;background:${this.esc(s.albumAccentColor)};display:inline-block;"></span>
                  Màu bìa: ${this.esc(s.albumAccentColor)}
                </span>`
              : ''
          }
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Thẩm mỹ theo bài hát & Bố cục Apple Music</div>
            <div class="setting-desc">Tự pha màu glow/hạt theo ảnh bìa, đĩa than quay theo nhạc và hiển thị 3–4 dòng có chiều sâu</div>
          </div>
          <div class="setting-control" style="flex-wrap:wrap;gap:12px;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-adaptive-color" type="checkbox" ${c.adaptiveAlbumColor ? 'checked' : ''} />
              Màu theo ảnh bìa
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-spinning-vinyl" type="checkbox" ${c.showSpinningVinyl ? 'checked' : ''} />
              Đĩa than quay
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-cinematic-multi" type="checkbox" ${c.cinematicMultiLine ? 'checked' : ''} />
              Cinematic 3 dòng
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-glass-backdrop" type="checkbox" ${c.glassBackdrop ? 'checked' : ''} />
              Nền kính mờ (Glass Pill)
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Kiểu Visualizer sóng nhạc</div>
            <div class="setting-desc">Chọn cột đỉnh Hi-Fi (Peak Bars), sóng lụa (Silk Wave), vòng tròn quỹ đạo (Halo) hoặc tự động</div>
          </div>
          <div class="setting-control">
            <div class="segmented">
              <button data-vis-style="auto" class="${visStyle === 'auto' ? 'active' : ''}">Auto</button>
              <button data-vis-style="bars" class="${visStyle === 'bars' ? 'active' : ''}">Peak Bars</button>
              <button data-vis-style="silk" class="${visStyle === 'silk' ? 'active' : ''}">Silk Wave</button>
              <button data-vis-style="halo" class="${visStyle === 'halo' ? 'active' : ''}">Halo</button>
              <button data-vis-style="off" class="${visStyle === 'off' ? 'active' : ''}">Tắt</button>
            </div>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Kiểu hiệu ứng chữ chạy (Word Highlight)</div>
            <div class="setting-desc">Liquid Karaoke chảy màu mượt từng chữ, Pop bật mạnh, Glow phát sáng mềm hoặc Underline</div>
          </div>
          <div class="setting-control">
            <div class="segmented">
              <button data-word-style="auto" class="${wordStyle === 'auto' ? 'active' : ''}">Auto</button>
              <button data-word-style="karaoke" class="${wordStyle === 'karaoke' ? 'active' : ''}">Liquid</button>
              <button data-word-style="pop" class="${wordStyle === 'pop' ? 'active' : ''}">Pop</button>
              <button data-word-style="glow" class="${wordStyle === 'glow' ? 'active' : ''}">Glow</button>
              <button data-word-style="underline" class="${wordStyle === 'underline' ? 'active' : ''}">Line</button>
            </div>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Mật độ hạt VFX (Particle Density)</div>
            <div class="setting-desc">Điều chỉnh số lượng hạt bắn ra từ chữ đang hát và hạt nền xung quanh</div>
          </div>
          <div class="setting-control">
            <input id="rng-particles" class="slider" type="range" min="0" max="1.6" step="0.1" value="${density}" />
            <span class="range-val" id="val-particles">${Math.round(density * 100)}%</span>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Chọn nhanh Font tiếng Việt</div>
            <div class="setting-desc">Đổi font chữ trực tiếp cho toàn bộ overlay</div>
          </div>
          <div class="setting-control">
            <select id="sel-font-override" class="select" style="width:240px;">
              ${fontChoices
                .map(
                  (f) =>
                    `<option value="${this.esc(f.value)}" ${fontOv === f.value ? 'selected' : ''}>${this.esc(f.label)}</option>`,
                )
                .join('')}
            </select>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Lớp phủ Desktop & Tương thích Live Wallpaper</div>
            <div class="panel-sub">Không thay thế hình nền hay can thiệp WorkerW — hoạt động song song Wallpaper Engine & Lively Wallpaper</div>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Chế độ lớp phủ (Z-Order)</div>
            <div class="setting-desc">Desktop Layer nằm trên Live Wallpaper & dưới ứng dụng; Always on Top nổi xuyên chuột</div>
          </div>
          <div class="setting-control">
            <div class="segmented">
              <button data-placement="desktopLayer" class="${c.placementMode === 'desktopLayer' ? 'active' : ''}">
                Desktop Layer
              </button>
              <button data-placement="alwaysOnTop" class="${c.placementMode === 'alwaysOnTop' ? 'active' : ''}">
                Always on Top
              </button>
            </div>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Vị trí neo trên màn hình</div>
            <div class="setting-desc">Hoặc nhấn Ctrl+Shift+L để kéo thả vị trí tự do</div>
          </div>
          <div class="setting-control">
            <select id="sel-anchor" class="select" style="width:250px;">
              <option value="bottomCenter" ${c.anchor === 'bottomCenter' ? 'selected' : ''}>Dưới — Giữa (Khuyên dùng)</option>
              <option value="center" ${c.anchor === 'center' ? 'selected' : ''}>Chính giữa màn hình</option>
              <option value="topCenter" ${c.anchor === 'topCenter' ? 'selected' : ''}>Trên — Giữa</option>
              <option value="bottomLeft" ${c.anchor === 'bottomLeft' ? 'selected' : ''}>Dưới — Góc trái</option>
              <option value="custom" ${c.anchor === 'custom' ? 'selected' : ''}>Tùy chỉnh (Kéo thả)</option>
            </select>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Màn hình hiển thị</div>
            <div class="setting-desc">Hỗ trợ thiết lập đa màn hình Windows</div>
          </div>
          <div class="setting-control">
            <select id="sel-monitor" class="select" style="width:270px;">
              ${s.monitors
                .map(
                  (m) =>
                    `<option value="${m.index}" ${c.monitorIndex === m.index ? 'selected' : ''}>${this.esc(m.name)}</option>`,
                )
                .join('')}
            </select>
            <button id="btn-refresh-monitors" class="btn btn-sm">Quét lại</button>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Tỉ lệ chữ (Scale)</div>
            <div class="setting-desc">Phóng to hoặc thu gọn toàn bộ khối lyric</div>
          </div>
          <div class="setting-control">
            <input id="rng-scale" class="slider" type="range" min="0.65" max="1.6" step="0.05" value="${c.scale}" />
            <span class="range-val" id="val-scale">${Math.round(c.scale * 100)}%</span>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Độ trong suốt (Opacity)</div>
            <div class="setting-desc">Hòa chữ tự nhiên vào Live Wallpaper</div>
          </div>
          <div class="setting-control">
            <input id="rng-opacity" class="slider" type="range" min="0.35" max="1.0" step="0.01" value="${c.opacity}" />
            <span class="range-val" id="val-opacity">${Math.round(c.opacity * 100)}%</span>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Độ nhạy rung theo Bass / Beat</div>
            <div class="setting-desc">Điều chỉnh biên độ phản ứng theo WASAPI Loopback FFT</div>
          </div>
          <div class="setting-control">
            <input id="rng-beat" class="slider" type="range" min="0" max="1.6" step="0.1" value="${c.beatReactivity}" />
            <span class="range-val" id="val-beat">${Math.round(c.beatReactivity * 100)}%</span>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Hiển thị câu tiếp theo & nhãn bài hát</div>
            <div class="setting-desc">Giữ giao diện tối giản tối đa khi xem hình nền động</div>
          </div>
          <div class="setting-control">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-next-line" type="checkbox" ${c.showUpcomingLine ? 'checked' : ''} />
              Câu kế tiếp
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin-left:10px;">
              <input id="chk-track-badge" type="checkbox" ${c.showTrackBadge ? 'checked' : ''} />
              Nhãn bài hát
            </label>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Hiệu năng & Chất lượng đồ họa (Quality / Adaptive FPS)</div>
            <div class="setting-desc">
              Đo trực tiếp: <strong id="perf-monitor-readout">Đang đo FPS...</strong>
            </div>
          </div>
          <div class="setting-control" style="flex-wrap:wrap;gap:10px;">
            <div class="segmented">
              <button data-quality="low" class="${(c.qualityPreset || 'high') === 'low' ? 'active' : ''}">Low</button>
              <button data-quality="balanced" class="${(c.qualityPreset || 'high') === 'balanced' ? 'active' : ''}">Balanced</button>
              <button data-quality="high" class="${(c.qualityPreset || 'high') === 'high' ? 'active' : ''}">High</button>
              <button data-quality="ultra" class="${(c.qualityPreset || 'high') === 'ultra' ? 'active' : ''}">Ultra</button>
            </div>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-adaptive-fps" type="checkbox" ${(c.adaptiveFps ?? true) ? 'checked' : ''} />
              Adaptive FPS (60/30)
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-auto-quality" type="checkbox" ${(c.autoQuality ?? true) ? 'checked' : ''} />
              Auto Quality
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-label">Chế độ Ngủ thông minh khi Pause (0% GPU/CPU)</div>
            <div class="setting-desc">Ngủ Canvas VFX sau khi tạm dừng nhạc hoặc tự ẩn hẳn Overlay để trả lại Live Wallpaper sạch sẽ</div>
          </div>
          <div class="setting-control" style="flex-wrap:wrap;gap:12px;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="chk-auto-hide-pause" type="checkbox" ${c.autoHideOnPause ? 'checked' : ''} />
              Tự ẩn khi Pause nhạc
            </label>
            <select id="sel-sleep-min" class="select" style="width:170px;">
              <option value="0" ${(c.sleepAfterPauseMin ?? 5) === 0 ? 'selected' : ''}>Ngủ VFX: Tắt</option>
              <option value="1" ${(c.sleepAfterPauseMin ?? 5) === 1 ? 'selected' : ''}>Ngủ sau 1 phút</option>
              <option value="3" ${(c.sleepAfterPauseMin ?? 5) === 3 ? 'selected' : ''}>Ngủ sau 3 phút</option>
              <option value="5" ${(c.sleepAfterPauseMin ?? 5) === 5 ? 'selected' : ''}>Ngủ sau 5 phút</option>
              <option value="10" ${(c.sleepAfterPauseMin ?? 5) === 10 ? 'selected' : ''}>Ngủ sau 10 phút</option>
            </select>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Cập nhật phiên bản (GitHub Releases)</div>
            <div class="panel-sub">
              Phiên bản hiện tại: <strong>v${this.esc(this.updateResult?.currentVersion || '0.7.0')}</strong> — Nhập GitHub repo (vd: <code>username/lyric-pulse</code>) để kiểm tra & tự tải bộ cài đặt mới
            </div>
          </div>
          <button id="btn-check-update" class="btn btn-sm btn-primary" ${this.updateChecking ? 'disabled' : ''}>
            ${this.updateChecking ? 'Đang kiểm tra...' : 'Kiểm tra cập nhật'}
          </button>
        </div>

        <div class="search-row" style="margin-bottom:${this.updateResult || this.updateError ? '10px' : '0'};">
          <input
            id="input-update-repo"
            class="input"
            placeholder="username/lyric-pulse hoặc https://github.com/username/lyric-pulse"
            value="${this.esc(c.updateRepo || '')}"
          />
          <button id="btn-save-update-repo" class="btn btn-sm" style="white-space:nowrap;">Lưu Repo</button>
        </div>

        ${
          this.updateError
            ? `<div class="msg-banner err">${this.esc(this.updateError)}</div>`
            : ''
        }

        ${
          this.updateResult
            ? this.updateResult.hasUpdate
              ? `<div class="msg-banner ok" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                  <div>
                    <strong>Đã có phiên bản mới v${this.esc(this.updateResult.latestVersion)}!</strong>
                    ${
                      this.updateResult.releaseNotes
                        ? `<div style="opacity:.85;margin-top:4px;font-size:12px;white-space:pre-line;">${this.esc(this.updateResult.releaseNotes.slice(0, 260))}</div>`
                        : ''
                    }
                  </div>
                  ${
                    this.updateResult.downloadUrl
                      ? `<button id="btn-install-update" class="btn btn-sm btn-primary" ${this.updateInstalling ? 'disabled' : ''}>
                          ${this.updateInstalling ? 'Đang tải & mở bộ cài...' : 'Tải & Cài đặt ngay'}
                        </button>`
                      : `<span class="tag">Chưa có file .exe trong Release</span>`
                  }
                </div>`
              : `<div class="msg-banner ok">Bạn đang dùng phiên bản mới nhất (v${this.esc(this.updateResult.currentVersion)}).</div>`
            : ''
        }
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Nguồn nhận diện thể loại (Tùy chọn)</div>
            <div class="panel-sub">Mặc định đã dùng iTunes + MusicBrainz + WASAPI BPM/Bass không cần key. Nhập Last.fm API key để tăng độ chính xác cho nhạc Indie/Underground.</div>
          </div>
        </div>
        <div class="search-row" style="margin-bottom:0;">
          <input
            id="input-lastfm-key"
            class="input"
            type="password"
            placeholder="Last.fm API Key (tùy chọn)..."
            value="${this.esc(c.lastfmApiKey)}"
          />
          <button id="btn-save-lastfm" class="btn btn-primary" style="white-space:nowrap;">Lưu Key</button>
        </div>
      </section>
    `;
  }

  private renderPresetsTab(s: FullStatePayload): string {
    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Trình chỉnh sửa JSON Theme Preset</div>
            <div class="panel-sub">Tùy chỉnh font chữ, màu sắc, glow, kiểu animation (slam / bloom / pulse / drift / impact / silk) và biên độ bass</div>
          </div>
          <button id="btn-reset-presets" class="btn btn-sm btn-ghost">Khôi phục mặc định</button>
        </div>

        <div class="preset-grid" style="margin-bottom:12px;">
          ${s.presets
            .map(
              (p) => `
              <button
                class="preset-chip ${this.editingPresetId === p.id ? 'selected' : ''}"
                data-edit-preset="${this.esc(p.id)}"
              >
                ${this.esc(p.name)}
              </button>`,
            )
            .join('')}
        </div>

        <textarea id="json-preset-editor" class="json-editor" spellcheck="false">${this.esc(this.jsonDraft)}</textarea>

        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
          <button id="btn-apply-json" class="btn btn-primary">Lưu & Áp dụng Preset JSON</button>
        </div>

        ${
          this.jsonFeedback
            ? `<div class="msg-banner ${this.jsonFeedback.ok ? 'ok' : 'err'}">${this.esc(this.jsonFeedback.text)}</div>`
            : ''
        }
      </section>
    `;
  }

  private bindEvents() {
    // Topbar actions
    this.root.querySelector('#btn-topbar-update')?.addEventListener('click', () => {
      this.activeTab = 'layout';
      this.render();
      void this.runUpdateCheck();
    });
    this.root.querySelector('#btn-toggle-drag')?.addEventListener('click', () => {
      void bridge.toggleClickThrough();
    });
    this.root.querySelector('#btn-toggle-vis')?.addEventListener('click', () => {
      void bridge.toggleOverlayVisibility();
    });

    // Tab switching
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab as TabKey;
        this.jsonFeedback = null;
        this.render();
      });
    });

    // Preset quick switcher
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.preset!;
        void bridge.setPresetOverride(val === 'auto' ? null : val);
      });
    });

    // Lock preset for current song
    this.root.querySelector('#btn-lock-track')?.addEventListener('click', () => {
      if (!this.state) return;
      if (this.state.genre.locked) {
        void bridge.lockTrackPreset(null);
      } else {
        void bridge.lockTrackPreset(this.state.activePresetId);
      }
    });

    // Sync offset slider & nudges
    const offsetSlider = this.root.querySelector<HTMLInputElement>('#offset-slider');
    const offsetReadout = this.root.querySelector<HTMLElement>('#offset-readout');
    offsetSlider?.addEventListener('input', () => {
      const val = parseInt(offsetSlider.value, 10) || 0;
      if (offsetReadout) offsetReadout.textContent = val >= 0 ? `+${val} ms` : `${val} ms`;
    });
    offsetSlider?.addEventListener('change', () => {
      const val = parseInt(offsetSlider.value, 10) || 0;
      void bridge.setTrackOffset(val);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-offset-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseInt(btn.dataset.offsetDelta!, 10) || 0;
        const next = (this.state?.trackOffsetMs || 0) + delta;
        void bridge.setTrackOffset(next);
      });
    });

    this.root.querySelector('[data-offset-reset]')?.addEventListener('click', () => {
      void bridge.setTrackOffset(0);
    });

    // Alternate lyric selection & preview
    this.root.querySelectorAll<HTMLButtonElement>('[data-lyric-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void bridge.selectLyricCandidate(btn.dataset.lyricId!);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-preview-lyric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.previewLyric!;
        this.previewLyricId = this.previewLyricId === id ? null : id;
        this.render();
      });
    });

    // Manual LRCLIB search
    this.root.querySelector('#manual-search-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const title = this.root.querySelector<HTMLInputElement>('#search-title')?.value.trim() || '';
      const artist = this.root.querySelector<HTMLInputElement>('#search-artist')?.value.trim() || '';
      if (title) {
        void bridge.searchLyricsManual(title, artist);
      }
    });

    // Local .lrc import
    this.root.querySelector<HTMLInputElement>('#input-local-lrc')?.addEventListener('change', (ev) => {
      const input = ev.target as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '');
        if (text.trim()) {
          void bridge.importLocalLrc(text, file.name.replace(/\.[^.]+$/, ''));
        }
      };
      reader.readAsText(file, 'utf-8');
    });

    // Demo Mode controls
    this.root.querySelector('#btn-toggle-demo')?.addEventListener('click', () => {
      if (!this.state) return;
      const nextCfg: AppConfig = { ...this.state.config, demoMode: !this.state.config.demoMode };
      void bridge.updateConfig(nextCfg);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-demo-track]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!this.state) return;
        const next = await bridge.selectDemoTrack(btn.dataset.demoTrack!);
        this.state = next;
        this.render();
      });
    });

    // v0.7 Scene Preview, Reset, Import/Export & Effect Mixer
    this.root.querySelectorAll<HTMLButtonElement>('[data-preview-scene]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.previewScene!;
        this.previewSceneId = this.previewSceneId === sid ? null : sid;
        this.render();
      });
    });

    this.root.querySelector('#btn-cancel-preview')?.addEventListener('click', () => {
      this.previewSceneId = null;
      this.render();
    });

    this.root.querySelector('#btn-apply-preview')?.addEventListener('click', () => {
      if (!this.state || !this.previewSceneId) return;
      const mode = this.previewSceneId;
      this.previewSceneId = null;
      void bridge.updateConfig({
        ...this.state.config,
        sceneMode: mode,
        textEffect: 'auto',
        lineTransition: 'auto',
        visualizerStyle: 'auto',
      });
    });

    this.root.querySelector('#btn-reset-scene')?.addEventListener('click', () => {
      if (!this.state) return;
      this.previewSceneId = null;
      this.sceneImportFeedback = { ok: true, text: 'Đã khôi phục toàn bộ thiết lập hiệu ứng về mặc định.' };
      void bridge.updateConfig({
        ...this.state.config,
        sceneMode: 'auto',
        textEffect: 'auto',
        lineTransition: 'auto',
        visualizerStyle: 'auto',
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
        readabilityMode: false,
      });
    });

    this.root.querySelector('#btn-export-scenes')?.addEventListener('click', () => {
      if (!this.state) return;
      const payload = JSON.stringify(this.state.config.customScenes || [], null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'lyricpulse-scenes.json';
      a.click();
      URL.revokeObjectURL(url);
      this.sceneImportFeedback = { ok: true, text: 'Đã xuất file lyricpulse-scenes.json.' };
      this.render();
    });

    this.root.querySelector<HTMLInputElement>('#input-import-scenes')?.addEventListener('change', (ev) => {
      const file = (ev.target as HTMLInputElement).files?.[0];
      if (!file || !this.state) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (!this.state) return;
        try {
          const parsed = JSON.parse(String(reader.result || '[]'));
          const arr: CustomScene[] = Array.isArray(parsed) ? parsed : [parsed];
          const valid = arr.filter((x) => x && typeof x.name === 'string' && typeof x.textEffect === 'string');
          if (valid.length === 0) throw new Error('File JSON không chứa Custom Scene hợp lệ.');
          const merged = [
            ...(this.state.config.customScenes || []),
            ...valid.map((s, idx) => ({ ...s, id: s.id || `imported-${Date.now()}-${idx}` })),
          ];
          this.sceneImportFeedback = { ok: true, text: `Đã nhập ${valid.length} Custom Scene thành công.` };
          void bridge.updateConfig({ ...this.state.config, customScenes: merged });
        } catch (err) {
          this.sceneImportFeedback = {
            ok: false,
            text: `Lỗi nhập JSON: ${err instanceof Error ? err.message : String(err)}`,
          };
          this.render();
        }
      };
      reader.readAsText(file, 'utf-8');
    });

    // v0.6 Effect Mixer, Scene Mode & Custom Scenes
    this.root.querySelectorAll<HTMLButtonElement>('[data-scene-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        const mode = btn.dataset.sceneMode!;
        const cs = (this.state.config.customScenes || []).find((x) => x.id === mode);
        if (cs) {
          void bridge.updateConfig({
            ...this.state.config,
            sceneMode: mode,
            textEffect: cs.textEffect,
            lineTransition: cs.lineTransition,
            visualizerStyle: cs.visualizerStyle,
            fxShockwave: cs.fxShockwave,
            fxBassAura: cs.fxBassAura,
            fxTrebleSparkles: cs.fxTrebleSparkles,
            fxBeatDrop: cs.fxBeatDrop,
            fxEnergyCurve: cs.fxEnergyCurve,
            fxIntensity: cs.fxIntensity,
            glassBackdrop: cs.glassBackdrop,
          });
        } else {
          void bridge.updateConfig({
            ...this.state.config,
            sceneMode: mode,
            textEffect: 'auto',
            lineTransition: 'auto',
            visualizerStyle: 'auto',
          });
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-del-scene]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        const delId = btn.dataset.delScene!;
        const remaining = (this.state.config.customScenes || []).filter((x) => x.id !== delId);
        void bridge.updateConfig({
          ...this.state.config,
          sceneMode: this.state.config.sceneMode === delId ? 'auto' : this.state.config.sceneMode,
          customScenes: remaining,
        });
      });
    });

    this.root.querySelector('#btn-save-custom-scene')?.addEventListener('click', () => {
      if (!this.state) return;
      const input = this.root.querySelector<HTMLInputElement>('#input-custom-scene-name');
      const name = input?.value.trim() || `Custom Scene ${(this.state.config.customScenes?.length || 0) + 1}`;
      const resolved = resolveVfxScene(this.state.config, this.state.activePresetId);
      const newScene: CustomScene = {
        id: `custom-${Date.now()}`,
        name,
        textEffect: resolved.textEffect,
        lineTransition: resolved.lineTransition,
        visualizerStyle: resolved.visualizerStyle,
        fxShockwave: resolved.fxShockwave,
        fxBassAura: resolved.fxBassAura,
        fxTrebleSparkles: resolved.fxTrebleSparkles,
        fxBeatDrop: resolved.fxBeatDrop,
        fxEnergyCurve: resolved.fxEnergyCurve,
        fxIntensity: resolved.fxIntensity,
        glassBackdrop: this.state.config.glassBackdrop,
        fxGradientFlow: resolved.fxGradientFlow,
        fxMotionTrails: resolved.fxMotionTrails,
        fxSoftSpotlight: resolved.fxSoftSpotlight,
        fxFreqParticles: resolved.fxFreqParticles,
      };
      const nextScenes = [...(this.state.config.customScenes || []), newScene];
      void bridge.updateConfig({
        ...this.state.config,
        sceneMode: newScene.id,
        customScenes: nextScenes,
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-text-effect')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        textEffect: (ev.target as HTMLSelectElement).value,
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-line-transition')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        lineTransition: (ev.target as HTMLSelectElement).value,
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-visualizer-v6')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        visualizerStyle: (ev.target as HTMLSelectElement).value,
      });
    });

    const bindFxCheck = (
      id: string,
      key:
        | 'fxShockwave'
        | 'fxBassAura'
        | 'fxTrebleSparkles'
        | 'fxBeatDrop'
        | 'fxEnergyCurve'
        | 'fxGradientFlow'
        | 'fxMotionTrails'
        | 'fxSoftSpotlight'
        | 'fxFreqParticles'
        | 'readabilityMode'
        | 'autoQuality'
        | 'motionReduction',
    ) => {
      this.root.querySelector<HTMLInputElement>(id)?.addEventListener('change', (ev) => {
        if (!this.state) return;
        void bridge.updateConfig({
          ...this.state.config,
          [key]: (ev.target as HTMLInputElement).checked,
        });
      });
    };
    bindFxCheck('#chk-fx-shockwave', 'fxShockwave');
    bindFxCheck('#chk-fx-bass-aura', 'fxBassAura');
    bindFxCheck('#chk-fx-treble', 'fxTrebleSparkles');
    bindFxCheck('#chk-fx-beat-drop', 'fxBeatDrop');
    bindFxCheck('#chk-fx-energy', 'fxEnergyCurve');
    bindFxCheck('#chk-fx-grad-flow', 'fxGradientFlow');
    bindFxCheck('#chk-fx-trails', 'fxMotionTrails');
    bindFxCheck('#chk-fx-spotlight', 'fxSoftSpotlight');
    bindFxCheck('#chk-fx-freq-part', 'fxFreqParticles');
    bindFxCheck('#chk-readability', 'readabilityMode');
    bindFxCheck('#chk-auto-quality', 'autoQuality');
    bindFxCheck('#chk-motion-reduction', 'motionReduction');

    // VFX Studio controls
    this.root.querySelector<HTMLInputElement>('#chk-adaptive-color')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        adaptiveAlbumColor: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelector<HTMLInputElement>('#chk-spinning-vinyl')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        showSpinningVinyl: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelector<HTMLInputElement>('#chk-cinematic-multi')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        cinematicMultiLine: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelector<HTMLInputElement>('#chk-glass-backdrop')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        glassBackdrop: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-vis-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        void bridge.updateConfig({
          ...this.state.config,
          visualizerStyle: btn.dataset.visStyle!,
        });
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-word-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        void bridge.updateConfig({
          ...this.state.config,
          wordHighlightOverride: btn.dataset.wordStyle!,
        });
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-font-override')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        fontFamilyOverride: (ev.target as HTMLSelectElement).value,
      });
    });

    // Layout & Placement controls
    this.root.querySelectorAll<HTMLButtonElement>('[data-placement]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        const mode = btn.dataset.placement as PlacementMode;
        void bridge.updateConfig({ ...this.state.config, placementMode: mode });
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-anchor')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      const anchor = (ev.target as HTMLSelectElement).value as OverlayAnchor;
      void bridge.updateConfig({ ...this.state.config, anchor });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-monitor')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      const monitorIndex = parseInt((ev.target as HTMLSelectElement).value, 10) || 0;
      void bridge.updateConfig({ ...this.state.config, monitorIndex });
    });

    this.root.querySelector('#btn-refresh-monitors')?.addEventListener('click', () => {
      void bridge.refreshMonitors();
    });

    const bindRange = (
      id: string,
      valId: string,
      key:
        | 'scale'
        | 'opacity'
        | 'beatReactivity'
        | 'particleDensity'
        | 'fxIntensity'
        | 'fxGradientFlowIntensity'
        | 'fxMotionTrailsIntensity'
        | 'fxSoftSpotlightIntensity'
        | 'fxFreqParticlesIntensity',
    ) => {
      const el = this.root.querySelector<HTMLInputElement>(id);
      const valEl = this.root.querySelector<HTMLElement>(valId);
      el?.addEventListener('input', () => {
        if (valEl) valEl.textContent = `${Math.round(parseFloat(el.value) * 100)}%`;
      });
      el?.addEventListener('change', (ev) => {
        if (!this.state) return;
        const val = parseFloat((ev.target as HTMLInputElement).value);
        void bridge.updateConfig({ ...this.state.config, [key]: val });
      });
    };
    bindRange('#rng-scale', '#val-scale', 'scale');
    bindRange('#rng-opacity', '#val-opacity', 'opacity');
    bindRange('#rng-beat', '#val-beat', 'beatReactivity');
    bindRange('#rng-particles', '#val-particles', 'particleDensity');
    bindRange('#rng-fx-intensity', '#val-fx-intensity', 'fxIntensity');
    bindRange('#rng-fx-grad', '#val-fx-grad', 'fxGradientFlowIntensity');
    bindRange('#rng-fx-trails', '#val-fx-trails', 'fxMotionTrailsIntensity');
    bindRange('#rng-fx-spot', '#val-fx-spot', 'fxSoftSpotlightIntensity');
    bindRange('#rng-fx-freq', '#val-fx-freq', 'fxFreqParticlesIntensity');

    this.root.querySelector<HTMLInputElement>('#chk-next-line')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        showUpcomingLine: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelector<HTMLInputElement>('#chk-track-badge')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        showTrackBadge: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        void bridge.updateConfig({
          ...this.state.config,
          qualityPreset: btn.dataset.quality!,
        });
      });
    });

    this.root.querySelector<HTMLInputElement>('#chk-adaptive-fps')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        adaptiveFps: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelector<HTMLInputElement>('#chk-auto-hide-pause')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      void bridge.updateConfig({
        ...this.state.config,
        autoHideOnPause: (ev.target as HTMLInputElement).checked,
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-sleep-min')?.addEventListener('change', (ev) => {
      if (!this.state) return;
      const sleepAfterPauseMin = parseInt((ev.target as HTMLSelectElement).value, 10) || 0;
      void bridge.updateConfig({
        ...this.state.config,
        sleepAfterPauseMin,
      });
    });

    this.root.querySelector('#btn-save-lastfm')?.addEventListener('click', () => {
      if (!this.state) return;
      const key = this.root.querySelector<HTMLInputElement>('#input-lastfm-key')?.value.trim() || '';
      void bridge.updateConfig({ ...this.state.config, lastfmApiKey: key });
    });

    // GitHub Releases Updater controls
    this.root.querySelector('#btn-save-update-repo')?.addEventListener('click', () => {
      if (!this.state) return;
      const repo = this.root.querySelector<HTMLInputElement>('#input-update-repo')?.value.trim() || '';
      void bridge.updateConfig({ ...this.state.config, updateRepo: repo });
    });

    this.root.querySelector('#btn-check-update')?.addEventListener('click', () => {
      const repo = this.root.querySelector<HTMLInputElement>('#input-update-repo')?.value.trim() || '';
      void this.runUpdateCheck(repo);
    });

    this.root.querySelector('#btn-install-update')?.addEventListener('click', async () => {
      if (!this.updateResult?.downloadUrl) return;
      this.updateInstalling = true;
      this.updateError = null;
      this.render();
      try {
        await bridge.downloadAndInstallUpdate(
          this.updateResult.downloadUrl,
          this.updateResult.assetName || 'LyricPulse-setup.exe',
        );
      } catch (err) {
        this.updateInstalling = false;
        this.updateError = err instanceof Error ? err.message : String(err);
        this.render();
      }
    });

    // JSON Theme Preset Editor
    this.root.querySelectorAll<HTMLButtonElement>('[data-edit-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingPresetId = btn.dataset.editPreset!;
        this.jsonFeedback = null;
        this.syncJsonDraft();
        this.render();
      });
    });

    this.root.querySelector<HTMLTextAreaElement>('#json-preset-editor')?.addEventListener('input', (ev) => {
      this.jsonDraft = (ev.target as HTMLTextAreaElement).value;
    });

    this.root.querySelector('#btn-apply-json')?.addEventListener('click', async () => {
      if (!this.state) return;
      try {
        const edited = JSON.parse(this.jsonDraft) as ThemePreset;
        if (!edited.id || !edited.name || !edited.fontFamily) {
          throw new Error('JSON cần có tối thiểu các trường id, name, fontFamily.');
        }
        const updatedList = this.state.presets.map((p) => (p.id === this.editingPresetId ? edited : p));
        await bridge.saveThemePresets(updatedList);
        this.editingPresetId = edited.id;
        this.jsonFeedback = { ok: true, text: `Đã lưu preset "${edited.name}" thành công.` };
        this.render();
      } catch (err) {
        this.jsonFeedback = {
          ok: false,
          text: `Lỗi cú pháp JSON: ${err instanceof Error ? err.message : String(err)}`,
        };
        this.render();
      }
    });

    this.root.querySelector('#btn-reset-presets')?.addEventListener('click', async () => {
      await bridge.resetThemePresets();
      this.jsonFeedback = { ok: true, text: 'Đã khôi phục toàn bộ JSON Theme Presets mặc định.' };
      this.syncJsonDraft();
      this.render();
    });
  }

  private async runUpdateCheck(repoInput?: string) {
    if (!this.state || this.updateChecking) return;
    const repo = (repoInput !== undefined ? repoInput : this.state.config.updateRepo || '').trim();
    if (repo && repo !== this.state.config.updateRepo) {
      await bridge.updateConfig({ ...this.state.config, updateRepo: repo });
    }
    this.updateChecking = true;
    this.updateError = null;
    this.render();
    try {
      this.updateResult = await bridge.checkForUpdates(repo);
    } catch (err) {
      this.updateResult = null;
      this.updateError = err instanceof Error ? err.message : String(err);
    } finally {
      this.updateChecking = false;
      this.render();
    }
  }

  private esc(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
