// Gizli pencere: ana süreçten gelen modellerin küçük resmini üretir.
import { renderThumb } from './render.ts';

window.api.onThumbJob(async (id, file) => {
  try {
    window.api.thumbDone(id, await renderThumb(file));
  } catch (e) {
    window.api.thumbDone(id, { error: e instanceof Error ? e.message : 'failed' });
  }
});
window.api.thumbReady();
