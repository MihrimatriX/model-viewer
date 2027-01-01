// Küçük resimler: önbellek, istek sırası ve bekleyen kartlar.
import { useEffect, useState } from 'react';
import { idOf } from '../library.ts';
import { useStore } from '../store.ts';

const cache = new Map<string, ThumbRecord>();
const waiting = new Map<string, Set<() => void>>();
/** Yönü elle düzeltilen modelin küçük resmi ayrıdır. */
const keyOf = (path: string, up?: string) => `${idOf(path)}|${up ?? ''}`;

window.api.onThumb((path, record, up) => {
  const key = keyOf(path, up);
  cache.set(key, record);
  waiting.get(key)?.forEach((fn) => fn());
});

/** Daha önce hazırlanmış küçük resim; yoksa üretilmesi istenmez. */
export const cachedThumb = (path: string) => cache.get(keyOf(path, useStore.getState().orient[idOf(path)]));

export function useThumb(file: FileInfo): ThumbRecord | undefined {
  const up = useStore((s) => s.orient[idOf(file.path)]);
  const key = keyOf(file.path, up);
  const [, force] = useState(0);
  const record = cache.get(key);
  useEffect(() => {
    if (cache.has(key)) return;
    let asked = false;
    const update = () => force((n) => n + 1);
    const own = waiting.get(key) ?? new Set();
    waiting.set(key, own.add(update));
    // Hızlı kaydırırken geçilen kartlar için istek gönderilmez.
    const timer = setTimeout(() => {
      asked = true;
      const { path, name, ext, size, mtime } = file;
      void window.api.requestThumb({ path, name, ext, size, mtime, up }).then((r) => {
        if (r.pending) return;
        cache.set(key, r);
        update();
      });
    }, 70);
    return () => {
      clearTimeout(timer);
      own.delete(update);
      if (own.size) return;
      waiting.delete(key);
      if (asked && !cache.has(key)) window.api.cancelThumb(file.path); // Ekrandan çıkan sıradan düşer: önce bakılan hazırlansın.
    };
  }, [key]);
  return record;
}
