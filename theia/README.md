# monX Developer — gerçek Theia uygulaması

Bu klasör ana MONX projesinin içindeki ayrı tarayıcı Theia uygulamasıdır. Eclipse Theia paketleri `1.76.0` sürümüne sabitlenmiştir. Başka projeye taşınmaz veya başka bir uygulamanın kaynaklarıyla birleştirilmez.

## Yapı

- `package.json`: Theia core, dosya sistemi, editör, Monaco, gezgin, anahat, tercihler ve Theia AI bileşenleri. Terminal, process, task, debug, git/scm ve VS Code eklenti sunucusu eklenmez.
- `extension/src/browser` (`monx-branding`): Fiori çalışma alanını Theia `ReactWidget` olarak açar. Kod ve diff editörleri `MonacoEditorProvider` ile Theia tarafından oluşturulur.
- `extensions/monx-auth`: gerçek `ConnectionContainerModule` içinde geliştirme bağlantısı bağlamı; Entra girişi henüz yok.
- `extensions/monx-sap`: bağlantıya özel ADT arama/açma ve salt okunur `monx://workspace` sağlayıcısı. Genel disk, disk arama ve disk indirme backend modülleri çıkarılır.
- `extensions/monx-ai`: native Theia AI sohbetinde beş ajan, backend model bağlantısı ve yalnız inceleme için diff önerme aracı. Sağlayıcı anahtarı ve adresi frontend'e gönderilmez.
- `extensions/monx-agents`: manifest doğrulama komutu. İzole çalışma zamanı ve gerçek yayın servisi henüz yok.
- `extension/src/node`: var olan `server/api.ts` servisini aynı Theia backend'ine bağlayan contribution. SAP ve NVIDIA kimlik bilgileri yalnız ana projenin `.env.local` dosyasından çalışma zamanında okunur.
- `workspace`: geliştirme notları; uygulamaya yerel çalışma alanı olarak açılmaz.
- `scripts/start.mjs`: Theia yapılandırmasını da bu klasör altında tutar ve yalnız loopback adresinde dinler.

## Kurulum ve çalıştırma

Ana klasördeki bağımlılıkları kurduktan sonra Node.js 24 ile:

```powershell
cd theia
npm ci
npm run build
npm start
```

Doğrudan backend adresi `http://127.0.0.1:3000/`. `PORT` ile değiştirilebilir. Ana proje klasöründe `npm run dev`, Theia ile 5174 aynı-origin proxy'sini birlikte başlatır; kullanıcı adresi `http://127.0.0.1:5174/` olur. Soğuk başlangıç için 120 saniyeye kadar bekler. `.npmrc` bu tarayıcı uygulamasına Electron peer paketlerinin otomatik eklenmesini önler.

Theia çalışma zamanı `/api/monx/runtime` üzerinden tanımlanır. 5174 bu yanıtı gerçek Theia backend'inden iletir; bağımsız referans sürüm 5175'tedir. Fiori ekranı aynı Theia frontend widget'ında çalışır. SAP arama/okuma, yerel kayıt ve NVIDIA kod üretimi aynı Theia backend'ine gider. Yerleşim ayrıntıları `../docs/SCREEN-HOST.md` içindedir.

Bu klasör Mert'in 19 Ekim 2026 belgesindeki F0 hedefi için hazırlanır. Derleme, tip kontrolü ve gerçek WebSocket servisleriyle SAP okuma / kısa NVIDIA yanıtı doğrulandı. Tarayıcı otomasyon aracı sekmeye bağlanamadığı için görsel doğrulama ve etkileşimli editör/diff kontrolü henüz açık. Üretim kullanıcı izolasyonu, Entra girişi, MONX API kalıcılığı ve AI Gateway kurulumu henüz tamamlanmış değildir. Ayrıntılı açık maddeler `../docs/mert-architecture.md` içindedir.

SAP'ye enhancement yazma (`write_enho`) entegrasyonu bu geçişten sonraki iştir. Mevcut Kaydet işlemi yerel çalışma kopyasını kaydeder. Theia kurulumu, canlı SAP kaynak kaydının tamamlandığı anlamına gelmez.
