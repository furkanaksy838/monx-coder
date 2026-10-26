# Mert belgesiyle uyum ve F0 kapsamı

Kaynak: kullanıcı tarafından paylaşılan **MONX Developer Ekranı: Mimari ve Tasarım**, 19 Ekim 2026, @Mert. Aşağıdaki tablo hedef mimari ile mevcut yerel çalışmayı ayırır. Bir paketin kurulması, o paketin bütün ürün gereksinimlerinin tamamlandığı anlamına gelmez.

| Belgede istenen | Yerel çalışmada durum / tamamlanma ölçütü |
| --- | --- |
| Kendi tarayıcı Theia ürünümüz, sabit sürüm | `theia/package.json`, 1.76.0. Gerçek derleme ve backend başlatma başarılı. Tarayıcı otomasyonu sekmeye bağlanamadı; görsel doğrulama açık. |
| Terminal, process, task, debug, git/scm, plugin-ext ürün dışında | Ürün jeneratörü geçişli process modüllerini de çıkarır. Üretilen modüller denetlendi, `lib/product-modules.json` oluşur. npm geliştirme ağacındaki kaynak bağımlılıkları ürünün etkin modülleriyle aynı şey değildir. |
| Theia AI sohbeti ve OpenAI uyumlu gateway | Native Theia AI paketleri, beş ajan ve diff önerisi aracı bağlandı. Gerçek Theia model RPC'sinden NVIDIA yanıtı alındı. Üretim gateway ve sohbetin tarayıcıda etkileşimli doğrulaması açık. |
| monx-auth, monx-sap, monx-ai, monx-agents, monx-branding | Beş ayrı native Theia uzantısı kurulup derlendi. İlk işlevler bağlandı; her uzantının belgedeki tüm ürün işlevleri tamamlanmış değildir. Bağımsız @monx/adt-client, @monx/tools ve @monx/agent-manifest paketlerine ayırma açık. |
| monx:// sağlayıcısı; kullanıcıya konteyner diski yok | Gerçek bağlantı kapsamlı, salt okunur SAP FileSystemProvider. Genel disk/indirme/arama backend modülleri çıkarıldı. file:// isteği ve başka bağlantının SAP snapshot'ı gerçek RPC'de reddedildi. Çalışma kopyası MONX API'ye henüz taşınmadı. |
| ConnectionContainerModule, Entra / SAP bileti | Bağlantı kapsamı gerçek, iki bağlantının kimlikleri ve SAP arama izinleri ayrı doğrulandı. Geliştirme kimliği kullanılır; Entra ve SAP bileti yok. Bu, iki gerçek kullanıcıyla üretim izolasyon testinin yerine geçmez. |
| Tarayıcı–backend Theia WebSocket RPC | SAP arama/açma, sanal dosyalar, bağlantı bağlamı ve native AI model çağrısı gerçek Theia RPC'sinde. Yerel çalışma kopyası/kayıt/sürüm adaptörü halen HTTP üzerinden; dönüşüm açık. |
| MONX API / Cosmos / Blob kalıcılığı | Mevcut yerel server/.data geliştirme deposu geçici adaptördür. Üretim servisine bağlanma açık. |
| Kullanıcının kendi SAP oturumuyla ADT | Gerçek ADT discovery, nesne arama ve kaynak okuma mevcut. Yerel geliştirme SAP kimliği kullanılır; kullanıcı başına SAP oturumu henüz yok. |
| SAP kod kaydı ADT kilidi + transport + onay | Kısmen. Kullanıcı kararıyla (19 Ekim 2026) yazma ADT ile değil OData ile yapılır. HOOK_IMPL enhancement'lar `read_enho` ile açılır, kullanıcı onayı ve transport ile `write_enho` üzerinden yazılır; yazmadan önce SAP kaynağı yeniden okunup açılış hash'iyle karşılaştırılır. Arayüz okuma yoluyla doğrulandı; canlı SAP yazması henüz denenmedi. Report programı yazan OData işlemi handler'da yok (yalnız `read_report`). |
| Model anahtarı / sağlayıcı adresi tarayıcıya inmez | Mevcut NVIDIA anahtarı backend ortamında. NVIDIA adaptörü üretim MONX AI Gateway kurulumu değildir. |
| 2 kullanıcı izolasyonu, 10 oturum bellek, 50 kullanıcı kapasitesi | İki WebSocket bağlantısında SAP snapshot ayrımı kontrol edildi. İki kimliği doğrulanmış kullanıcıyla tüm API yetkileri, 10 oturum bellek ve 50 kullanıcı kapasitesi açık. MCP stdio/uzak sunucu izinlerini üretim politikasıyla sınırlama da açık. |

Yerel Theia derlemesi ilk aşamadır. F0'nın tamamı ancak belgedeki kimlik, izolasyon, sanal dosya sistemi, gateway ve ölçüm kontrolleri sağlandığında tamamlanmış sayılır.
