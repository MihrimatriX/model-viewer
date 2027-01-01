# Model Viewer

3B model arşivini hızlıca gezmek ve incelemek için masaüstü uygulaması (Windows). İnternete bağlanmaz, dosyaların yerini ve içeriğini değiştirmez.

## Kurulum

`release/Model-Viewer-Kurulum-1.0.0.exe` dosyasını çalıştır. Yönetici izni istemez; masaüstüne ve Başlat menüsüne kısayol ekler. Uygulama imzasız olduğu için Windows ilk açılışta uyarı gösterebilir.

Kurulum, model dosyalarının **Birlikte aç** listesine Model Viewer'ı ekler ama hiçbir uzantının varsayılan programını değiştirmez. Örneğin FBX'lerin çift tıklamayla burada açılması için: dosyaya sağ tıkla → Birlikte aç → Başka bir uygulama seç → Model Viewer → Her zaman.

## Kullanım

- **Dosya bırak:** her model kendi sekmesinde açılır. Çok dosya bırakılırsa ilk 8'i hemen hazırlanır, kalanı sekmesine geçince yüklenir.
- **Klasör bırak:** kütüphaneye eklenir; alt klasörleriyle taranır ve küçük resimlerle listelenir. Arama, biçime göre süzme, sıralama, favoriler ve son açılanlar vardır.
- **Texture bırak:** açık modele, dosya adına göre doğru kanala (renk, normal, roughness, metallic, AO…) uygulanır. Bu yalnızca görüntüyü etkiler, model dosyası değişmez.
- Açık sekmeler ve ayarlar sonraki açılışta geri gelir.

Model dosyasında texture yolu bozuksa uygulama görseli modelin çevresindeki klasörlerde adından arar. Bulamadıklarını **Bilgi → Notlar** altında listeler.

### Kısayollar

| Tuş | İşlev |
| --- | --- |
| `1`–`6` | Texture, gri, tel kafes, UV deseni, normal, yüzey yönü |
| `7` | Tek texture kanalı |
| `W` `G` `B` `K` | Kenarlar, ızgara, sınır kutusu, iskelet |
| `U` `I` | UV açılımı, bilgi paneli |
| `F` `0` | Ekrana sığdır, genel görünüm |
| `O` `R` | Perspektifsiz görünüm, kendi kendine dönme |
| `H` `Esc` | Seçili parçayı gizle, seçimi bırak |
| `Num 1` `3` `7` | Ön, sağ, üst (`Ctrl` ile tersi) |
| `Page Up` / `Page Down` | Listedeki önceki / sonraki model |
| `Boşluk` | Animasyonu oynat / duraklat |
| `Ctrl+O` `Ctrl+W` `Ctrl+Shift+T` | Aç, sekmeyi kapat, kapananı geri aç |
| `Ctrl+Tab` `Ctrl+1`–`9` `Ctrl+Home` | Sekmeler arası geçiş, kütüphane |
| `Ctrl+F` | Kütüphanede ara |

Çift tıklanan nokta dönüş merkezi olur.

## Biçimler

- **Yaygın:** fbx, glb, gltf, vrm, obj, stl, dae, 3ds, ply, blend, usdz, usd, usda, usdc
- **CAD ve baskı:** 3mf, amf, gcode, step, stp, iges, igs, brep, 3dm, ifc, dxf
- **Oyun ve eski:** x, lwo, ms3d, b3d, ase, ac, cob, md2, md3, md5mesh, mdl, smd, iqm, mdc, hmp, q3o, ogex, vox, bvh
- **Diğer:** wrl, xgl, zgl, off, nff, drc, kmz, vtk, vtp, pcd, xyz, pdb

Bilinen sınırlar:

- Yeni Blender sürümlerinin `.blend` dosyaları açılmayabilir; GLB ya da FBX olarak dışa aktarmak gerekir.
- max, ma, mb, c4d, skp gibi kapalı biçimler kendi programları olmadan okunamaz.
- Bazı eski biçimlerde yukarı eksen dosyada yazmaz. Model yan duruyorsa **Bilgi → Yukarı eksen** ile düzelir.
- 400 MB'tan büyük dosyaların küçük resmi üretilmez, ama açılırlar.
- Çok sayıda ağır model açıkken uzun süre bakılmayan sekmeler bellekten boşaltılır; sekmeye dönünce aynı bakış açısıyla yeniden yüklenir.

## Geliştirme

```
npm install
npm start        # derle ve çalıştır
npm test
npm run dist     # release/ içine kurulum dosyası üretir
```

| Klasör | İçerik |
| --- | --- |
| `electron/` | Pencere, dosya erişimi, klasör tarama, küçük resim kuyruğu |
| `src/three/` | Okuyucular, malzeme ve texture eşleştirme, görünüm modları, UV |
| `src/three/parse.worker.ts` | FBX, OBJ, STL ve PLY'yi arayüzü dondurmadan ayrı iş parçacığında çözer |
| `scripts/fbx-internals.mjs` | three.js'in FBX okuyucusunu hızlandırma için derlemede dışa açar; three.js güncellenince `npm test` çalıştır |
| `src/ui/` | Arayüz |
| `public/workers/` | assimp, OpenCascade ve web-ifc ile dönüştürme |
| `shared/formats.json` | Desteklenen biçimler; yeni biçim buraya eklenir |

Ayarlar ve küçük resimler `%APPDATA%\Model Viewer` altında tutulur.
