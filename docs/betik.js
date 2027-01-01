// İki dildeki sayfa da bunu kullanır; metinler HTML'de, sayı biçimi sayfanın dilinden.
// Girişteki perde: solda malzeme, sağda seçilen görünüm.
const sahne = document.getElementById('sahne');
const perde = document.getElementById('perde');
const resim = document.getElementById('mod-resim');
perde.addEventListener('input', () => sahne.style.setProperty('--p', `${perde.value}%`));

const dugmeler = [...document.querySelectorAll('.modlar button')];
async function sec(dugme) {
  for (const d of dugmeler) {
    d.setAttribute('aria-checked', String(d === dugme));
    d.tabIndex = d === dugme ? 0 : -1;
  }
  const yeni = new Image();
  yeni.src = resim.src.replace(/koltuk-\w+/, `koltuk-${dugme.dataset.mod}`);
  await yeni.decode().catch(() => {}); // İnmeden değiştirince sahne bir an boş kalır.
  if (dugme.getAttribute('aria-checked') !== 'true') return;
  resim.src = yeni.src;
  resim.alt = dugme.dataset.alt;
}
dugmeler.forEach((d, i) => {
  d.tabIndex = i ? -1 : 0;
  d.addEventListener('click', () => sec(d));
  d.addEventListener('keydown', (e) => {
    const adim = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!adim) return;
    e.preventDefault();
    const diger = dugmeler[(i + adim + dugmeler.length) % dugmeler.length];
    diger.focus();
    sec(diger);
  });
});

// Fener: uygulamadaki gibi model ekranı doldurur, ölçek değişince yanındaki kişi büyür ya da küçülür.
const DOSYADA = 25.66;
const EN_KUCUK = 1.5;
const KISI = 1.75;
const boy = document.getElementById('boy');
const surgu = document.getElementById('boy-surgu');
const sayi = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 2 });
let simdi = DOSYADA;

function goster(metre, kaynak) {
  simdi = Math.min(DOSYADA, Math.max(EN_KUCUK, metre));
  document.getElementById('kisi').style.setProperty('--oran', KISI / simdi);
  document.getElementById('olcu-y').textContent = `${sayi.format(simdi)} m`;
  if (kaynak !== boy) boy.value = sayi.format(simdi);
  // Kaydırıcı logaritmik: 2 ile 3 metre arası da 20 ile 25 arası kadar rahat seçilsin.
  if (kaynak !== surgu) surgu.value = (Math.log(simdi / EN_KUCUK) / Math.log(DOSYADA / EN_KUCUK)) * 100;
}
surgu.addEventListener('input', () => goster(EN_KUCUK * (DOSYADA / EN_KUCUK) ** (surgu.value / 100), surgu));
boy.addEventListener('input', () => {
  const metre = parseFloat(boy.value.replace(',', '.'));
  if (metre > 0) goster(metre, boy);
});
boy.addEventListener('blur', () => goster(simdi));
boy.addEventListener('keydown', (e) => e.key === 'Enter' && boy.blur());
document.getElementById('gercek').addEventListener('click', () => {
  const ilk = simdi;
  const hedef = 2.6;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return goster(hedef);
  const bas = performance.now();
  const adim = (an) => {
    const t = Math.min(1, (an - bas) / 700);
    goster(ilk * (hedef / ilk) ** (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(adim);
  };
  requestAnimationFrame(adim);
});
