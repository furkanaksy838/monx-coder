# Tasarım ekranı → Developer sözleşmesi (v1)

```typescript
interface WorkflowDefinition {
  schemaVersion: 1;
  id: string;               // Tasarım ekranındaki akış kimliği
  name: string;             // Kullanıcı tarafından verilen ad
  description?: string;
  nodes: {
    id: string;             // Akış içinde benzersiz
    type: 'start' | 'sap-read' | 'agent' | 'decision' |
          'approval' | 'report' | 'notification' | 'end';
    label: string;
    config?: Record<string, unknown>;
  }[];
  edges: { source: string; target: string; label?: string }[];
}
```

Kurallar: tek `start`, en az bir `end`, benzersiz blok kimlikleri, var olan iki farklı düğüme bağlantı. En fazla 200 blok/1000 bağlantı. Bu kontroller bir yürütme motoru veya grafın tüm iş kuralları için doğrulama değildir. Döngü, karar koşulu, erişilebilirlik ve iş mantığı backend/tasarım motorunda doğrulanmalıdır.

`config` yalnız JSON iş tanımı ve mantıksal kaynak kimlikleri içermeli. Parola, SAP bileti, sağlayıcı anahtarı veya gizli değer içermemeli. Koda otomatik yapıştırılmaz ve çalıştırılmaz. Akış kaynakları, model için güvenilmeyen bağlam olarak backend'de ele alınmalıdır.

Doğrudan React bağlantısı: `initialWorkflow`. HTTP'ye veya tarayıcıya yayılan `postMessage` dinleyicisi eklenmedi; ana uygulama kendi doğrulanmış yönlendirme/oturum akışını kullanır. Başka akış açılırken bileşene `key={workflow.id}` verilmelidir. Kaydedilmiş kaynak varsa `initialWorkspace` kullanın; flow'dan her açışta yeniden iskelet üretip kullanıcının kodunu kaybetmeyin.

Standart çıktılar: `agent.py`, `monx.agent.yaml`, `README.md`, `tests/README.md`, `workflow.json`, `resources/flow-template.md`. İşe özel tablo/aksiyon/HR metni eklenmez. Manifest `name` ve `owner` alanları kullanıcı/backend tarafından doldurulmalıdır; izin listeleri boş başlar.
