import './overlay.css';
import { bridge } from '../services/bridge';
import { OverlayRenderer } from './renderer';

async function bootstrapOverlay() {
  const root = document.getElementById('overlay-root');
  if (!root) return;

  const renderer = new OverlayRenderer(root);
  const initialState = await bridge.getFullState();
  renderer.applyState(initialState);
  renderer.startLoop();

  await bridge.subscribeState((next) => {
    renderer.applyState(next);
  });

  await bridge.subscribePlaybackTick((track) => {
    renderer.applyPlaybackTick(track);
  });

  await bridge.subscribeAudioMetrics((metrics) => {
    renderer.applyAudioMetrics(metrics);
  });
}

void bootstrapOverlay();
