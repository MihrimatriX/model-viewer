/** Derleme web için mi? (vite --mode web) Masaüstü paketine web kodu girmez. */
export const isWeb = import.meta.env.MODE === 'web';
/** Firefox ve Safari eklenen klasörü sonraki açılışta hatırlayamaz. */
export const forgetsFolders = isWeb && !('showDirectoryPicker' in self);
/** Telefon ve tablet: sürükleyip bırakma ve üzerine gelme yoktur. */
export const isTouch = isWeb && matchMedia('(hover: none)').matches;
/** Bu genişliğin altında tek sütunlu düzene geçilir; styles.css'teki sınırla aynı. */
export const isNarrow = isWeb && innerWidth <= 760;
