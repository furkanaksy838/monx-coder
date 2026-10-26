# Developer servisleri

Öncelikli bağlantı `DeveloperServices` prop'udur; HTTP zorunlu değildir. Theia backend RPC aynı imzaları uygulayabilir. `http-services.ts` aşağıdaki **önerilen** ana uygulama sözleşmesini uygular. Standalone başlangıç aynı adaptörü `/api/monx` tabanıyla bu paketteki yerel sunucuya bağlar.

| İşlem | Önerilen uç | Girdi | Çıktı |
|---|---|---|---|
| Kayıt | PUT `/v1/dev/workspaces/:id` | `{workspace, expectedRevision?}` | `{revision: string}` |
| Doğrulama | POST `/v1/dev/validate` | `{workspace}` | `Diagnostic[]` |
| AI kod önerisi | POST `/v1/dev/generate` | `{workspace, prompt, contextPaths}` | `CodeProposal` |
| Deneme testi | POST `/v1/dev/test` | `{workspace}` | `TestResult` |
| Yayın | POST `/v1/dev/publish` | `{workspaceId, expectedRevision, releaseNote, testRunId?, waiverReason?}` | `{version, digest}` |

Türlerin tam alanları `src/contracts.ts` içindedir. Sunucuya yalnız `AbortSignal` hariç DTO gönderilir. Öneri `changes` listesinde her dosya için `path`, `before` (yeni dosyada `null`), `after`, `language` bulunur. `before`, mevcut kaynakla birebir eşleşmezse UI hiçbir dosyayı uygulamaz. Önce tüm değişiklikler doğrulanır; sonra çalışma kopyası atomik değiştirilir. Path mutlak yol, `..` veya `\` içeremez.

Test sonucu: `runId`, negatif olmayan tam sayı `passed/failed/skipped`, `summary`, `diagnostics`. Kod düzenlenince test sonucu geçersizdir. Yayın notu en az 15 karakterdir; başarılı güncel test veya yazılı muafiyet gerekçesi gerekir. Sürüm digest alanı 64 hex karakterli SHA-256 özetidir. Gerçek test kanıtı ile yayınlanan kaynak sürümünü backend bağlamalıdır.

Eşzamanlı kayıtlar için serverRevision/expectedRevision sunucuda zorunlu karşılaştırılır; çakışma HTTP 409. İstemciden gelen workspace.id/rol/client yetki kanıtı değildir. Backend bunları oturumdan ve yetkili kayıttan doğrulamalıdır. Modelin seçtiği sağlayıcı, anahtar veya SAP oturumu UI'ye verilmez.

Yayın, frontend'de yeni yerel kopya üretmez; backend'in değişmez sürümü ve kontrol edilen izin farkını kullanır. Yönetici onayı ve PRD aksiyon onayları burada taklit edilmez. SAP'ye kaynak yazma bu ajan kod ekranının kapsamı dışındadır.

HTTP adaptörü yalnız aynı-origin göreli basePath kabul eder; `credentials: same-origin` kullanır. Üretim entegrasyonunda ana uygulamanın HttpOnly oturum ve CSRF koruması uygulanmalıdır. API anahtarlarını localStorage'a koymayın. İstemci uyarıları güvenlik sınırı değildir.

## Bu pakette çalışan yerel API

`server/api.ts`, geliştirmede Vite üzerinden, derlenmiş uygulamada `server/start.ts` üzerinden sunulur. Temel yol `/api/monx`:

- GET `/status`: sağlayıcı adı ve kullanılabilir işlemler; kimlik bilgisi döndürmez.
- POST `/connections/check`: SAP metadata ve NVIDIA'ya gerçek istek gönderir; her biri için `state` (`connected`, `error`, `unconfigured`), güvenli açıklama ve `checkedAt` döner. Yapılandırılmış bir anahtar tek başına başarılı bağlantı sayılmaz. UI açılışta ve kullanıcı yeniden denediğinde çağırır.
- GET `/workspaces`, PUT `/workspaces/:id`: yerel çalışma kopyaları ve revision kontrollü kayıt.
- POST `/validate`: yerel dosya/manifest/yetenek kontrolleri; Python/ABAP çalıştırmaz.
- POST `/generate`: NVIDIA akış yanıtından gerçek kod önerisi üretir; reasoning içerikleri atılır.
- GET `/sap/metadata`: yapılandırılmış SAP metadata adresini doğrulanmış TLS ve sunucudaki kimlik bilgileriyle okur. Bağlantı başarısızsa gerçek hata döner.
- GET `/sap/search?query=...&type=...`: keşfedilen ADT quickSearch üzerinden ilk 40 nesneyi döndürür. type boş, `PROG/P`, `PROG/I`, `CLAS/OC` veya `INTF/OI` olabilir. GET `/sap/source?uri=...`: yalnız daha önce arama sonucunda verilmiş desteklenen nesnenin ana kaynağını okur, `Workspace` döndürür. Kaynak URI'si metadata'dan alınır; aynı origin ve seçilen nesnenin yolu dışına çıkamaz. SAP'ye yazma/çalıştırma yapılmaz.
- POST `/publish`, GET `/versions/:id`: bu bilgisayardaki değişmez kaynak snapshot'ları ve SHA-256 özetleri. UI bunu “Sürüm oluştur” olarak adlandırır; SAP dağıtımı yapılmaz. Test sandbox'ı olmadığından sürüm oluşturmak yazılı test muafiyeti gerektirir.

Yerel dosyalar `server/.data/` altındadır. `.env.local`, bu dosyalar ve API anahtarları teslim paketinden çıkarılır. Yerel servis loopback ve aynı-origin kontrolü yapar; çok kullanıcılı kimlik doğrulama veya üretim kullanıcı izolasyonu sağlamaz. `/test`, gerçek BSP/ADT dağıtımı ve SAP aksiyon yürütme uygulanmamıştır.

Kullanıcı tarafından sağlanan SAP sertifikası için yalnız sunucuda `SAP_TLS_CERT_FILE` ve `SAP_TLS_SERVERNAME` birlikte yapılandırılabilir. Bu mod sertifika zinciri doğrulamasını korur, beklenen kimliği doğrular ve sunulan sertifikanın parmak izini verilen dosyayla birebir karşılaştırır. Global TLS veya işletim sistemi güven ayarları değiştirilmez. `.env` sunucu değerleri literal okunur; `$metadata` değişken sanılarak silinmez.
