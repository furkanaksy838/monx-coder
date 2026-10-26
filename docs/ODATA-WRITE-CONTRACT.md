# Mevcut canlı OData sözleşmesi — 19 Ekim 2026

Salt okunur SAP ADT incelemesiyle doğrulandı:

- Servis: `YMINRA_DATA_HANDLER_SRV`, entity set: `YMINRA_DATA_HANDLERSet`.
- Uygulama sınıfı: `YCL_YMINRA_DATA_HANDLE_DPC_EXT`, metot: `YMINRA_DATA_HAND_CREATE_ENTITY`.
- CREATE_ENTITY, gelen `Action` ve `Data` alanlarını `YMINRA_DATA_HANDLER` fonksiyonuna aktarır. Sonuç alanları `Rc`, `Message`, `Result`; işlem sonunda Gateway commit çağrısı vardır.
- `Data`, aksiyona özgü veriyi taşıyan JSON **string** alanıdır; normal bir nested JSON nesnesi değildir.
- `read_report` girdisi `{ "object_name": "PROGRAM_ADI" }`; sonuç `name`, `type`, `subc`, `source` alanlarını içerir.
- İncelenen aktif fonksiyonda `write_report`, `update_report`, `modify_report`, `write_source` veya program kaynak kodunu INSERT REPORT ile değiştiren bir dal bulunmadı. Bilinmeyen Action, `Rc=99` ile reddedilir.
- DDIC `create_*`/`modify_*` işlemleri ve enhancement `write_enho`/`create_enho`/`delete_enho` işlemleri vardır. Bunlar mevcut bir ABAP programının tamamını kaydetmenin eşdeğeri değildir.

Dolayısıyla mevcut adresin genel yazma yeteneği, program kaynak yazma sözleşmesini kanıtlamaz. Gerçek program kaydı ya standart ADT kaynak düzenleme akışından yapılmalı ya da OData'ya açık bir program kaynak yazma aksiyonu eklenmelidir. Başka bir Action sözleşmesi mevcutsa uygulama ona bağlanabilir.

Program kaynak yazma için hedef kimliği sunucudaki import kaydından doğrulanmalı, açıldığından beri değişen kaynak reddedilmeli, SAP oturumu/CSRF ve kilit/transport kuralları korunmalı, kayıt sonrası SAP'den yeniden okunarak doğrulanmalıdır. Kaydetme ile aktif çalışma zamanı sürümüne geçirme birbirinden ayrı sonuçlar olarak gösterilmelidir.

Bu inceleme SAP'de hiçbir kaynak değiştirmedi. Okunan servis kaynakları yalnız yerel, teslim dışında tutulan `server/.data/inspection/` altındadır.
