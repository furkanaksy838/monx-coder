# monX Coder

Eclipse Theia 1.76 tabanlı, sunucuda çalışan SAP ABAP geliştirme ortamı. monX AI uygulamasının sol menüsünden yeni sekmede açılır.

- **SAP Gezgini:** bütün nesne türlerinde arama. Programlar, include'lar, sınıflar, fonksiyon modülleri ve type group'lar ABAP editöründe açılır. Tablo, structure, view, data element, domain, table type, search help, lock object, message class, transaction ve function group SE11/SE91/SE93 tarzı ekranlarla görüntülenir.
- **ABAP editörü:** SAP sözdizimi kontrolü (SE38 Ctrl+F2 gibi; açık include'lar dahil), satır işaretleri, çift tıkla / Ctrl+tık ile ileri navigasyon.
- **Kaydet:** hatasız kod SAP'ye kaydedilip aktive edilir. Hatalıysa uyarır ve onay verilirse inaktif kaydeder. Yazma işini `YCL_MONX_DEV` sınıfı yapar: yetki, Z/Y, transport ve sözdizimi kontrolleri, denetim kaydı (log).
- **monX Coder sohbeti:** monX beyin, SAP'nin `/sap/bc/ymonx` relay'i üzerinden çalışır. Dosya/görsel ekleme ve sesle yazma var. monX beyin taslakları sadece kullanıcı onayıyla SAP'ye yazılır.
- **SE11 data element / domain:** değiştirme, oluşturma ve Delete + Recreate. Değişiklikler monX beyin taslağı ve onay ile yazılır.

Sohbet için ayrı bir model anahtarı yok. Bütün yapay zekâ istekleri SAP üzerinden monX beyne (monX-Beyin) gider; model beynin portalından seçilir.

## Gereksinimler

- **Node.js 24** ve **Git**
- **Windows'ta:** Visual Studio Build Tools ("C++ ile masaüstü geliştirme" + Windows SDK). Theia'nın bazı paketleri kurulurken derlenir.
- SAP sistemine ağ erişimi ve kendi SAP kullanıcınız. Kullanıcıda şunlar olmalı:
  - **YMONX** rolleri: sohbet için `USE`, SAP'ye yazmak için `DEV`
  - **S_DEVELOP**
  - **ADT yetkisi** (Eclipse ADT kullanabiliyorsanız vardır)

SAP tarafında monX kurulumu yapılmış olmalı: `/sap/bc/ymonx` (SICF, `YCL_MONX_HTTP`), SM59 `YMONX_AI`, `YCL_MONX_DEV`. Elle yazılan kodun kaydı ve aktivasyonu için `YCL_MONX_HTTP` eki: [docs/ycl_monx_http_source_write.abap](docs/ycl_monx_http_source_write.abap).

## Kurulum

```powershell
git clone https://github.com/furkanaksy838/monx-coder.git
cd monx-coder
npm ci
cd theia
npm ci
npm run build
cd ..
copy .env.example .env.local
```

`.env.local` dosyasını doldurun. Bu dosya repoya girmez; şifreyi kimseyle düz metin olarak paylaşmayın.

| Ayar | Açıklama |
|---|---|
| `SAP_ODATA_METADATA_URL` | SAP sistem adresi (`sap-client` dahil) |
| `SAP_USER`, `SAP_PASSWORD` | **Kendi** SAP kullanıcınız. SAP'deki yazmalar ve log bu kullanıcı adına düşer |
| `SAP_TLS_CERT_FILE`, `SAP_TLS_SERVERNAME` | SAP sertifikası güvenilir bir CA'dan değilse: sunucu sertifikasının PEM dosyası ve sunucu adı |

## Çalıştırma

```powershell
npm run dev
```

Tarayıcıda **http://127.0.0.1:5174/** adresini açın.

- `theia/` altındaki kaynakları değiştirdikten sonra `npm run build:theia` çalıştırın ve sayfayı yenileyin.
- `server/` değişikliklerinden sonra sunucuyu yeniden başlatın.
- Testler: `npm test`

Mikrofon (sesle yazma) tarayıcı kuralı gereği sadece `127.0.0.1`/`localhost` ya da **https** üzerinden çalışır.

## Klasörler

| Klasör | İçerik |
|---|---|
| `src/` | monX Coder ekranları (React): ana düzen, SE11 görünümleri, SAP arama |
| `server/` | Theia sunucusuna bağlı API: SAP ADT okuma, sözdizimi kontrolü, monX beyin relay, çalışma kopyaları |
| `theia/` | Theia uygulaması ve monX eklentileri (`monx-ai`, `monx-sap`, `monx-auth`, `monx-agents`) |
| `docs/` | Mimari notlar, servis sözleşmeleri ve SAP tarafı ABAP ekleri |
