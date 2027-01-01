# Model Viewer

**Türkçe** · [English](README.en.md)

**3B model arşivini gezmek, ölçmek ve GLB'ye çevirmek için hızlı bir görüntüleyici.** FBX, OBJ, glTF, STEP ve BLEND dahil 56 biçimi açar. Windows'ta kurulur, aynı arayüz tarayıcıda da çalışır. Arayüzü Türkçe ve İngilizce. Dosyaların cihazından çıkmaz; yerleri ve içerikleri değişmez.

**[Tarayıcıda aç](https://mihrimatrix.github.io/model-viewer/uygulama/)** · **[Örnek modelle dene](https://mihrimatrix.github.io/model-viewer/uygulama/?ornek)** · **[Windows için indir](https://github.com/MihrimatriX/model-viewer/releases)** · **[Tanıtım sayfası](https://mihrimatrix.github.io/model-viewer/)**

![Kütüphane: klasörler, koleksiyonlar ve etiketler solda, modellerin küçük resimleri sağda](docs/img/kitaplik.webp)

| | |
| --- | --- |
| ![Koltukta iki nokta arası 74,7 cm ölçülmüş](docs/img/olcu.webp) **Ölç ve ölçekle.** Gerçek uzunluğu yaz, bütün model ona göre ölçeklensin. | ![Oyuncak araba ortadan kesilmiş](docs/img/kesit-araba.webp) **Kes.** X, Y ya da Z boyunca kaydırıp içine bak. |
| ![İki model yan yana, kenar çizgileri açık](docs/img/karsi-tel.webp) **Karşılaştır.** İki model aynı açıdan birlikte döner. | ![UV açılımı modelin yanında](docs/img/uv.webp) **UV'yi denetle.** Doluluk ve çakışma yüzdesiyle. |

## Kurulum

[Sürümler sayfasından](https://github.com/MihrimatriX/model-viewer/releases) `Model-Viewer-Kurulum-….exe` dosyasını indirip çalıştır. Yönetici izni istemez; masaüstüne ve Başlat menüsüne kısayol ekler. Kurulum imzasız olduğu için Windows “bilgisayarınızı korudu” uyarısı verebilir: **Ek bilgi → Yine de çalıştır**.

Kurulum, model dosyalarının **Birlikte aç** listesine Model Viewer'ı ekler ama hiçbir uzantının varsayılan programını değiştirmez. Örneğin FBX'lerin çift tıklamayla burada açılması için: dosyaya sağ tıkla → Birlikte aç → Başka bir uygulama seç → Model Viewer → Her zaman.

Yeni bir sürüm yayımlanınca sol alttaki sürüm numarasının yanında indirme düğmesi çıkar; kurulum ayarlarını ve etiketlerini korur. Uygulama bunun için açılışta GitHub'a son sürümün numarasını sorar, başka hiçbir şey için internete bağlanmaz. **Ayarlar → Yeni sürüm çıkınca haber ver** kutusundan kapatılabilir.

Kurmak istemezsen [tarayıcıda aç](https://mihrimatrix.github.io/model-viewer/uygulama/); farkları [Web sürümü](#web-sürümü) bölümünde.

## Kullanım

- **Dosya bırak:** her model kendi sekmesinde açılır. Çok dosya bırakılırsa ilk 8'i hemen hazırlanır, kalanı sekmesine geçince yüklenir.
- **Klasör bırak:** kütüphaneye eklenir; alt klasörleriyle taranır ve küçük resimlerle listelenir.
- **Texture bırak:** açık modele, dosya adına göre doğru kanala (renk, normal, roughness, metallic, AO…) uygulanır. Bu yalnızca görüntüyü etkiler, model dosyası değişmez.
- Açık sekmeler ve ayarlar sonraki açılışta geri gelir.
- **Dil ve tema:** sol alttaki **Ayarlar**'dan değişir. Dil ilk açılışta Windows'unkine, webde tarayıcınınkine uyar.

Model dosyasında texture yolu bozuksa uygulama görseli modelin çevresindeki klasörlerde adından arar. Bulamadıklarını **Bilgi → Notlar** altında listeler.

### Kütüphane

- Aynı modelin farklı biçimleri tek kartta toplanır. Kartın üstündeki biçime basınca o dosya açılır; sağ tık menüsünden kartta hangisinin görüneceği seçilir.
- Fare kartın üstünde durunca model döner. `Boşluk` ya da **Hızlı bak**, modeli sekme açmadan gösterir; ok tuşlarıyla sonrakine geçilir, `Enter` sekmeye çevirir.
- Kartlar köşesindeki kutuyla (ya da `Shift` ile aralık olarak) seçilir; seçilenler etiketlenir, koleksiyona eklenir, ikisi yan yana karşılaştırılır. Kartlar soldaki koleksiyon ve etiket adlarına sürüklenebilir.
- Arama ad ve klasöre bakar; `#spor` yazınca etikete bakar. Büyük küçük harf ve Türkçe harf ayırmaz: “sandalye isigi”, “Sandalye Işığı”nı bulur.

Etiketler ve koleksiyonlar yalnızca uygulamada tutulur, dosyaların yeri ve adı değişmez. Uygulama dışında taşınan dosya etiketini kaybeder.

### İnceleme

- **Ölç:** modelde iki nokta seçilir, imleç yakındaki köşeye oturur. Birimi dosyada yazmayan modellerde sonuç “birim” olarak gösterilir.
- **Kesit:** X, Y ya da Z ekseninde modeli keser.
- **Karşılaştır:** iki model aynı açıdan, birlikte döner. Ekranı aynı doldururlar ya da dosyalarında yazan ölçülerle dururlar.
- Yan ya da baş aşağı duran modeller otomatik doğrultulur. Yanlışsa **Bilgi → Yukarı eksen** ile düzeltilir; seçim o dosya için hatırlanır.

### Ölçek

**Bilgi → Ölçüler** altından değiştirilir. Dosyaya dokunulmaz; seçim o dosya için hatırlanır.

- **Birim:** sayılar aynı kalır, birim değişir. 180 cm'lik model **m** seçilince 180 m olur. Model büyümesin, ölçüsü yalnızca metreyle yazılsın istersen altında çıkan **Büyütme, m olarak göster** bağlantısına bas.
- **Uzunluk:** X, Y ya da Z'nin üstüne gerçek uzunluğu yaz (`4,6 m`, `460 cm`; birim yazmazsan seçili olan geçerlidir); model orantılı olarak büyür ya da küçülür.
- **Ölçümden:** **Ölç** ile iki nokta seç, **Gerçek uzunluk** kutusuna doğrusunu yaz. Örneğin kapı yüksekliğini biliyorsan bütün model ona göre ölçeklenir.

Yeni ölçek ölçüme, kesite, kendi ölçüsünde karşılaştırmaya ve GLB dosyasına yansır. **Özgün ölçü** dosyadakine döner.

### GLB olarak dışa aktarma

Ekranda görünen parçalar, malzemeler, texture'lar ve animasyonlar tek bir GLB dosyasında toplanır (`Ctrl+E`).

- **Her yerde açılsın:** standart glTF. Değişmesi gerekmeyen JPEG ve PNG'ler yeniden sıkıştırılmaz.
- **En küçük dosya:** köşeler meshopt, görseller WebP ile sıkıştırılır. Bunları tanımayan programlar dosyayı açamaz.
- Texture boyutu ve üçgen sayısı azaltılabilir. Biçim bozulacaksa üçgen sayısı hedefin üstünde kalır.
- Gizli parçalar ve kabartma (bump) haritaları aktarılmaz.

### Kısayollar

| Tuş | İşlev |
| --- | --- |
| `Ctrl+K` | Komutlarda ve modellerde ara |
| `1`–`6` | Malzeme, gri, tel kafes, UV deseni, normal, yüzey yönü |
| `7` | Tek texture kanalı |
| `W` `G` `B` `K` | Kenarlar, ızgara, sınır kutusu, iskelet |
| `U` `I` | UV açılımı, bilgi paneli |
| `F` `0` | Ekrana sığdır, genel görünüm |
| `O` `R` | Perspektifsiz görünüm, kendi kendine dönme |
| `M` `C` `Shift+C` | Ölç, kesit al, karşılaştır |
| `Backspace` | Son ölçümü geri al |
| `Ctrl+E` | GLB olarak dışa aktar |
| `H` `Esc` | Seçili parçayı gizle, aracı ya da seçimi bırak |
| `Num 1` `3` `7` | Ön, sağ, üst (`Ctrl` ile tersi) |
| `Page Up` / `Page Down` | Listedeki önceki / sonraki model |
| `Boşluk` | Animasyonu oynat / duraklat; kütüphanede hızlı bak |
| `Ctrl+O` `Ctrl+W` `Ctrl+Shift+T` | Aç, sekmeyi kapat, kapananı geri aç |
| `Ctrl+Tab` `Ctrl+1`–`9` `Ctrl+Home` | Sekmeler arası geçiş, kütüphane |
| `Ctrl+F` | Kütüphanede ara |

Çift tıklanan nokta dönüş merkezi olur.

## Web sürümü

Adresi: **https://mihrimatrix.github.io/model-viewer/uygulama/**

- Modeller sunucuya yüklenmez; tarayıcı onları doğrudan cihazdan okur.
- Bilgisayarda Chrome ve Edge eklenen klasörü hatırlar, yeni oturumda yeniden izin ister; “her ziyarette izin ver” denirse bir daha sormaz. Chrome, Masaüstü ya da Belgeler klasörünün kendisini açtırmaz; içindeki bir klasörü seç. Firefox ve Safari'de klasörler her açılışta yeniden eklenir.
- Tek başına bırakılan bir modelin texture'ları bulunamaz. Klasörünü bırak ya da texture'ları da birlikte seç.
- “Klasörde göster” ve “Dosya yolunu kopyala” yoktur. `Ctrl+W`, `Ctrl+Tab` ve `Ctrl+Shift+T` tarayıcınındır.
- Dar ekranda düzen tek sütuna iner. Büyük modellerde telefonun belleği yetmeyebilir.

## Biçimler

- **Yaygın:** fbx, glb, gltf, vrm, obj, stl, dae, 3ds, ply, blend, usdz, usd, usda, usdc
- **CAD ve baskı:** 3mf, amf, gcode, step, stp, iges, igs, brep, 3dm, ifc, dxf
- **Oyun ve eski:** x, lwo, ms3d, b3d, ase, ac, cob, md2, md3, md5mesh, mdl, smd, iqm, mdc, hmp, q3o, ogex, vox, bvh
- **Diğer:** wrl, xgl, zgl, off, nff, drc, kmz, vtk, vtp, pcd, xyz, pdb

Bilinen sınırlar:

- Yeni Blender sürümlerinin `.blend` dosyaları açılmayabilir; GLB ya da FBX olarak dışa aktarmak gerekir.
- max, ma, mb, c4d, skp gibi kapalı biçimler kendi programları olmadan okunamaz.
- Otomatik doğrultma modelin zemine nasıl oturduğuna bakar; kuşkulu durumda dosyanın söylediği yöne dokunmaz.
- 400 MB'tan büyük dosyaların küçük resmi üretilmez, ama açılırlar.
- Çok sayıda ağır model açıkken uzun süre bakılmayan sekmeler bellekten boşaltılır; sekmeye dönünce aynı bakış açısıyla yeniden yüklenir.

## Geliştirme

Node.js 22.18 ya da yenisi gerekir.

```
npm install
npm start           # derle ve masaüstünde çalıştır
npm run web         # web sürümünü derle ve tarayıcıda aç
npm test
npm run dist        # release/ içine kurulum dosyası üretir
npm run build:web   # dist-web/ içine web sürümünü üretir
npm run site        # _site/ içine tanıtım sayfasını ve web sürümünü birlikte kurar
```

| Klasör | İçerik |
| --- | --- |
| `electron/` | Pencere, dosya erişimi, klasör tarama, küçük resim kuyruğu |
| `src/three/` | Okuyucular, malzeme ve texture eşleştirme, görünüm modları, UV |
| `src/three/parse.worker.ts` | FBX, OBJ, STL ve PLY'yi arayüzü dondurmadan ayrı iş parçacığında çözer |
| `src/three/portable.ts`, `export.worker.ts` | GLB dışa aktarma: sahnenin glTF'e uygun kopyası ve yazılması |
| `src/three/orient.ts` | Yukarı ekseni tahmini |
| `src/library.ts` | Dosyaları modellere toplama, etiketler, arama |
| `scripts/fbx-internals.mjs` | three.js'in FBX okuyucusunu hızlandırma için derlemede dışa açar; three.js güncellenince `npm test` çalıştır |
| `src/ui/` | Arayüz |
| `src/i18n.ts`, `src/en.ts` | Dil. Metinler kodda Türkçe yazılır, `tr('…')` ile İngilizcesi bulunur; eksik çeviriyi `npm test` yakalar |
| `src/web/` | Web sürümü: tarayıcıda dosya erişimi, hizmet çalışanı (`sw.js`), küçük resimler |
| `shared/scan.mjs`, `shared/thumbQueue.mjs` | Masaüstü ve webin ortak klasör tarama kuralları ve küçük resim sırası |
| `public/workers/` | assimp, OpenCascade ve web-ifc ile dönüştürme |
| `shared/formats.json` | Desteklenen biçimler; yeni biçim buraya eklenir |
| `scripts/smoke.mjs` | Kurulu uygulamayı örnek modelle açıp dener; her sürümden önce GitHub'da çalışır |
| `docs/` | Tanıtım sayfası, İngilizcesi `docs/en/` altında; `scripts/site.mjs` biçim listesini ve indirme düğmesini yerleştirir |
| `.github/workflows/` | `pages.yml` siteyi yayımlar, `release.yml` yeni sürümü derler, dener ve yayımlar |

Ayarlar ve küçük resimler `%APPDATA%\Model Viewer` altında, web sürümünde tarayıcının bu adrese ayırdığı alanda tutulur.

`dist-web/` düz dosyalardan oluşur ve herhangi bir statik barındırmaya, alt klasöre de konabilir. Adres `https://` olmalıdır (`localhost` hariç), yoksa tarayıcı dosya okuma bölümünü çalıştırmaz.

### Yeni sürüm çıkarma

Sürümü GitHub kendisi derler ve yayımlar. Başlatmanın iki yolu var:

- **Düğmeyle:** GitHub'da **Actions → Sürüm → Run workflow**. Artışı seç (`patch` düzeltme, `minor` yenilik, `major` büyük değişiklik); numarayı da o artırıp `main`'e işler. Sonra bilgisayarında `git pull` yap.
- **Göndererek:** `package.json`'daki sürümü artırıp `main`'e gönder (`npm version minor`, sonra `git push`). Numara değişmediyse gönderim sürüm çıkarmaz.

Önce testler çalışır, ardından üretilen dosya temiz bir Windows'a kurulur ve örnek model açılır. Biri başarısız olursa hiçbir şey yayımlanmaz; nedeni Actions sayfasında yazar. Yayımlanınca tanıtım sayfasındaki indirme düğmesi yeni sürüme döner, kurulu uygulamalar haber verir.

Sürüm notu `surum-notlari/<numara>.md` dosyasından alınır (kurulum bölümü kendiliğinden eklenir). Dosya yoksa son sürümden beri yapılan işlemelerin başlıkları yazılır.

`prerelease` seçeneği 1.5.0-0 gibi bir deneme sürümü yayımlar: indirilebilir, ama sitedeki düğme değişmez ve kimseye haber gitmez.

## Lisans

Kod [MIT](LICENSE) lisanslıdır. Birlikte dağıtılan kütüphaneler ve örnek modeller kendi lisanslarındadır: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
