/// <reference types="vite/client" />

/** package.json'daki sürüm; derlemede yazılır. */
declare const __VERSION__: string;

interface FileInfo {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
}

/** Küçük resim isteği; `up`, kullanıcının seçtiği yukarı eksenidir. */
interface ThumbRequest extends FileInfo {
  up?: string;
}

interface ModelInfo {
  triangles: number;
  size: [number, number, number];
  unit: number | null;
  materials: number;
  textures: number;
  clips: number;
}

interface ThumbRecord extends Partial<ModelInfo> {
  url?: string;
  /** Modelin çevresinden bakılan karelerin tek görselde dizilişi (SPIN). */
  spin?: string;
  pending?: boolean;
  error?: string;
}

interface Window {
  api: {
    loadState(): Promise<Record<string, unknown>>;
    saveState(patch: Record<string, unknown>): void;
    pathForFile(file: File): string;
    /** Yalnızca web: sürüklenenleri tarayıcının verdiği izinlerle alır. */
    pathsFromDrop?(data: DataTransfer): Promise<string[]>;
    /** Yalnızca web: okuma iznini (gerekiyorsa sorarak) yeniler. */
    unlock?(path: string): Promise<boolean>;
    /** Yalnızca web: elinde model olmayan ziyaretçi için siteyle gelen örnek. */
    sample?(): Promise<string[]>;
    classify(paths: string[]): Promise<{ models: FileInfo[]; folders: string[]; images: string[]; unknown: string[] }>;
    describe(paths: string[]): Promise<(FileInfo | null)[]>;
    /** null: tarayıcı klasör için yeniden izin istiyor. */
    scanFolder(folder: string): Promise<FileInfo[] | null>;
    scanTextures(model: string): Promise<{ images: string[]; sidecars: string[]; modelsInFolder: number }>;
    siblings(model: string): Promise<string[]>;
    exists(path: string): Promise<boolean>;
    reveal(path: string): void;
    pickModels(): Promise<string[]>;
    pickFolders(): Promise<string[]>;
    pickImage(near?: string): Promise<string | null>;
    saveImage(bytes: Uint8Array, name: string): Promise<string | null>;
    /** GLB'yi kullanıcının seçtiği yere yazar; `near` kaynağın yolu, pencere onun klasöründe açılır. */
    saveModel(bytes: Uint8Array, near: string, name: string): Promise<string | null>;
    copyImage(bytes: Uint8Array): void;
    copyText(text: string): void;
    requestThumb(file: ThumbRequest): Promise<ThumbRecord>;
    cancelThumb(path: string): void;
    holdThumbs(on: boolean): void;
    onThumb(cb: (path: string, record: ThumbRecord, up?: string) => void): () => void;
    setTheme(dark: boolean): void;
    /** Yalnızca masaüstü: seçilen ya da işletim sisteminin dili. Web'de i18n.ts kendisi bulur. */
    language?: string;
    /** Kaydeder ve arayüzü yeni dille yeniden yükler. */
    setLanguage(lang: string): void;
    /** Yalnızca masaüstü: yayımlanmış daha yeni sürümün numarası, yoksa null. */
    checkUpdate?(): Promise<string | null>;
    openUpdate?(): void;
    onOpenFiles(cb: (paths: string[]) => void): () => void;
    ready(): void;
    onThumbJob(cb: (id: string, file: ThumbRequest) => void): () => void;
    thumbReady(): void;
    thumbDone(id: string, result: { image?: ArrayBuffer; spin?: ArrayBuffer; info?: ModelInfo; error?: string }): void;
  };
}
