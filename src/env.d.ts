/// <reference types="vite/client" />

interface FileInfo {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
}

interface ThumbRecord {
  url?: string;
  triangles?: number;
  pending?: boolean;
  error?: string;
}

interface Window {
  api: {
    loadState(): Promise<Record<string, unknown>>;
    saveState(patch: Record<string, unknown>): void;
    pathForFile(file: File): string;
    classify(paths: string[]): Promise<{ models: FileInfo[]; folders: string[]; images: string[]; unknown: string[] }>;
    describe(paths: string[]): Promise<(FileInfo | null)[]>;
    scanFolder(folder: string): Promise<FileInfo[]>;
    scanTextures(model: string): Promise<{ images: string[]; sidecars: string[]; modelsInFolder: number }>;
    siblings(model: string): Promise<string[]>;
    exists(path: string): Promise<boolean>;
    reveal(path: string): void;
    pickModels(): Promise<string[]>;
    pickFolders(): Promise<string[]>;
    pickImage(near?: string): Promise<string | null>;
    saveImage(bytes: Uint8Array, name: string): Promise<string | null>;
    copyImage(bytes: Uint8Array): void;
    copyText(text: string): void;
    requestThumb(file: FileInfo): Promise<ThumbRecord>;
    cancelThumb(path: string): void;
    onThumb(cb: (path: string, record: ThumbRecord) => void): () => void;
    setTheme(dark: boolean): void;
    onOpenFiles(cb: (paths: string[]) => void): () => void;
    ready(): void;
    onThumbJob(cb: (id: string, file: FileInfo) => void): () => void;
    thumbReady(): void;
    thumbDone(id: string, result: { image?: ArrayBuffer; triangles?: number; error?: string }): void;
  };
}
