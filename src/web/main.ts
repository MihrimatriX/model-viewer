// Web sürümünün girişi: önce köprü kurulur, sonra masaüstüyle aynı arayüz başlar.
import { serving } from './api.ts';
import '../main.tsx';
import { toast } from '../store.ts';

document.documentElement.dataset.web = '';
void serving.then((ok) => ok || toast('Tarayıcı dosyaları okutmuyor. Sayfayı https adresinden ve gizli olmayan bir pencerede aç.', 'error'));
