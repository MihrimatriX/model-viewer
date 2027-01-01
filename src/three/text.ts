/** Metin dosyasının kodlamasını içeriğinden anlar. Eski araçlar Türkçe adları Windows-1254 ile yazar. */
export function detectEncoding(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'windows-1254' {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  const end = Math.min(bytes.length, 262_144);
  // Dilim sonunda yarım kalan karakter hata sayılmasın diye akış kipinde çözülür.
  const sample = new TextDecoder('utf-8').decode(bytes.subarray(0, end), { stream: end < bytes.length });
  return sample.includes('\uFFFD') ? 'windows-1254' : 'utf-8';
}

export function decodeText(buffer: ArrayBuffer): string {
  return new TextDecoder(detectEncoding(new Uint8Array(buffer))).decode(buffer);
}
