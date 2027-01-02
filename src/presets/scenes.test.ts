import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveVfxScene } from './scenes.ts';

test('auto scene mode applies full genre scene flags (Ballad disables shockwave, Rap enables shockwave)', () => {
  const ballad = resolveVfxScene({ sceneMode: 'auto' }, 'ballad-love');
  assert.equal(ballad.textEffect, 'lightSweep');
  assert.equal(ballad.fxShockwave, false);
  assert.equal(ballad.fxGradientFlow, true);

  const rap = resolveVfxScene({ sceneMode: 'auto' }, 'rap-hiphop');
  assert.equal(rap.textEffect, 'chromaticGlitch');
  assert.equal(rap.fxShockwave, true);
  assert.equal(rap.fxBeatDrop, true);
});

test('mixer toggles override scene flags cleanly', () => {
  const rapNoShock = resolveVfxScene(
    { sceneMode: 'rap-scene', fxShockwave: false, fxBeatDrop: false },
    'rap-hiphop',
  );
  assert.equal(rapNoShock.fxShockwave, false);
  assert.equal(rapNoShock.fxBeatDrop, false);
  assert.equal(rapNoShock.fxBassAura, true);
});

test('custom scene loads saved settings and remains backward compatible with v0.6 config', () => {
  const v06Scene = {
    id: 'custom-1',
    name: 'Legacy v0.6',
    textEffect: 'neonTrace',
    lineTransition: 'depthSlide',
    visualizerStyle: 'aurora',
    fxShockwave: true,
    fxBassAura: true,
    fxTrebleSparkles: false,
    fxBeatDrop: true,
    fxEnergyCurve: true,
    fxIntensity: 0.9,
    glassBackdrop: true,
  };
  const resolved = resolveVfxScene(
    { sceneMode: 'custom-1', customScenes: [v06Scene], motionReduction: true },
    'vpop-acoustic',
  );
  assert.equal(resolved.textEffect, 'neonTrace');
  assert.equal(resolved.visualizerStyle, 'aurora');
  assert.equal(resolved.fxTrebleSparkles, false);
  assert.equal(resolved.motionReduction, true);
  assert.equal(resolved.fxSoftSpotlight, true);
});
