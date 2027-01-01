// Gizli çerçeve: worker'da okunamayan (DOM isteyen) biçimlerin küçük resmi burada üretilir.
import { useWebAssets } from '../three/assets.ts';
import { renderThumb } from '../thumb/render.ts';

useWebAssets(new URL('.', document.baseURI).href);
window.api = window.parent.api;
window.parent.dispatchEvent(new CustomEvent('thumb-frame', { detail: renderThumb }));
