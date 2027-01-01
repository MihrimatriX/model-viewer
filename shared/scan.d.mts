interface FileInfo {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
}

export function extOf(path: string): string;
export const IMAGE_EXT: Set<string>;
export const SIDE_EXT: Set<string>;
export function createScanner(
  formats: { ext: string; scan: boolean }[],
  io: {
    readDir(dir: string): Promise<{ name: string; dir: boolean }[]>;
    describe(file: string): Promise<FileInfo | null>;
    join(dir: string, name: string): string;
    dirname(path: string): string;
  },
): {
  MODEL_EXT: Set<string>;
  scanFolder(root: string, limit?: number): Promise<FileInfo[]>;
  siblings(file: string): Promise<string[]>;
  scanTextures(model: string): Promise<{ images: string[]; sidecars: string[]; modelsInFolder: number }>;
};
