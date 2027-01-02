import type {
  AppConfig,
  AudioMetrics,
  FullStatePayload,
  PerfMetrics,
  ProcessStats,
  ThemePreset,
  TrackSnapshot,
  UpdateCheckResult,
} from '../types';
import { DEFAULT_CONFIG, DEFAULT_PRESETS } from '../presets/defaultPresets';
import { DEMO_TRACKS } from './demoEngine';

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const STORAGE_KEY = 'lyricpulse_browser_state_v1';
const CHANNEL_NAME = 'lyricpulse_sync_channel';

const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

function createInitialBrowserState(): FullStatePayload {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as FullStatePayload;
      if (parsed && parsed.config && Array.isArray(parsed.presets)) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage read errors
  }

  const demo = DEMO_TRACKS[0];
  return {
    track: {
      ...demo.track,
      positionMs: 0,
      updatedAtMs: Date.now(),
    },
    candidates: demo.candidates,
    selectedLyricId: demo.candidates[0].id,
    trackOffsetMs: 0,
    genre: demo.genre,
    activePresetId: demo.genre.presetId,
    config: { ...DEFAULT_CONFIG, demoMode: true },
    presets: DEFAULT_PRESETS,
    monitors: [
      {
        index: 0,
        name: 'Display 1 (Primary — 1920×1080)',
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        isPrimary: true,
      },
    ],
    lyricsLoading: false,
    statusMessage: 'Browser Preview Mode — đang chạy Demo Showcase với dữ liệu đồng bộ.',
    albumArtDataUrl: null,
    albumAccentColor: null,
    albumPalette: ['#F59E0B', '#38BDF8', '#A855F7', '#F43F5E'],
  };
}

let browserState: FullStatePayload = createInitialBrowserState();
const browserStateListeners = new Set<(state: FullStatePayload) => void>();
const browserPerfListeners = new Set<(perf: PerfMetrics) => void>();

function resolveActivePreset(state: FullStatePayload): string {
  if (state.config.activePresetOverride) {
    return state.config.activePresetOverride;
  }
  return state.genre.presetId || 'vpop-acoustic';
}

function commitBrowserState(next: FullStatePayload) {
  next.activePresetId = resolveActivePreset(next);
  browserState = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  browserStateListeners.forEach((fn) => fn(next));
  bc?.postMessage({ type: 'state-updated', payload: next });
}

if (bc) {
  bc.onmessage = (ev) => {
    if (ev.data?.type === 'state-updated' && ev.data.payload) {
      browserState = ev.data.payload as FullStatePayload;
      browserStateListeners.forEach((fn) => fn(browserState));
    } else if (ev.data?.type === 'perf-metrics' && ev.data.payload) {
      browserPerfListeners.forEach((fn) => fn(ev.data.payload as PerfMetrics));
    }
  };
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export const bridge = {
  async getFullState(): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('get_full_state');
    }
    return browserState;
  },

  async updateConfig(config: AppConfig): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('update_config', { config });
    }
    const next = { ...browserState, config };
    commitBrowserState(next);
    return next;
  },

  async setTrackOffset(offsetMs: number): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('set_track_offset', { offsetMs });
    }
    const next = { ...browserState, trackOffsetMs: offsetMs };
    commitBrowserState(next);
    return next;
  },

  async selectLyricCandidate(lyricId: string): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('select_lyric_candidate', { lyricId });
    }
    const next = { ...browserState, selectedLyricId: lyricId };
    commitBrowserState(next);
    return next;
  },

  async searchLyricsManual(title: string, artist: string): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('search_lyrics_manual', { title, artist });
    }
    // Live LRCLIB search works directly in browser too!
    const url = `https://lrclib.net/api/search?q=${encodeURIComponent(`${artist} ${title}`.trim())}`;
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const list = (await resp.json()) as Array<{
          id: number;
          trackName?: string;
          artistName?: string;
          albumName?: string;
          duration?: number;
          syncedLyrics?: string;
          plainLyrics?: string;
          instrumental?: boolean;
        }>;
        const candidates = list.slice(0, 8).map((r) => ({
          id: `lrclib:${r.id}`,
          trackName: r.trackName || title,
          artistName: r.artistName || artist,
          albumName: r.albumName || '',
          durationSec: r.duration ?? null,
          syncedLyrics: r.syncedLyrics || null,
          plainLyrics: r.plainLyrics || null,
          instrumental: Boolean(r.instrumental),
          score: r.syncedLyrics ? 92 : 45,
          source: 'lrclib',
        }));
        const next: FullStatePayload = {
          ...browserState,
          candidates,
          selectedLyricId: candidates[0]?.id ?? null,
          statusMessage:
            candidates.length > 0
              ? `Tìm thấy ${candidates.length} bản lyric trên LRCLIB.`
              : 'Không tìm thấy bản lyric nào trên LRCLIB.',
        };
        commitBrowserState(next);
        return next;
      }
    } catch {
      // Fall through
    }
    return browserState;
  },

  async importLocalLrc(lrcContent: string, label?: string): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('import_local_lrc', { lrcContent, label });
    }
    const id = `local:${Date.now()}`;
    const cand = {
      id,
      trackName: label || browserState.track?.cleanTitle || 'Imported LRC',
      artistName: browserState.track?.cleanArtist || '',
      albumName: 'Local LRC',
      durationSec: null,
      syncedLyrics: lrcContent,
      plainLyrics: null,
      instrumental: false,
      score: 120,
      source: 'local',
    };
    const next: FullStatePayload = {
      ...browserState,
      candidates: [cand, ...browserState.candidates],
      selectedLyricId: id,
      statusMessage: 'Đã nạp file LRC tùy chỉnh.',
    };
    commitBrowserState(next);
    return next;
  },

  async setPresetOverride(presetId: string | null): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('set_preset_override', { presetId });
    }
    const next: FullStatePayload = {
      ...browserState,
      config: { ...browserState.config, activePresetOverride: presetId },
    };
    commitBrowserState(next);
    return next;
  },

  async lockTrackPreset(presetId: string | null): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('lock_track_preset', { presetId });
    }
    const found = browserState.presets.find((p) => p.id === presetId);
    const next: FullStatePayload = {
      ...browserState,
      genre: presetId
        ? {
            presetId,
            genreLabel: found?.name || presetId,
            confidence: 1,
            source: 'override',
            rawTags: ['Locked for track'],
            locked: true,
          }
        : { ...browserState.genre, locked: false },
    };
    commitBrowserState(next);
    return next;
  },

  async saveThemePresets(presets: ThemePreset[]): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('save_theme_presets', { presets });
    }
    const next = { ...browserState, presets };
    commitBrowserState(next);
    return next;
  },

  async resetThemePresets(): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('reset_theme_presets');
    }
    const next = { ...browserState, presets: DEFAULT_PRESETS };
    commitBrowserState(next);
    return next;
  },

  async toggleClickThrough(): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('toggle_click_through');
    }
    const next: FullStatePayload = {
      ...browserState,
      config: { ...browserState.config, clickThrough: !browserState.config.clickThrough },
    };
    commitBrowserState(next);
    return next;
  },

  async toggleOverlayVisibility(): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('toggle_overlay_visibility');
    }
    const next: FullStatePayload = {
      ...browserState,
      config: { ...browserState.config, overlayVisible: !browserState.config.overlayVisible },
    };
    commitBrowserState(next);
    return next;
  },

  async saveCustomOverlayBounds(): Promise<void> {
    if (isTauriEnv()) {
      await tauriInvoke('save_custom_overlay_bounds');
    }
  },

  async startOverlayDrag(): Promise<void> {
    if (isTauriEnv()) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().startDragging();
    }
  },

  async openControlWindow(): Promise<void> {
    if (isTauriEnv()) {
      await tauriInvoke('open_control_window');
    } else {
      window.open('/control.html', '_blank');
    }
  },

  async refreshMonitors(): Promise<FullStatePayload> {
    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('refresh_monitors');
    }
    return browserState;
  },

  async checkForUpdates(repoOverride?: string): Promise<UpdateCheckResult> {
    if (isTauriEnv()) {
      return tauriInvoke<UpdateCheckResult>('check_for_updates', {
        repoOverride: repoOverride || null,
      });
    }
    return {
      currentVersion: '0.7.0',
      latestVersion: '0.7.0',
      hasUpdate: false,
      releaseNotes: 'Chế độ Browser Preview không kiểm tra cài đặt Windows.',
      releaseUrl: 'https://github.com',
      downloadUrl: null,
      assetName: null,
    };
  },

  async downloadAndInstallUpdate(downloadUrl: string, assetName: string): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke<string>('download_and_install_update', {
        downloadUrl,
        assetName,
      });
    }
    window.open(downloadUrl, '_blank');
    return downloadUrl;
  },

  // Switch active demo track (used both in browser preview & Tauri Demo Mode)
  async selectDemoTrack(demoId: string): Promise<FullStatePayload> {
    const found = DEMO_TRACKS.find((d) => d.id === demoId) || DEMO_TRACKS[0];
    const track: TrackSnapshot = {
      ...found.track,
      positionMs: 0,
      updatedAtMs: Date.now(),
    };
    const statusMessage = `Demo: ${found.label}`;

    if (isTauriEnv()) {
      return tauriInvoke<FullStatePayload>('apply_demo_snapshot', {
        track,
        candidates: found.candidates,
        genre: found.genre,
        statusMessage,
      });
    }

    const next: FullStatePayload = {
      ...browserState,
      track,
      candidates: found.candidates,
      selectedLyricId: found.candidates[0].id,
      trackOffsetMs: 0,
      genre: found.genre,
      statusMessage,
    };
    commitBrowserState(next);
    return next;
  },

  async subscribeState(cb: (payload: FullStatePayload) => void): Promise<() => void> {
    if (isTauriEnv()) {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<FullStatePayload>('state-updated', (ev) => cb(ev.payload));
      return unlisten;
    }
    browserStateListeners.add(cb);
    return () => browserStateListeners.delete(cb);
  },

  async subscribePlaybackTick(cb: (track: TrackSnapshot) => void): Promise<() => void> {
    if (isTauriEnv()) {
      const { listen } = await import('@tauri-apps/api/event');
      return listen<TrackSnapshot>('playback-tick', (ev) => cb(ev.payload));
    }
    return () => {};
  },

  async subscribeAudioMetrics(cb: (metrics: AudioMetrics) => void): Promise<() => void> {
    if (isTauriEnv()) {
      const { listen } = await import('@tauri-apps/api/event');
      return listen<AudioMetrics>('audio-metrics', (ev) => cb(ev.payload));
    }
    return () => {};
  },

  async emitPerfMetrics(metrics: PerfMetrics): Promise<void> {
    if (isTauriEnv()) {
      const { emit } = await import('@tauri-apps/api/event');
      await emit('perf-metrics', metrics);
    } else {
      bc?.postMessage({ type: 'perf-metrics', payload: metrics });
    }
  },

  async getProcessStats(): Promise<ProcessStats> {
    if (isTauriEnv()) {
      return tauriInvoke<ProcessStats>('get_process_stats');
    }
    const memInfo = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return {
      cpuPercent: 0,
      memoryMb: memInfo ? Math.round((memInfo.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : 0,
    };
  },

  async subscribePerfMetrics(cb: (metrics: PerfMetrics) => void): Promise<() => void> {
    if (isTauriEnv()) {
      const { listen } = await import('@tauri-apps/api/event');
      return listen<PerfMetrics>('perf-metrics', (ev) => cb(ev.payload));
    }
    browserPerfListeners.add(cb);
    return () => browserPerfListeners.delete(cb);
  },
};
