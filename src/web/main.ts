// Web sürümünün girişi: önce köprü kurulur, sonra masaüstüyle aynı arayüz başlar.
import { serving } from './api.ts';
import '../main.tsx';
import { openSample, toast, useStore } from '../store.ts';

document.documentElement.dataset.web = '';
void serving.then((ok) => ok || toast('Tarayıcı dosyaları okutmuyor. Sayfayı https adresinden ve gizli olmayan bir pencerede aç.', 'error'));

// Tanıtım sayfasındaki "Örnek modelle dene" bağlantısı: uygulama/?ornek
if (new URLSearchParams(location.search).has('ornek')) {
  history.replaceState(null, '', location.pathname); // Yenileyince yeniden inmesin.
  const stop = useStore.subscribe((s) => {
    if (!s.ready) return; // Önce önceki oturum geri gelsin.
    stop();
    void openSample();
  });
}
