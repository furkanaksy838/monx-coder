# monX Developer

Bu konuşmada sıfırdan oluşturulan bağımsız proje. Bütün kaynak, servis ve teslim dosyaları yalnız bu klasöre aittir. Diğer projelerle birleştirilmez veya başka klasöre taşınmaz. Hasan'ın sürükle-bırak ekranından gelen ajan tanımını kod geliştirme ekranında işlemek için hazırlanır.

Görsel temel: monX Yönetim referansı ve SAP Fiori 1.151. Sabit açık tema; beyaz `#FFFFFF`, gri `#F5F6F7`, SAP mavisi `#0070F2`, seçili yüzey `#EBF8FF`. Gerçek UI5 bileşenleri, SAP ikonları, Horizon teması ve Monaco kullanılır.

## Çalıştırma

Gerçek IDE artık `theia/` altındaki **Eclipse Theia 1.76.0** uygulamasıdır. Mert'in mimari belgesiyle durum karşılaştırması [docs/mert-architecture.md](docs/mert-architecture.md) içindedir. Native Theia Monaco ve Theia AI kullanılır; eski Vite uygulaması ayrı arayüz referansı olarak korunur.

İlk kurulum (Node.js 24, Windows'ta MSVC C++ araçları ve Windows SDK):

```powershell
npm ci
cd theia
npm ci
npm run build
cd ..
npm run dev
```

Ana adres: **http://127.0.0.1:5174/**. Bu adres gerçek Theia frontend'ini, API'yi ve WebSocket'lerini 3000 portundaki Theia sunucusundan iletir. Aynı uygulamaya doğrudan **http://127.0.0.1:3000/** üzerinden de erişilebilir. `npm run dev` veya `npm start`, yalnız bu projeye ait Theia'yı başlatır; çalışan sunucunun proje parmak izini kontrol eder ve başka bir projenin portuna bağlanmaz. Theia kaynaklarını değiştirdikten sonra `npm run build:theia` çalıştırılır. `theia/scripts/verify-runtime.mjs`, çalışan sunucunun gerçek WebSocket servislerinde SAP okuma, bağlantı ayrımı ve kısa AI yanıtını kontrol eder; SAP'ye yazmaz.

Theia bu Fiori ekranının içindedir: üst başlık ve sol MONX menüsü, sol SAP Gezgini, ortada native Theia Monaco/diff, sağdaki Fiori AI panelinde native Theia AI ChatViewWidget. İkinci bir Theia menüsü/kenar çubuğu veya iframe kullanılmaz. Hasan'ın yönetim uygulamasındaki “monX Coder” menüsü bu ürünü açacaktır; yönetim uygulamasının kodu bu projeye taşınmaz.

Beş yerel ürün uzantısı: `monx-auth`, `monx-sap`, `monx-ai`, `monx-agents`, `monx-branding`. Bunlar VS Code eklentisi değildir. Terminal/process ve diğer istenmeyen modüller ürünün oluşturulan modül listesinde yoktur. Theia AI'nin geçişli dosya arama bağımlılığı npm geliştirme ağacında bulunabilir; bu ağacın process ve disk arama backend modülleri ürün jeneratöründe çıkarılır, arama sanal MONX sağlayıcısıyla karşılanır.

Bu sürüm **tek geliştiricili yerel F0 kurulumu**dur. Entra girişi, kullanıcı başına SAP kimliği, MONX API/Cosmos/Blob kalıcılığı, üretim AI Gateway ve kapasite doğrulamaları henüz tamamlanmadı. Ayrı bağlantı kapsamları doğrulanmış olsa da üretim çok kullanıcılı izolasyonun tamamlandığı iddia edilmez.

Eski bağımsız arayüz referansını açmak için:

Node.js 24 LTS kullanın:

```powershell
npm ci
npm run dev:reference
```

Bağımsız eski arayüz referansının adresi: http://127.0.0.1:5175. Ana 5174 adresi artık bu referansı sunmaz.

Bu bilgisayarda `.env.local` yapılandırılmıştır. Sırlar teslim ZIP'ine dahil edilmez. Başka bilgisayarda `.env.example` dosyasını `.env.local` olarak kopyalayıp özel ayarları güvenli kanaldan doldurun. Anahtarları `VITE_` önekiyle tanımlamayın.

Derlenmiş uygulamayı yerel API ile açmak için:

```powershell
npm test
npm run build
npm run start:reference
```

`npm run start:reference`, eski `dist/` referansını API ile birlikte sunar; Theia ürünü için ana `npm start` komutu kullanılır. Referans sunucusunun `PORT` ayarı ana uygulamanın portlarıyla çakışmamalıdır. Yalnız statik dosya sunmak Theia/API sağlamaz. `file://` ile açmayın.

## Her modülün ayrı işlevi

| Modül              | Kendine özgü alanlar / dosyalar                                                        |
| ------------------ | -------------------------------------------------------------------------------------- |
| SAP Gezgini        | Canlı ADT nesne/program araması, ana kaynak okuma, yerel ABAP çalışma kopyaları ve OData şeması |
| Projeler           | Proje amacı, ayrı fonksiyonel ve teknik şartname; FS/TS Markdown dosyaları             |
| Fiori uygulamaları | Namespace, hedef BSP; UI5 manifest, Component.js, XML view; BSP sekmesi                |
| Otonom ajanlar     | Sahip, manuel/cron tetikleme, akıştan oluşturma; Python, manifest, kaynaklar, sürümler |
| SAP içi yetenekler | AI açıklaması, tetiklenme, PFCG rolleri, ABAP aksiyonu; capability.json                |

Sol menü aynı oluşturma formunu açmaz: her modül kendi listesini, alanlarını ve işlemlerini açar. Hazır HR/satınalma ajanı veya sabit iş verisi yüklenmez.

Açılış doğrudan SAP Gezgini / ABAP editörü / monX Coder düzenidir. Menü ikon şeridi olarak başlar ve menü düğmesiyle genişletilir; işlem günlüğü gerektiğinde açılır. Örnek iş kodu yerine boş bir ABAP taslağı gösterilir. Üst çubuktaki bağlantı durumları gerçek OData metadata ve NVIDIA model yanıtıyla otomatik kontrol edilir. “Bağlantı bilgisi” panelinde sonuç, son kontrol zamanı ve “Bağlantıları yeniden dene” işlemi bulunur. Bu kontrol NVIDIA'ya kısa bir bağlantı isteği gönderir.

## Çalışan geliştirme akışı

- Monaco kod düzenleme, dosya oluşturma/arama, sekmeler, Ctrl+S, ZIP dışa aktarma.
- Akış JSON'u / çalışma alanı snapshot'ı içe aktarma; workflow.json ve akış belgesi.
- Yerel API'de kalıcı çalışma kopyası; optimistic revision kontrolü, çakışmada 409.
- Gerçek NVIDIA Nemotron 3 Ultra kod üretimi. Modelin reasoning_content alanı UI'ye/loglara aktarılmaz.
- Düzenlenebilir Monaco diff; açık kullanıcı onayından sonra atomik çalışma kopyası güncellemesi.
- JSON/manifest/yetenek rol kontrolleri, sorunlar, gerçek işlem günlüğü, iptal/zaman aşımı.
- Doğrulama ve yazılı test muafiyetiyle değişmez **yerel kaynak sürümü**; SHA-256 ve sürüm listesi. Bu canlıya dağıtım değildir.

## Bağlantıların durumu ve kapsam

NVIDIA bağlantısı gerçek istekle doğrulandı. Anahtar ve sağlayıcı adresi yalnız `server/api.ts` tarafındadır. Frontend aynı-origin yerel API'yi çağırır. Sırlar `.env.local`, çalışma kopyaları `server/.data/workspaces`, yerel sürümler `server/.data/versions` altındadır; teslim paketine dahil edilmez.

SAP metadata okuması kullanıcının sağladığı `BestPractice.crt` ile HTTP 200 döndü. Gerçek şema: `YMINRA_DATA_HANDLERSet`; anahtarlar `Action`, `Data`, alanlar `Action`, `Data`, `Message`, `Rc`, `Result`. Dinamik action listesi kullanıcı tarafından verildi; `list_objects` ve `read_enho` gerçek sistemde salt okunur doğrulandı. `write_enho` bir enhancement öğesinin gövdesini değiştirir; report programının tamamını kaydetme işlemi değildir. SAP'ye yazma bu geçişte uygulanmadı.

Bu bilgisayarda `.env.local` içindeki `SAP_TLS_CERT_FILE`, sağlanan sertifikanın Downloads altındaki dosya yoludur; `SAP_TLS_SERVERNAME=BestPractice`. `server/sap-transport.ts` yalnız bu SAP bağlantısında bu sertifikayı güven kaynağı yapar, sunucu kimliğini ve SHA-256 sertifika parmak izini birlikte doğrular; `rejectUnauthorized: true` kalır. İşletim sisteminin sertifika deposu değiştirilmez. Sertifika ve özel ayarlar ZIP'e dahil edilmez; başka bilgisayarda güvenilen sertifika dosyası ve kimliği ayrıca yapılandırılmalıdır. Bu alanlar boşsa standart HTTPS doğrulaması kullanılır. [Node HTTPS/TLS seçenekleri](https://nodejs.org/api/https.html#httpsrequesturl-options-callback).

Sunucu ayarları değişken genişletmesi olmadan okunur: SAP adresindeki `$metadata` ve parola içindeki `$` işaretleri aynen korunur. Bu düzeltme için regresyon testi vardır.

SAP ADT keşfi ve nesne araması gerçek sistemde doğrulandı. SAP Gezgini içindeki “Z programlarını listele”, ilk 40 özel programı getirir. Ad/pattern (`Z*` gibi) ve Program/Include/Sınıf/Arayüz filtresi kullanılabilir. “Kodu aç”, arama sonucunun SAP tarafından verilen URI'sini izler, metadata içindeki ana kaynak bağlantısını okur ve `.abap` dosyasını editöre alır. Paket ve mesaj sınıfı gibi diğer nesneler listelenebilir; bunların kaynak açma adaptörü henüz bağlı değildir.

Kaynak erişimi salt okunurdur. Kaydet işlemi bu bilgisayardaki çalışma kopyasını kaydeder. Nesne URI'si önce sunucunun arama sonucunda bulunmalıdır; dış origin, nesne dışına çıkan kaynak bağlantısı ve program çalıştırma uçları reddedilir. Kaynak ve arama işlemleri otomatik olarak AI'ya gönderilmez; AI kod önerisi kullanıcının ayrıca isteğiyle çalışır.

Genel OData metadata, ABAP kaynak yazma / BSP dağıtımı / transport serbest bırakma desteğinin kanıtı değildir. ADT kaynak okuma adaptörü bağlıdır; SAP'ye yazma henüz uygulanmamıştır. Canlı BSP listesi, dağıtım, izole Python yürütme ve ABAP Unit/ATC henüz bağlı değildir. `Test et` bu nedenle kapalıdır; manifest kontrolü çalışma zamanı testi gibi gösterilmez. Ajan kodu ve SAP yazma işlemleri kendiliğinden çalıştırılmaz.

## Hasan'ın birleştireceği sınır

`src/MonxDeveloper.tsx` React bileşeni; `src/contracts.ts` DTO ve servis imzalarıdır. `initialWorkflow` veya `initialWorkspace` ile açılır. Mevcut tasarım modeli `docs/WORKFLOW-CONTRACT.md` içindeki v1 DTO'ya çevrilmelidir. Kaydedilmiş kaynak varsa yeni iskelet üretmek yerine `initialWorkspace` kullanın.

```tsx
<ThemeProvider>
  <MonxDeveloper
    key={workspace.id}
    initialWorkspace={workspace}
    services={monxBackendServices}
    localDrafts={false}
    backendKind="monx"
    onBackToDesigner={() => navigateToDesigner(workspace.workflow?.id)}
    renderEditor={theiaCodeEditor}
    renderDiffEditor={theiaDiffEditor}
  />
</ThemeProvider>
```

Örnekteki host değişkenleri ana projeye aittir. Standalone başlangıç `src/main.tsx`, yerel API `server/api.ts` dosyasındadır. Servisler tek tek verilerek AI, kayıt, doğrulama, sürüm ve metadata özellikleri açılır. Verilmeyen servis çalışıyor gibi gösterilmez.

Bu paket hazır Theia dağıtımı/uzantısı değildir. Theia sürümü ana projede belirlenecek. `renderEditor` ve `renderDiffEditor` ile mevcut Theia editörleri kullanılabilir; ikisi de host'tan sağlanırsa standalone Monaco bootstrap'ına gerek kalmaz. Theia dock/sol menü kullanılan üründe dış shell uyarlanmalıdır. Gerçek Theia kurulumunda entegrasyon testi henüz yapılmadı.

Üretim kimlik doğrulaması, kullanıcı izolasyonu, HttpOnly oturum, SAP yetkisi, CSRF, izin farkı, test kanıtı, bütçe, sandbox ve yönetici onayları ana backend'e aittir. Yerel loopback servisi çok kullanıcılı üretim sunucusu değildir.

## Kaynaklar

- [SAP Fiori](https://www.sap.com/design-system/fiori-design-web/v1-151/ui-elements)
- [UI5 React](https://github.com/UI5/webcomponents-react)
- [NVIDIA model](https://docs.api.nvidia.com/nim/reference/nvidia-nemotron-3-ultra-550b-a55b)

Doğrulama: VERIFICATION.md. Proje sınırı: TASK_SCOPE.md. HTTP ve akış sözleşmeleri: docs/.
