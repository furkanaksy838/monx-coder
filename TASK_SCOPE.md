# Proje sınırı

Bu proje bu konuşmada sıfırdan oluşturuldu. Bütün kaynak, bağımlılık, yerel servis ve teslim dosyaları yalnız bu `monx-developer-ui` klasörüne aittir. Diğer Monotis projeleriyle birleştirilmez, onların kaynak dosyaları değiştirilmez veya bu projenin yerine kullanılmaz. Kullanıcının 19 Ekim 2026 talebiyle `OneDrive\Desktop\monx-developer-ui` konumuna taşındı; buradan başka klasöre taşınmaz.

Amaç: Mert'in 19 Ekim 2026 tarihli “MONX Developer Ekranı: Mimari ve Tasarım” belgesini temel alan gerçek Eclipse Theia ürünü. Kullanıcının VexCoder işlev referansları ve Fiori görünümü korunur. Hasan'ın akış tasarım ekranına servis/DTO sınırından bağlanır. Öncelik Theia F0 temelidir; mevcut Vite ekranı bu geçişin referansıdır, gerçek Theia olarak sunulmaz.

Theia uygulaması bu projenin `theia/` alt klasöründedir. Sürüm 1.76.0'a sabitlenir. Terminal, process, task, debug, git/scm ve VS Code eklenti sunucusu ürün paketlerine eklenmez. Hedef; beş MONX uzantısı, Theia AI, `monx://` sanal dosyalar ve bağlantı kapsamlı kullanıcı servisleridir. Tamamlanma kanıtları ve açık farklar `docs/mert-architecture.md` içinde tutulur.

Belge SAP geliştirme yazmaları için ADT ister. Kullanıcı daha sonra OData `write_enho` kullanılmasını açıkça istedi; bu sonraki talep ayrı bir geliştirme kararıdır. 19 Ekim 2026 kararı: SAP'ye yazma ADT ile yapılmayacak; yazma OData üzerinden, kullanıcının Fiori girişindeki SAP oturumu ve yetkileriyle yapılacak. ADT yalnız okuma (arama, kaynak açma) için kalır. Theia kurulumunun tamamlanması SAP'ye yazmanın hazır olduğu anlamına gelmez. Üretim Entra/MONX API/AI Gateway, kullanıcı izolasyonu ve kapasite testleri yerel prototip bağlantılarıyla tamamlanmış sayılmaz.

Canlı bağlantı sırları `.env.local` dosyasındadır; kaynak ZIP'ine, frontend derlemesine ve loglara dahil edilmez. Yerel kayıtlar `server/.data` altındadır; dağıtım paketine dahil edilmez.

Son ekran kararı: Theia, kullanıcının verdiği Fiori MONX Developer ekranının içinde çalışır. Ortada gerçek Theia editörü/diff, sağda native Theia AI sohbeti bulunur. Ana geliştirme adresi 5174 gerçek Theia'ya gider; bağımsız arayüz yalnız 5175 referansıdır.

Minra bağlantısı (19 Ekim 2026): sağ paneldeki varsayılan MONX ajanı SAP `/sap/bc/ymonx` relay'i üzerinden Azure `ca-minra-api`'ye gider (`server/minra.ts`); SAP okumaları kullanıcının oturumunda çalışır. NVIDIA ajanı `MONX Yerel` adıyla kalır. Minra program taslakları yalnız kullanıcının Kaydet onayı ve transport ile `/v1/dev/approve`'a gider; bu `dev.build` (SAP rolü YMONX_DEV) ister ve bu tarihte FA-0021'de yoktur. Geliştirme ortamında relay `.env.local` SAP hesabıyla çağrılır; kullanıcı başına SAP oturumu Fiori/Entra girişi bağlanınca gelir.
