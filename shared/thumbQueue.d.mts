export interface ThumbJob<F> {
  id: string;
  file: F;
  retried?: boolean;
}

export class ThumbQueue<F extends { path: string; size: number }> {
  constructor(limits: { parallel: number; bytes: number });
  readonly active: ThumbJob<F>[];
  readonly idle: boolean;
  add(id: string, file: F): void;
  retry(job: ThumbJob<F>): void;
  cancel(path: string): void;
  next(): ThumbJob<F> | null;
  done(id: string): ThumbJob<F> | undefined;
  clear(): void;
}
