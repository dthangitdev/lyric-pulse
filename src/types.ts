export interface TrackSnapshot {
  trackKey: string;
  rawTitle: string;
  rawArtist: string;
  album: string;
  cleanTitle: string;
  cleanArtist: string;
  featuredArtists: string[];
  sourceApp: string;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  updatedAtMs: number;
}

export interface LyricCandidate {
  id: string;
  trackName: string;
  artistName: string;
  albumName: string;
  durationSec: number | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  instrumental: boolean;
  score: number;
  source: string;
}

export interface GenreInfo {
  presetId: string;
  genreLabel: string;
  confidence: number;
  source: string;
  rawTags: string[];
  locked: boolean;
}

export interface AudioMetrics {
  bass: number;
  mid: number;
  high: number;
  rms: number;
  beatPulse: number;
  bpm: number;
  active: boolean;
  suggestedPreset: string | null;
  beatDetected?: boolean;
  beatPhase?: number;
  nextBeatInMs?: number;
  energyCurve?: number;
  bands?: number[];
}

export type PlacementMode = 'desktopLayer' | 'alwaysOnTop';
export type OverlayAnchor = 'bottomCenter' | 'center' | 'topCenter' | 'bottomLeft' | 'custom';
export type VisualizerStyle =
  | 'auto'
  | 'bars'
  | 'silk'
  | 'halo'
  | 'radialSpectrum'
  | 'aurora'
  | 'orbitRings'
  | 'spectrumRibbon'
  | 'starfield'
  | 'neonGrid'
  | 'minimalLine'
  | 'off';
export type WordHighlightOverride = 'auto' | 'karaoke' | 'pop' | 'glow' | 'underline';
export type TextEffectStyle =
  | 'auto'
  | 'liquidInk'
  | 'neonTrace'
  | 'chromaticGlitch'
  | 'glassRefraction'
  | 'waveTypography'
  | 'goldenDust'
  | 'elasticBounce'
  | 'lightSweep';
export type LineTransitionStyle =
  | 'auto'
  | 'morph'
  | 'depthSlide'
  | 'particleDissolve'
  | 'curtainReveal'
  | 'focusShift';
export type QualityPreset = 'low' | 'balanced' | 'high' | 'ultra';

export interface CustomScene {
  id: string;
  name: string;
  textEffect: string;
  lineTransition: string;
  visualizerStyle: string;
  fxShockwave: boolean;
  fxBassAura: boolean;
  fxTrebleSparkles: boolean;
  fxBeatDrop: boolean;
  fxEnergyCurve: boolean;
  fxIntensity: number;
  glassBackdrop: boolean;
  fxGradientFlow?: boolean;
  fxMotionTrails?: boolean;
  fxSoftSpotlight?: boolean;
  fxFreqParticles?: boolean;
}

export interface PerfMetrics {
  fps: number;
  targetFps: number;
  frameTimeMs: number;
  particles: number;
  sleeping: boolean;
  quality: string;
  memoryMb: number | null;
}

export interface ProcessStats {
  cpuPercent: number;
  memoryMb: number;
}

export interface MonitorInfo {
  index: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface AppConfig {
  placementMode: PlacementMode;
  clickThrough: boolean;
  overlayVisible: boolean;
  activePresetOverride: string | null;
  globalOffsetMs: number;
  scale: number;
  opacity: number;
  maxWidthPx: number;
  anchor: OverlayAnchor;
  beatReactivity: number;
  showUpcomingLine: boolean;
  showTrackBadge: boolean;
  monitorIndex: number;
  lastfmApiKey: string;
  updateRepo: string;
  adaptiveAlbumColor: boolean;
  showSpinningVinyl: boolean;
  cinematicMultiLine: boolean;
  visualizerStyle: VisualizerStyle | string;
  glassBackdrop: boolean;
  wordHighlightOverride: WordHighlightOverride | string;
  particleDensity: number;
  fontFamilyOverride: string;
  autoHideOnPause: boolean;
  sleepAfterPauseMin: number;
  adaptiveFps: boolean;
  qualityPreset: QualityPreset | string;
  sceneMode: string;
  textEffect: TextEffectStyle | string;
  lineTransition: LineTransitionStyle | string;
  fxShockwave: boolean;
  fxBassAura: boolean;
  fxTrebleSparkles: boolean;
  fxBeatDrop: boolean;
  fxEnergyCurve: boolean;
  fxIntensity: number;
  fxGradientFlow: boolean;
  fxGradientFlowIntensity: number;
  fxMotionTrails: boolean;
  fxMotionTrailsIntensity: number;
  fxSoftSpotlight: boolean;
  fxSoftSpotlightIntensity: number;
  fxFreqParticles: boolean;
  fxFreqParticlesIntensity: number;
  autoQuality: boolean;
  readabilityMode: boolean;
  motionReduction: boolean;
  customScenes: CustomScene[];
  demoMode: boolean;
  overlayX: number | null;
  overlayY: number | null;
  overlayWidth: number;
  overlayHeight: number;
}

export type AnimationStyle = 'slam' | 'bloom' | 'pulse' | 'drift' | 'impact' | 'silk';
export type WordHighlightMode = 'karaoke' | 'pop' | 'glow' | 'underline';

export interface ThemePreset {
  id: string;
  name: string;
  shortLabel: string;
  description: string;
  genreTags: string[];
  fontFamily: string;
  secondaryFontFamily: string;
  fontWeight: number;
  fontSizePx: number;
  letterSpacing: string;
  lineHeight: number;
  textTransform: string;
  textAlign: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  glowColor: string;
  glowStrength: number;
  shadow: string;
  backdropBlur: number;
  backdropColor: string;
  animationStyle: AnimationStyle | string;
  enterDurationMs: number;
  bassShakePx: number;
  bassScale: number;
  beatGlowBoost: number;
  wordHighlightMode: WordHighlightMode | string;
}

export interface FullStatePayload {
  track: TrackSnapshot | null;
  candidates: LyricCandidate[];
  selectedLyricId: string | null;
  trackOffsetMs: number;
  genre: GenreInfo;
  activePresetId: string;
  config: AppConfig;
  presets: ThemePreset[];
  monitors: MonitorInfo[];
  lyricsLoading: boolean;
  statusMessage: string;
  albumArtDataUrl: string | null;
  albumAccentColor: string | null;
  albumPalette?: string[];
}

export interface LyricWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LyricLine {
  timeMs: number;
  endMs: number;
  text: string;
  words: LyricWord[];
}

export interface ParsedLyrics {
  isSynced: boolean;
  fileOffsetMs: number;
  lines: LyricLine[];
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseNotes: string;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
}
