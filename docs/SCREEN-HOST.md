# Fiori ekranı içinde gerçek Theia

Kullanıcının istediği ekran, paylaşılan monX Developer ekranıdır. Ayrı bir standart IDE kabuğu veya iframe eklenmez. Fiori görünümü Theia uygulamasının ürün kabuğudur.

| Ekran alanı | İçeride çalışan bileşen |
| --- | --- |
| Üst başlık, sol MONX menüsü | Mevcut Fiori React/UI5 bileşenleri |
| Sol SAP Gezgini | MONX görünümü; gerçek ADT çağrıları Theia WebSocket RPC üzerinden |
| Orta Kod / Değişiklikler alanı | Theia MonacoEditorProvider ile oluşturulan kod ve diff editörleri |
| Sağ MONX AI paneli | Native Theia ChatViewWidget; Lumino attach/detach yaşam döngüsüyle mevcut panelin içine yerleşir |
| Alt günlük / sorunlar | Mevcut Fiori görünümü; SAP yazma ve ATC tamamlanmış sayılmaz |

`MonxApplicationShell`, Theia'nın kendi ana panelini ve durum çubuğunu ürün yerleşimine alır. Native sohbet katkısı ayrıca dışarıda bir sağ kenar paneli açmaz. “monX Coder” menüsü Hasan'ın yönetim uygulamasında bu ürünü açacak; o uygulamanın kaynakları bu projeye alınmaz.

5174 ana geliştirme adresi artık bağımsız Monaco demosunu sunmaz. Aynı origin'de Theia frontend/API/WebSocket taşımasını 3000 portuna iletir. `npm run dev`, bu projeye ait sunucuları başlatır veya proje parmak izi aynı olan çalışan sunucuları kullanır. Parmak izi uyuşmayan uygulama durdurulmaz veya kullanılmaz.

Eski bağımsız arayüz yalnız `npm run dev:reference` ile 5175 portunda açılır. Bu referansın görselleri Theia'nın doğrulama kanıtı değildir.
