// Ekranda görünmeyen tuval. Eski Safari'de OffscreenCanvas yoktur; sayfanın kendi tuvali aynı işi görür.

export const hasOffscreen = typeof OffscreenCanvas !== 'undefined';

export function makeCanvas(width: number, height: number): OffscreenCanvas {
  if (hasOffscreen) return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height }) as unknown as OffscreenCanvas;
}

/** Tarayıcı `type` biçimini yazamıyorsa PNG döner (Safari WebP yazamaz); sonucun türüne bakılmalıdır. */
export function canvasBlob(canvas: OffscreenCanvas, type: string, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((ok, fail) => (canvas as unknown as HTMLCanvasElement).toBlob((b) => (b ? ok(b) : fail(new Error('toBlob'))), type, quality));
}
