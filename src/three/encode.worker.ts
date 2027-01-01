import { encodePixels } from './encode.ts';

export interface EncodeRequest {
  id: number;
  px: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  webp: boolean;
  kind: 'color' | 'normal' | 'data';
}

self.onmessage = async (e: MessageEvent<EncodeRequest>) => {
  const { id, px, width, height, webp, kind } = e.data;
  const { bytes, mime } = await encodePixels(px, width, height, webp, kind);
  postMessage({ id, bytes, mime }, { transfer: [bytes.buffer] });
};
// Hata, ana iş parçacığında dışa aktarmayı durdursun.
self.addEventListener('unhandledrejection', (e) => {
  throw e.reason;
});
