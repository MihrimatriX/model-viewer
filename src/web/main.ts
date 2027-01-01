// Web sürümünün girişi: önce köprü kurulur, sonra masaüstüyle aynı arayüz başlar.
import { serving } from './api.ts';
import '../main.tsx';
import { lang, tr } from '../i18n.ts';
import { openSample, setSettings, toast, useStore } from '../store.ts';

document.documentElement.dataset.web = '';
void serving.then((ok) => ok || toast(tr('Tarayıcı dosyaları okutmuyor. Sayfayı https adresinden ve gizli olmayan bir pencerede aç.'), 'error'));

// Tanıtım sayfasındaki "Örnek modelle dene" bağlantısı: uygulama/?ornek
// Oradan gelen ?dil=en, ziyaretçinin okuduğu sayfanın dilidir; i18n.ts okur, burada kalıcı olur.
const asked = new URLSearchParams(location.search);
if (asked.has('ornek') || asked.has('dil')) {
  history.replaceState(null, '', location.pathname); // Yenileyince yeniden inmesin.
  const stop = useStore.subscribe((s) => {
    if (!s.ready) return; // Önce önceki oturum geri gelsin.
    stop();
    if (asked.has('dil')) setSettings({ language: lang });
    if (asked.has('ornek')) void openSample();
  });
}
