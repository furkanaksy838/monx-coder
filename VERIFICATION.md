# Doğrulama — 19 Ekim 2026

Proje yalnız `monx-developer-ui` içinde sıfırdan geliştirildi. Başka projeye taşınmadı veya birleştirilmedi.

## Otomatik kontroller

- Vitest: **32 test başarılı**, 8 dosya. Önceki kontrollerin yanında ADT sınıf ana kaynağı ve iki Theia bağlantısının sanal SAP dosyaları için kontroller var.
- TypeScript ve Vite üretim derlemesi başarılı. Monaco paketi için boyut uyarısı var; hata yok.
- Derlenmiş yerel sunucu: ana sayfa HTTP 200, `/api/monx/status` gerçek yetenek listesini döndürdü.
- `.env.local` ve gerçekten mevcut geçici `server/.data` dosyasının HTTP erişimi 403 ile engellendi; test dosyası kaldırıldı.
- Teslim paketinde özel ayarlar, çalışma kayıtları, bağımlılıklar ve önbellek yoktur.

## Gerçek Theia F0 — bu değişiklikte doğrulananlar

- Eclipse Theia **1.76.0** browser ve backend derlemesi: 0 hata. Uzantıların TypeScript kontrolü başarılı.
- Beş native Theia uzantısı derlenir: monx-auth, monx-sap, monx-ai, monx-agents, monx-branding.
- Üretilen ürün modüllerinde terminal, process, task, debug, git/scm ve VS Code eklenti sunucusu yok. Geçişli process modülleri de jeneratörde filtrelenir; disk dosya servisi, disk arama ve indirme backend modülleri MONX sanal dosya sistemiyle değiştirilir.
- Gerçek Theia `127.0.0.1:3000` üzerinde başlatıldı. `/api/monx/runtime` HTTP 200; framework Eclipse Theia, sürüm 1.76.0, beş uzantı, chat Theia AI, productionReady false, sapWrites false.
- `theia/scripts/verify-runtime.mjs` Theia'nın bağlantı çerezi ve gerçek WebSocket/RPC taşımasını kullanarak iki farklı bağlantı oluşturdu. Bağlantı kimlikleri farklı; ilk bağlantının aradığı nesneyi ikinci bağlantı açamadı.
- RPC ile gerçek SAP `Z*` program araması: 40 sonuç. Bir programın gerçek ana kaynağı okundu. İlk bağlantının `monx://workspace` snapshot'ı ikinci bağlantıda bulunamadı; `file://` disk isteği reddedildi.
- Theia AI backend'inde model kaydedildi; Theia model RPC'si üzerinden gerçek kısa NVIDIA yanıtı alındı. Bu testte SAP kaynağı modele gönderilmedi. Anahtar ve uç nokta test çıktısına/frontende verilmedi.
- Bu, iki kimliği doğrulanmış üretim kullanıcısının bütün API yetkilerini sınayan test değildir. Yerel çalışma kopyası servisi tek geliştirici içindir; Entra, kullanıcı başına SAP oturumu, MONX API kalıcılığı ve kapasite kontrolleri açık.
- Fiori ürün kabuğunda gerçek Theia editör ve sohbet alanları yerleştirildi (`docs/SCREEN-HOST.md`). Önceki tarayıcı gözleminde bu alanlar açıldı; native sohbetten diff/onay akışı henüz doğrulanmadı. Eski referans preview görselleri Theia kanıtı olarak kullanılmaz.
- Yüklemede kalma düzeltmesi: `initializeLayout` içinde durum çubuğunu beklemek, aynı durum çubuğunun beklediği `initialized_layout` aşamasını kilitliyordu. Bu bekleme kaldırıldı. Sanal çalışma alanının boş/normalize kök URI değerleri de kabul edilir; host disk URI'si reddedilir.
- Başlatıcıdaki 20 saniyelik sınır bu bilgisayarda ölçülen yaklaşık 25 saniyelik soğuk başlangıcı kesiyordu. Sınır 120 saniyeye çıkarıldı; sunucular gizli arka plan süreciyle yeniden başlatıldı. 3000 ve 5174 dinliyor. 5174 ana sayfa HTTP 200 ve gerçek Theia bundle'ı; referans Vite girişi yok.
- Son yeniden başlatmadan sonra frontend kayıtları `initialized_layout` → `ready` geçişini ve yükleme göstergesinin kaldırılmasını gösterdi. RPC regresyonunda sanal çalışma alanı başlangıcı, SAP araması (40 sonuç), kaynak okuma, bağlantı ayrımı ve gerçek AI yanıtı başarılı. Son görsel tekrar kontrolü tarayıcı aracının hata sekmesine erişim politikası nedeniyle yapılamadı; etkileşimli sohbet/diff kontrolü açık kalır.

## Önceki bağımsız Vite ekranında yapılan tarayıcı kontrolleri

- Beş sol menü bölümü ayrı başlık, liste ve oluşturma alanları açıyor.
- Projeler FS/TS, Fiori namespace/BSP, yetenekler tetiklenme/PFCG/aksiyon alanlarıyla doğrulandı.
- Dosya oluşturma, yol denetimi, Monaco düzenleme, kaydetme/yeniden açma kontrol edildi.
- Gerçek NVIDIA isteğiyle Python önerisi üretildi, Monaco diff ekranında incelendi, çalışma kopyasına uygulandı ve yerel sunucuya kaydedildi.
- Yeniden bağlantı denemesinde NVIDIA kod önerisi HTTP 200 döndü. Açılıştaki bağlantı kontrolü de gerçek model yanıtıyla AI bağlantısını doğruladı.
- Kullanıcının sağladığı `BestPractice.crt`, bağlantıya özel güven kaynağı, doğrulanan `BestPractice` kimliği ve birebir sertifika parmak iziyle kullanıldı. Doğrudan SAP isteği ve yerel `/api/monx/sap/metadata` HTTP 200 döndü. Gerçek entity `YMINRA_DATA_HANDLERSet`; anahtarlar Action/Data, alanlar Action/Data/Message/Rc/Result.
- Vite'ın değişken genişletmesinin `$metadata` bölümünü silmesi düzeltildi. Sunucu ayarları literal okunuyor; parola `$` karakteri de korunuyor.
- Gerçek SAP ADT discovery HTTP 200 döndü; arama ve program/sınıf servisleri keşfedildi. `Z*` + `PROG/P` sorgusu ilk 40 gerçek programı getirdi; liste tarayıcıda doğrulandı. `Z_DENEME` programının metadata içindeki ana kaynak bağlantısından 953 karakterlik gerçek ABAP kaynak kodu yerel API'ye alındı; SAP'ye yazma yapılmadı. Kullanıcı seçimi için arayüz program listesinde bırakıldı.
- İlk ekran doğrudan SAP Gezgini, ABAP editörü ve monX Coder; açık Fiori teması korunur. Üst çubuk ve bağlantı paneli gerçek sağlayıcı sonucunu ve son kontrol zamanını gösterir.
- Kaydedilmiş çalışma kopyasını yeniden açmak kaydedilmemiş değişiklik olarak işaretlenmez. Aynı editör değeri gereksiz değişiklik üretmez.
- Doğrulama sonuçları yerel/sunucu tekrarlarından arındırılır.
- Hazır HR veya satınalma ajanı eklenmedi. Kontrol için genel bir “Yeni ajan” taslağı oluşturuldu; teslim ZIP'inde kullanıcı kayıtları yoktur.

## Açık kalan entegrasyonlar

- SAP metadata, ADT okuma, OData list_objects/read_enho ve write_enho girdi sözleşmesi incelendi. SAP'ye yazma yapılmadı. write_enho yalnız enhancement öğesi içindir; report programını kaydetme yerine kullanılamaz.
- ADT program/Include/sınıf/arayüz ana kaynak okuması bağlıdır. İzole Python testi, ABAP Unit/ATC, canlı BSP listesi/dağıtımı ve ADT kaynak yazma bağlı değildir. Test düğmesi kapalıdır; sürüm işlemi yalnız yerel kaynak snapshot'ı oluşturur.
- Bu projedeki gerçek Theia temeli kuruldu. Hasan'ın akış tasarım modeliyle uçtan uca entegrasyon henüz test edilmedi. DTO, servis ve editör slotları README ve docs/ altında belgelenmiştir. Belgedeki tam F0 ve üretim mimarisinin durumu `docs/mert-architecture.md` içindedir.
