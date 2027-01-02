import type { AppConfig } from '../types';

export interface ResolvedVfxScene {
  textEffect: string;
  lineTransition: string;
  visualizerStyle: string;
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
  motionReduction: boolean;
}

export interface BuiltinSceneDef {
  id: string;
  label: string;
  presetId: string;
  textEffect: string;
  lineTransition: string;
  visualizerStyle: string;
  fxShockwave: boolean;
  fxBassAura: boolean;
  fxTrebleSparkles: boolean;
  fxBeatDrop: boolean;
  fxGradientFlow: boolean;
  fxMotionTrails: boolean;
  fxSoftSpotlight: boolean;
  fxFreqParticles: boolean;
}

export const BUILTIN_GENRE_SCENES: BuiltinSceneDef[] = [
  {
    id: 'rap-scene',
    label: 'Rap (Glitch + Shockwave)',
    presetId: 'rap-hiphop',
    textEffect: 'chromaticGlitch',
    lineTransition: 'morph',
    visualizerStyle: 'bars',
    fxShockwave: true,
    fxBassAura: true,
    fxTrebleSparkles: false,
    fxBeatDrop: true,
    fxGradientFlow: false,
    fxMotionTrails: true,
    fxSoftSpotlight: true,
    fxFreqParticles: true,
  },
  {
    id: 'ballad-scene',
    label: 'Ballad (Light Sweep + Focus)',
    presetId: 'ballad-love',
    textEffect: 'lightSweep',
    lineTransition: 'focusShift',
    visualizerStyle: 'minimalLine',
    fxShockwave: false,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: false,
    fxGradientFlow: true,
    fxMotionTrails: false,
    fxSoftSpotlight: true,
    fxFreqParticles: false,
  },
  {
    id: 'edm-scene',
    label: 'EDM (Radial + Orbit + Bass)',
    presetId: 'edm-electronic',
    textEffect: 'neonTrace',
    lineTransition: 'depthSlide',
    visualizerStyle: 'radialSpectrum',
    fxShockwave: true,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: true,
    fxGradientFlow: true,
    fxMotionTrails: true,
    fxSoftSpotlight: true,
    fxFreqParticles: true,
  },
  {
    id: 'lofi-scene',
    label: 'Lo-fi (Aurora + Gradient Flow)',
    presetId: 'chill-lofi',
    textEffect: 'liquidInk',
    lineTransition: 'morph',
    visualizerStyle: 'aurora',
    fxShockwave: false,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: false,
    fxGradientFlow: true,
    fxMotionTrails: false,
    fxSoftSpotlight: true,
    fxFreqParticles: false,
  },
  {
    id: 'rock-scene',
    label: 'Rock (Elastic + Golden Dust)',
    presetId: 'rock-metal',
    textEffect: 'elasticBounce',
    lineTransition: 'particleDissolve',
    visualizerStyle: 'spectrumRibbon',
    fxShockwave: true,
    fxBassAura: true,
    fxTrebleSparkles: false,
    fxBeatDrop: true,
    fxGradientFlow: false,
    fxMotionTrails: true,
    fxSoftSpotlight: false,
    fxFreqParticles: true,
  },
  {
    id: 'vpop-scene',
    label: 'V-Pop (Glass + Spotlight)',
    presetId: 'vpop-acoustic',
    textEffect: 'glassRefraction',
    lineTransition: 'curtainReveal',
    visualizerStyle: 'silk',
    fxShockwave: false,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: false,
    fxGradientFlow: true,
    fxMotionTrails: false,
    fxSoftSpotlight: true,
    fxFreqParticles: true,
  },
];

/**
 * Resolves the active VFX Scene:
 * - Applies full scene defaults (built-in genre scene or custom scene)
 * - Allows Effect Mixer flags (config.fx*) to override cleanly (turning an effect off in Mixer always disables it)
 * - Preserves full backward compatibility with v0.6 config.json fields
 */
export function resolveVfxScene(
  config: Partial<AppConfig>,
  activePresetId: string,
  previewSceneMode?: string | null,
): ResolvedVfxScene {
  const mode = previewSceneMode || config.sceneMode || 'auto';
  const baseScene =
    mode === 'auto'
      ? BUILTIN_GENRE_SCENES.find((s) => s.presetId === activePresetId) || BUILTIN_GENRE_SCENES[5]
      : BUILTIN_GENRE_SCENES.find((s) => s.id === mode) || null;

  const customScene =
    !baseScene && mode !== 'custom'
      ? (config.customScenes || []).find((s) => s.id === mode) || null
      : null;

  const pick = (override: string | undefined, fallback: string) =>
    !previewSceneMode && override && override !== 'auto' ? override : fallback;

  const clamp01 = (v: number | undefined, fb: number) =>
    Math.max(0, Math.min(1, typeof v === 'number' && !Number.isNaN(v) ? v : fb));

  const motionReduction = Boolean(config.motionReduction);

  if (customScene) {
    return {
      textEffect: pick(config.textEffect, customScene.textEffect),
      lineTransition: pick(config.lineTransition, customScene.lineTransition),
      visualizerStyle: pick(config.visualizerStyle, customScene.visualizerStyle),
      fxShockwave: customScene.fxShockwave && (config.fxShockwave ?? true),
      fxBassAura: customScene.fxBassAura && (config.fxBassAura ?? true),
      fxTrebleSparkles: customScene.fxTrebleSparkles && (config.fxTrebleSparkles ?? true),
      fxBeatDrop: customScene.fxBeatDrop && (config.fxBeatDrop ?? true),
      fxEnergyCurve: customScene.fxEnergyCurve && (config.fxEnergyCurve ?? true),
      fxIntensity: clamp01(customScene.fxIntensity, 0.85),
      fxGradientFlow: (customScene.fxGradientFlow ?? true) && (config.fxGradientFlow ?? true),
      fxGradientFlowIntensity: clamp01(config.fxGradientFlowIntensity, 0.75),
      fxMotionTrails: (customScene.fxMotionTrails ?? false) && (config.fxMotionTrails ?? true),
      fxMotionTrailsIntensity: clamp01(config.fxMotionTrailsIntensity, 0.75),
      fxSoftSpotlight: (customScene.fxSoftSpotlight ?? true) && (config.fxSoftSpotlight ?? true),
      fxSoftSpotlightIntensity: clamp01(config.fxSoftSpotlightIntensity, 0.75),
      fxFreqParticles: (customScene.fxFreqParticles ?? true) && (config.fxFreqParticles ?? true),
      fxFreqParticlesIntensity: clamp01(config.fxFreqParticlesIntensity, 0.75),
      motionReduction,
    };
  }

  // Built-in scene applies its full flag set; Mixer switches in config can disable or enable when in 'custom' mode
  const isCustomMode = mode === 'custom';
  const mix = (sceneFlag: boolean, cfgFlag: boolean | undefined, fallback: boolean) => {
    if (isCustomMode) return cfgFlag ?? fallback;
    // In Auto / Built-in Scene mode, scene defines the signature combination AND Mixer toggle can turn it off
    return sceneFlag && (cfgFlag ?? true);
  };

  return {
    textEffect: pick(config.textEffect, baseScene?.textEffect || 'lightSweep'),
    lineTransition: pick(config.lineTransition, baseScene?.lineTransition || 'morph'),
    visualizerStyle: pick(config.visualizerStyle, baseScene?.visualizerStyle || 'silk'),
    fxShockwave: mix(baseScene?.fxShockwave ?? true, config.fxShockwave, true),
    fxBassAura: mix(baseScene?.fxBassAura ?? true, config.fxBassAura, true),
    fxTrebleSparkles: mix(baseScene?.fxTrebleSparkles ?? true, config.fxTrebleSparkles, true),
    fxBeatDrop: mix(baseScene?.fxBeatDrop ?? true, config.fxBeatDrop, true),
    fxEnergyCurve: config.fxEnergyCurve ?? true,
    fxIntensity: clamp01(config.fxIntensity, 0.85),
    fxGradientFlow: mix(baseScene?.fxGradientFlow ?? true, config.fxGradientFlow, true),
    fxGradientFlowIntensity: clamp01(config.fxGradientFlowIntensity, 0.75),
    fxMotionTrails: mix(baseScene?.fxMotionTrails ?? false, config.fxMotionTrails, false),
    fxMotionTrailsIntensity: clamp01(config.fxMotionTrailsIntensity, 0.75),
    fxSoftSpotlight: mix(baseScene?.fxSoftSpotlight ?? true, config.fxSoftSpotlight, true),
    fxSoftSpotlightIntensity: clamp01(config.fxSoftSpotlightIntensity, 0.75),
    fxFreqParticles: mix(baseScene?.fxFreqParticles ?? true, config.fxFreqParticles, true),
    fxFreqParticlesIntensity: clamp01(config.fxFreqParticlesIntensity, 0.75),
    motionReduction,
  };
}
