[English](README.md) | **Türkçe**

# Incursion

Linux için basit bir tasarım ve çizim uygulaması: afiş, gönderi, hikâye, slayt, logo ve kartları sürükleyip bırakarak hazırlarsın. İnternetsiz çalışır, hesap istemez; isteğe bağlı yapay zekâ menüsünü kullanmadıkça yaptığın hiçbir şey bilgisayarından çıkmaz.

![Doğum günü tasarımı açıkken Incursion](docs/images/incursion.png)

## Neler yapabilir?

- **Tasarım:** 30 hazır tasarım, birden çok sayfa, 22 şekil, 11 yazı tipi ve kendi yazı tiplerin, kavisli yazı, çok renkli, istediğin açıda ve dönüşlü gradyanlar, karışım modları, kayıtlı renkler, katmanlar, gruplar, cetveller ve hizalama çizgileri
- **Çizim:** 14 fırça, silgi, boya kovası, gradyan aracı, renk seçici, serbest seçim, çokgen; yazılar ve fotoğraflar dışında her şey her yakınlıkta net kalır
- **Fotoğraf:** arka planı kendi cihazında silme, yalnızca boyadığın yeri değiştirme (burası daha parlak, şurası daha yeşil, orası daha keskin), kırpma, elle kesip çıkarma, şeklin içine yerleştirme, klon damgası, leke silme, katman maskesi, parlaklık, kontrast, ton eğrisi, bulanıklık, hazır görünümler. Saydam PNG'ler saydam kalır
- **Kaydetme:** PNG, JPG, WebP, SVG, PDF ve PowerPoint (yazılar düzenlenebilir kalır), bütün sayfalar bir arada; ayrıca sonra yeniden düzenleyebileceğin proje dosyası
- **Tasarımlarım:** her tasarım kendiliğinden saklanır ve uygulamayı yeniden açınca geri gelir
- **Yapay zekâ (isteğe bağlı):** küçük bir tasarımı anlat, düzenlenebilir yazı ve şekiller olarak al
- Türkçe ve İngilizce, açık ve koyu tema, klavye kısayolları, dokunmatik ekranda iki parmakla yakınlaştırma

Her nesneyi istediğin an tutup taşıyabilirsin. Katman katman çalışmayı seviyorsan Katmanlar panelinden **Katman modu**'nu aç.

| | |
|---|---|
| ![Bir fotoğrafın renklerini değiştirme](docs/images/photo.jpg) | ![Koyu temada katmanlar](docs/images/layers.png) |
| ![Şekiller ve renkler](docs/images/shapes.png) | <img src="docs/images/phone.png" alt="Telefonlar için dar görünüm" width="260"> |

Fotoğraf, [Big Buck Bunny](https://peach.blender.org) fragmanından, © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## İndir

| | Dosya | Gerekenler |
|---|---|---|
| **Linux** | [Incursion-linux.tar.gz](https://github.com/bbnet90/incursion/releases/latest/download/Incursion-linux.tar.gz) | GNOME'lu Fedora 45'te denendi |
| **Android** | [Incursion-android.apk](https://github.com/bbnet90/incursion/releases/latest/download/Incursion-android.apk) | Android 8 veya üstü, ARM (neredeyse bütün telefon ve tabletler) |

**Linux:** arşivi aç ve kur. Parola gerekmez, yalnızca senin kullanıcın için kurulur.

```sh
tar xf Incursion-linux.tar.gz
./incursion/linux/install.sh
```

Sonra uygulama menüsünden **Incursion**'ı aç ya da terminale `incursion` yaz. Pencere için `python3-gobject`, `webkitgtk6.0` ve `libadwaita` gerekir; eksik varsa kurulum gereken komutu gösterir ve çalıştırmadan önce sorar.

**Android:** APK'yı telefonunda aç; Android sorunca o kaynaktan kuruluma izin ver. Uygulama Play Store'da olmadığı için Android uyarı gösterebilir.

### Kendin derle

Node.js 22.18 veya daha yenisi gerekir.

```sh
git clone https://github.com/bbnet90/incursion.git
cd incursion
npm install
npm run build
./linux/install.sh
```

`dist/incursion.html` dosyasını tarayıcıda da açabilirsin. Tarayıcı ve uygulama, otomatik kayıtlarını ayrı tutar.

Uygulamanın ilk adı `tasarim-atolyesi` idi. Kayıtlı tasarımlara ulaşılabilsin diye kurulu klasör, Android paketi ve proje dosyaları içeride bu adı korur.

## Terminalden: betikler ve yapay zekâ yardımcıları için

Bir tasarım, elle ya da bir yapay zekâ tarafından küçük bir JSON dosyası olarak yazılabilir; uygulamada açılabilir ya da pencere açılmadan bitmiş dosyaya dönüştürülebilir:

```sh
incursion poster.json                  # uygulamada açar
incursion poster.json --png poster.png # resim yapar (--pdf, --pptx, --svg, --jpg, --webp de olur)
incursion --guide                      # böyle bir dosyanın nasıl yazıldığını anlatır
```

Kılavuz [docs/design-files.md](docs/design-files.md) içinde de var (İngilizce). Hiçbir yere bir şey gönderilmez.

## Yapay zekâ menüsü

Kendi [OpenRouter](https://openrouter.ai/keys) anahtarın gerekir; uygulama onu yalnızca bu menüde ister. Sunulan modeller ücretsizdir.

- OpenRouter'a ve modelin şirketine yalnızca yazdığın cümle gider; sayfan ya da fotoğrafların asla gitmez. Ücretsiz modeller yazdıklarını saklayabilir.
- Anahtar o cihazda şifrelenmeden saklanır; projelere ve resimlere hiçbir zaman yazılmaz. HTML dosyasını tarayıcıda açarsan bilgisayarındaki başka HTML dosyaları onu okuyabilir: harcama sınırı düşük bir anahtar kullan.
- Sonucu kontrol et: yapay zekâ, örneğin bir indirim gibi ayrıntılar uydurabilir.

## Arka plan silme

**Fotoğraf → Arka planı sil** dizüstünde yaklaşık 10 saniye, telefonda daha uzun sürer. Fotoğraf cihazdan hiç çıkmaz. Sonuç bir maskedir, yani hiçbir şey kaybolmaz: **Maske → Geri getir** ile silinen yerleri boyayarak geri alırsın. En iyi sonucu tek ve belirgin bir konuda verir; parlak duvar önündeki beyaz bir gömlek için fırça gerekebilir.

Model IS-Net'tir (Apache-2.0) ve indirilen dosyanın büyük kısmını oluşturur. Uygulamayı kendin derliyorsan [models/README.md](models/README.md) dosyasına bak (İngilizce).

## Command Center

`command-center.toml`, [Command Center](https://github.com/bbnet90/command-center)'a uygulamayı nasıl göstereceğini ve açacağını söyler: `command-center add incursion`.

## Bilmekte fayda var

- **Tasarımlarım**, tarayıcının ya da uygulama penceresinin içinde durur. Başka bir tarayıcıda ya da HTML dosyasını taşıyınca veya adını değiştirince liste boş görünebilir: bir tasarımı taşımak veya kopyasını saklamak için **Projeyi kaydet**'i kullan.
- Yalnızca baktığın hazır tasarım saklanmaz. İlk değişikliğinden itibaren saklanır.
- Bir yazının ya da şeklin bir kısmını silmek onu resme çevirir. Geri al, yazıyı geri getirir.
- SVG dosyası yazı tiplerini içermez: o yazı tiplerinin olmadığı bir bilgisayarda yazılar farklı görünebilir.

## Geliştirme

### Android uygulaması

`npx tauri android build --apk --target aarch64 --target armv7`, APK'yı `src-tauri/gen/android/app/build/outputs/apk/` içine oluşturur. Rust, Java 21 ve Android SDK gerekir (`JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME`). İmza anahtarı projenin dışında, `~/.local/share/tasarim-atolyesi-key/` içindedir; `src-tauri/gen/android/keystore.properties` onu gösterir ve asla git'e eklenmez. Aynı anahtar olmadan yeni sürüm eskisinin üzerine kurulamaz. Her yeni APK için `src-tauri/tauri.conf.json` içindeki `version` değerini yükselt.

Kod TypeScript'tir. `npm run build` türleri denetler ve her şeyi tek bir HTML dosyasında toplar; `npm run check` yalnızca türleri denetler. `npm run test:window` gerçek Linux penceresini gizli bir ekranda dener: kapanma, çökme, dolu disk, kaydetme ve `incursion` komutu. `npm test` için o dosya ve test tarayıcısı gerekir (`npx playwright install firefox`).

| Dosya | Ne yapar? |
|---|---|
| `src/editor.ts` | sayfa, nesneler, katman modu, geri alma, kaydetme |
| `src/tools.ts` | çizim araçları ve kırpma |
| `src/ui.ts` | düğmeler ve paneller |
| `src/templates.ts` | sayfa boyutları ve hazır tasarımlar |
| `src/pictures.ts` | fotoğraflar ve çizimleri arka planda resim dosyasına çevirme |
| `src/store.ts`, `gradient.ts` | Tasarımlarım, renk geçişleri |
| `src/vector.ts`, `brushes.ts`, `trace.ts` | her yakınlıkta netlik: çalışma kopyaları, fırça darbeleri, silgi, doldurulan alanlar |
| `src/simple.ts` | basit tasarım dosyalarını okur ve içlerindeki hataları açıklar |
| `src/ai.ts` | yapay zekâ modeline verilen yönergeler, yanıtının denetimi |
| `src/i18n.ts` | İngilizce ve Türkçe metinler |
| `src/shapes.ts`, `raster.ts`, `snap.ts` | şekil çizgileri, boya kovası, hizalama hesapları |
| `src/types.ts` | birçok dosyanın paylaştığı veriler: okumaya başlamak için iyi bir yer |
| `linux/` | Linux penceresi ve kurulumu |
| `src-tauri/` | Android uygulaması (Tauri): aynı sayfanın etrafında küçük bir Rust kabuğu |
| `web/` | web sürümü: `npm run web`, herhangi bir web sunucusunun yayınlayabileceği `dist-web/` klasörünü oluşturur |
| `src/heal.ts`, `tone.ts` | leke silme, ayrıntılı renkler |
| `src/pdf.ts`, `pptx.ts`, `zip.ts` | PDF, PowerPoint ve ZIP dosyaları |

## Lisans

[MIT](LICENSE). Uygulama ayrıca [Fabric.js](https://fabricjs.com) (MIT), [Lucide](https://lucide.dev) simgeleri (ISC) ve [Fontsource](https://fontsource.org)'tan SIL Open Font License altındaki yazı tiplerini içerir: [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
