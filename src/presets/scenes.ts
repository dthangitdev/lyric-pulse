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
  },
  {
    id: 'edm-scene',
    label: 'EDM (Orbit Rings + Bass Aura)',
    presetId: 'edm-electronic',
    textEffect: 'neonTrace',
    lineTransition: 'depthSlide',
    visualizerStyle: 'orbitRings',
    fxShockwave: true,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: true,
  },
  {
    id: 'lofi-scene',
    label: 'Lo-fi (Aurora + Liquid Ink)',
    presetId: 'chill-lofi',
    textEffect: 'liquidInk',
    lineTransition: 'morph',
    visualizerStyle: 'aurora',
    fxShockwave: false,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: false,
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
  },
  {
    id: 'vpop-scene',
    label: 'V-Pop (Glass + Wave)',
    presetId: 'vpop-acoustic',
    textEffect: 'glassRefraction',
    lineTransition: 'curtainReveal',
    visualizerStyle: 'silk',
    fxShockwave: false,
    fxBassAura: true,
    fxTrebleSparkles: true,
    fxBeatDrop: false,
  },
];

export function resolveVfxScene(config: AppConfig, activePresetId: string): ResolvedVfxScene {
  const mode = config.sceneMode || 'auto';
  const baseScene =
    mode === 'auto'
      ? BUILTIN_GENRE_SCENES.find((s) => s.presetId === activePresetId) || BUILTIN_GENRE_SCENES[5]
      : BUILTIN_GENRE_SCENES.find((s) => s.id === mode) || null;

  const customScene =
    !baseScene && mode !== 'custom'
      ? (config.customScenes || []).find((s) => s.id === mode) || null
      : null;

  const pick = (override: string | undefined, fallback: string) =>
    override && override !== 'auto' ? override : fallback;

  if (customScene) {
    return {
      textEffect: pick(config.textEffect, customScene.textEffect),
      lineTransition: pick(config.lineTransition, customScene.lineTransition),
      visualizerStyle: pick(config.visualizerStyle, customScene.visualizerStyle),
      fxShockwave: customScene.fxShockwave,
      fxBassAura: customScene.fxBassAura,
      fxTrebleSparkles: customScene.fxTrebleSparkles,
      fxBeatDrop: customScene.fxBeatDrop,
      fxEnergyCurve: customScene.fxEnergyCurve,
      fxIntensity: customScene.fxIntensity,
      motionReduction: Boolean(config.motionReduction),
    };
  }

  return {
    textEffect: pick(config.textEffect, baseScene?.textEffect || 'lightSweep'),
    lineTransition: pick(config.lineTransition, baseScene?.lineTransition || 'morph'),
    visualizerStyle: pick(config.visualizerStyle, baseScene?.visualizerStyle || 'silk'),
    fxShockwave: Boolean(config.fxShockwave ?? true),
    fxBassAura: Boolean(config.fxBassAura ?? true),
    fxTrebleSparkles: Boolean(config.fxTrebleSparkles ?? true),
    fxBeatDrop: Boolean(config.fxBeatDrop ?? true),
    fxEnergyCurve: Boolean(config.fxEnergyCurve ?? true),
    fxIntensity: Math.max(0, Math.min(1, config.fxIntensity ?? 0.85)),
    motionReduction: Boolean(config.motionReduction),
  };
}
