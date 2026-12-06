# TÜBİTAK Lise AI Eğitim Platformu — Claude Code Geliştirme Yol Haritası

> **Proje:** TUBITAK · Öğretmen Denetimli, Çoklu Pedagojik Persona ve Uyarlanabilir AI Destekli Öğrenme Platformu  
> **Hedef kitle:** Türkiye'de **9–12. sınıf (lise)** öğrencileri ve ders öğretmenleri  
> **Belgenin görevi:** Mevcut çalışan projeyi aşama aşama geliştirmek için Claude Code'a verilecek **uygulanabilir ana talimat**  
> **Önemli:** Bu belge *uygulama talimatıdır*; hiçbir aşamanın tamamlandığını iddia etmez.

---

## 0. Claude Code'a temel talimatlar — HER AŞAMADAN ÖNCE OKU

Sen bu projenin uygulayıcı yazılım geliştirme ajanısın. Proje dizini `~/Developer/TUBITAK`.

### Mevcut durum — değiştirmeden önce doğrula

Daha önceki çalışmaların raporlarına göre projede şu parçalar bulunuyor:

- **Next.js / TypeScript** uygulaması, Vercel'de canlı; GitHub `main` dalına push yapıldığında production deployment otomatik başlıyor.
- **Drizzle + PostgreSQL**; geliştirmede yerel Postgres, production'da Frankfurt bölgesindeki **Neon**.
- **Better Auth**, admin / öğretmen / öğrenci rolleri ve sınıf/kayıt yapıları (detayları koddan doğrula).
- Claude ile konuşma; OpenAI STT/TTS; Türkçe sesli etkileşim.
- Python/Raspberry Pi donanım istemcisi (`raspberry-pi/`) ve MacBook masaüstü simülatörü.
- Fiziksel/masaüstü robot için `happy`, `neutral`, `angry` ifadeleri ve cihaz token'ıyla haberleşen robot API'leri.
- Admin robot yönetimi (`/admin/robotlar`), konuşma geçmişi, heartbeat; Vercel adresi `https://masiai.vercel.app` (eski `tubitak-one.vercel.app` buraya yönlendirir).

**Bu özet sadece yön göstericidir.** Gerçek source of truth: mevcut repo, şema, route'lar, testler ve `DEPLOYMENT.md`. Mevcut özellikleri varsayma; incele. Ödev sistemi varsa genişlet; yoksa ilgili aşamada gerekli en küçük ödev sistemini tasarla.

### Değiştirilemez mühendislik ve güvenlik kuralları

1. **Bir seferde tek aşama** uygula. Kullanıcı açıkça hangi aşamayı istediğini söylemedikçe **kodlama başlatma**; önce repo analizi ve aşama planını sun.
2. `main` dalında doğrudan geliştirme yapma. Özellik dalı aç (`feature/web-robot`, `feature/persona-management` vb.). `main`e push = production deploy olabileceğinden **açık onay olmadan merge/push/deploy yok**.
3. **Production Neon'a migration/seed/veri yazma**; üretim secrets, URL, admin ve öğrenci verilerini değiştirme. Geliştirme ve test için **yerel DB veya izole Neon preview branch** kullan. Migration dosyasını üretmek production'a uygulamak değildir.
4. API anahtarı/robot token'ı/DB bağlantısı öğrenci tarayıcısına, loglara, Git'e, dökümana ve Claude sohbetine yazılmaz. `.env.local` ve `raspberry-pi/.env` korunur.
5. **Ücretli Claude/OpenAI çağrısı yapma**; mock/fake provider ve sentetik veri ile otomatik test et. Gerçek bir ücretli test için önce kullanıcıdan açık izin al; bir testten sonra dur.
6. Mevcut Raspberry Pi istemcisini, `/api/robot/*` sözleşmelerini, desktop simülatörünü ve production admin akışını bozma. Yeniden kullanılabilir konuşma servislerini ortaklaştır ama cihaz kimlik doğrulamasını öğrenci oturumuyla karıştırma.
7. Öğrenci verilerinde **en az yetki, asgari veri, açık erişim sınırları, saklama/silme ve denetim izi** esas olsun. Reşit olmayan öğrenciler için gerekli okul/veli/öğrenci bilgilendirmesi ve izin süreçlerini ilgili hukuk ve kurum görevlileriyle değerlendir; teknik uygulamayı bu mekanizmaları destekleyecek şekilde tasarla. Türkiye KVKK yükümlülüklerini “otomatik uyum sağlandı” diye ilan etme.
8. Her değişiklikten önce mevcut auth, rol/ownership kontrolü, sınıf ilişkileri ve veri tabanı şemasını incele. Bir öğretmen **başka öğretmenin sınıfına**, bir öğrenci **başka öğrencinin konuşmasına**, misafir kullanıcı **özel ses/görüntü dosyasına** erişememeli.
9. Lise düzeyine uygun, saygılı, yaşa uygun tasarım kullan. Gereksiz çocukça dil kullanma. Yüksek riskli otomatik kararlar (not vermek, öğrenci etiketlemek, disiplin kararı) AI'ya bırakılmaz.
10. Her aşama sonunda: yapılanlar, değişen dosyalar, migration, testler, riskler, demo yolu, maliyet/limit etkisi ve **bir sonraki aşama önerisi** sun. Sonraki aşamaya otomatik geçme.

### Aşama teslim standardı (Definition of Done)

- İşlevler demo kullanıcıları ve **sentetik öğrenci verisi** ile çalışır.
- Yetki/erişim testleri, uç senaryoları ve en az 1 pozitif + 1 negatif E2E akışı vardır.
- Typecheck, lint, ilgili backend/frontend/Python testleri ve build başarılıdır.
- Veri modelindeki değişikliklerin Drizzle migration'ları ve geri dönüş/rollout notları yazılır.
- Mevcut fiziksel robot API'sine regresyon testi yapılır.
- Gerekli ortam değişkenleri `.env.example` içinde **placeholder** olarak belgelenir; gizli değerler yoktur.
- Production deploy yoktur; kullanıcı açıkça onay vermedikçe `main`e merge/push yoktur.

---

## 1. Ürün vizyonu ve temel ilkeler

**Ürün vaadi:** Öğretmen; ders/ödev için farklı **pedagojik stratejili AI persona** seçer veya oluşturur. Öğrenci web üzerinden metin, ses veya izin verilen görsellerle bu persona ile etkileşir; fiziksel robot aynı backend üzerinden çalışır. Öğretmen etkileşimleri, öğrenci ilerlemesini ve yardım stratejilerini izler. İleride öğrenci başarı verisi ve kontrollü agentic destek eklenir.

**Önemli kavramsal ayrım:**

- **Karakter / avatar:** Görünüm, isim, ses, üç yüz ifadesi (`happy`, `neutral`, `angry`).
- **Pedagojik strateji:** Sokratik sorgulama, adım adım öğretme, hata analizi, bilimsel keşif, sınav odaklı tekrar, yazma/argümantasyon vb.
- **Ödev politikası:** Kaç ipucu verilir, doğrudan çözüm izinli mi, hangi materyal kullanılabilir, hangi ders/sınıf için çalışır.
- **Öğrenciye uyarlama:** Öğretmenin izin verdiği ölçme verilerine ve öğretim hedeflerine dayanan **şeffaf** yardım seçimi; öğrenciyi kalıcı seviyelere etiketleme yok.

Bu dört bileşeni ayrı veri alanları/servisler olarak tasarla; persona ismi ve avatarı öğretim yöntemiyle zorunlu olarak eşleşmesin.

**Başlangıç kapsamı:** 9–12. sınıf; özellikle matematik/fizik/kimya/biyoloji, Türk dili ve edebiyatı ve tarih gibi lise derslerine uygun esnek yapı. Kurumun gerçek ders/ödev şemasını incele; örnek olarak matematiği kullan.

---

## 2. Geliştirme sırası — yol haritası

| Aşama | Amaç | Bağımlılık | Çıktı | Production riski |
|---|---|---|---|---|
| **0** | Repo analizi, veri ve yetki planı | Yok | Mimari/şema/UI önerisi, görev listesi | Yok; salt-okuma |
| **1** | Vercel'de **web robot** arayüzü | 0 | Web mikrofonu, ses, 3 yüz, metin etkileşimi | Orta |
| **2** | Hazır persona havuzu ve öğretmen persona editörü | 0–1 | Persona CRUD, sürümleme, önizleme | Orta |
| **3** | Ödeve persona atama ve yardım politikası | 2 | Persona-ödev bağlama, öğrenci yetkileri | Orta |
| **4** | Öğretmen etkileşim dashboard'u | 1–3 | Öğrenci/ödev/persona filtreleri, analitik | Yüksek: kişisel veri |
| **5** | Öğrencinin **resim yüklemesi** | 1–3 | Özel görsel depolama, multimodal destek | Yüksek: dosya güvenliği |
| **6** | Öğretmenin **Excel başarı verisi** yüklemesi | 3–4 | Import + onay + ölçme kaydı + opt-in bağlam | Yüksek: başarı verisi |
| **7** | Öğretmene gelişmiş kontrol + öğrenme araçları | 2–6 | Kaynak/RAG, müdahale, teach-back, mini quiz | Orta–yüksek |
| **8** | Denetimli **agentic AI**, bilimsel değerlendirme | 1–7 | İzinli araç kullanımı, şeffaf uyarlama, pilot | En yüksek |

Her aşama ayrı feature branch ve inceleme/merge kapısı olarak yürütülmelidir. Aşama 4 ile 5 paralel planlanabilir; ortak auth/depoma gereksinimleri uzlaştırılmalıdır.

---

## AŞAMA 0 — Repo analizi ve uygulama sözleşmesi

**Görev:** `~/Developer/TUBITAK` içinde hiçbir dosyayı değiştirmeden kod tabanını incele.

Kontrol et:

- Mevcut Next.js app router, auth/role middleware, server action, route handlers, Drizzle schema/migration.
- Sınıf, öğretmen, öğrenci, varsa ödev veri modeli ve yetkileri.
- Konuşma motoru: STT → LLM → TTS, mevcut conversation/memory mantığı, hangi servisler robot token'ına bağlı.
- Web tarayıcısı için oturum-auth API tasarımının nasıl paylaşılacağı; özel audio erişimi.
- Frontend tasarım sistemi, komponentler, form/validation, localization ve erişilebilirlik.
- Mevcut test altyapısı, rate limit ve dağıtım akışı.

**Teslim:**

1. Gerçek klasör yollarıyla kısa mimari harita.
2. Mevcut DB tabloları ve önerilen ilişkiler.
3. Risk/kısıt/eksik bileşen listesi.
4. Aşama 1 için dosya bazlı plan.
5. Her aşama için öngörülen migration ve API etkileri.

**Kabul ölçütü:** Kod değiştirilmeden uygulanabilir plan; mevcut yolların/özelliklerin yanlış varsayılmaması; kullanıcıdan Aşama 1 onayı istenmesi.

---

## AŞAMA 1 — Vercel üzerinden kullanılabilen web robot

**Hedef:** VS Code açmadan; öğretmen ve yetkili öğrenci tarayıcıda robotu kullanabilsin. Fiziksel robotla **aynı AI işlem hattı**, farklı kimlik doğrulama.

### İşlevler

- Uygulamanın mevcut route yapısına uygun öğrenci robot sayfası (ör. `/ogrenci/robot`); uygun, erişim kontrollü bir `/robot` yönlendirmesi olabilir. **Gerçek route'u kod yapısına göre seç.**
- Konuşma durumları: `hazır → dinliyor → düşünüyor → konuşuyor → hazır`.
- **Mikrofonla konuş** düğmesi ve klavye erişimi; tarayıcı mikrofon izni, iptal, hata, sessizlik kontrolü.
- **Metin yazarak konuşma** (mikrofon erişimi olmayan öğrenciler için).
- Happy / Neutral / Angry animasyonu; persona avatar desteğine uygun temel komponent.
- Sesli yanıtın tarayıcıdan çalınması, konuşma metni/transkriptin gösterilmesi, tekrar dinleme.
- Mobil uyum, düşük bant genişliği durumunda metin moduna geçiş.
- Mikrofonun ham verisini doğrudan istemci tarafındaki OpenAI/Anthropic API'ye **gönderme**; backend üzerinden çalış.

### Mimari ve güvenlik

- Öğrenci/tarayıcı işlemleri **Better Auth oturumu** ile yetkilendirilmeli; `ROBOT_DEVICE_TOKEN` asla tarayıcıya verilmemeli.
- Ortak conversation orchestration katmanını device-auth ve session-auth adaptörleriyle paylaş; mevcut `POST /api/robot/talk` bozulmasın.
- Tarayıcının ürettiği ses biçimi (ör. `webm/opus`) ile mevcut WAV sözleşmesinin uyumunu doğrula. Güvenli dönüştürme ya da ayrı medya endpoint'i tasarla; tahmini format varsayma.
- Vercel request size/timeout kısıtlarını **güncel resmî dokümantasyondan** doğrula. İlk sürümde kısa push-to-talk; gerçek zamanlı duplex streaming sonraya.
- Özel audio dosyalarını yetki kontrollü erişimle ver; upload/response ve oturum sahipliği testleri yaz.
- Öğrenci veya personanın kullanım hakkı ve rate limit'i (sınıf/ödev bazlı) doğrulanmalı; tarayıcıdan sunulan `studentId` alanına güvenme.

### Kabul testleri

- Öğrenci kendi hesabıyla mikrofon, metin, yüz, ses akışını mock provider ile tamamlar.
- İzinsiz kullanıcı, başka öğrenciye ait konuşmayı veya sesi açamaz.
- Fiziksel Raspberry Pi API'si, heartbeat ve Python testleri aynı şekilde geçer.
- `muted`, `mic denied`, sessizlik, ağ kesilmesi, uzun/kötü formatlı kayıt durumları düzgün görünür.
- Öğretmen önizlemesi canlı öğrenci verisine yazmadan çalışabilir.

**Aşama tesliminde ayrıca:** `/robot` veya seçilen route için ekran görüntüsü + kısa ücretsiz demo adımları; otomatik canlı deploy yok.

---

## AŞAMA 2 — Persona havuzu ve öğretmen persona oluşturucu

**Hedef:** Öğretmen hazır öğretim yöntemlerinden seçim yapabilsin ve sınıfına özel persona oluşturabilsin.

### Hazır persona havuzu (lise için)

| Persona (çalışma adı) | Pedagojik yöntem | Lise kullanım örneği | Kaçınılacak davranış |
|---|---|---|---|
| **Sokratik Analist** | Soru ile düşünmeye yönlendirme | 10. sınıf matematikte fonksiyon yorumu | Cevabı hemen söylemek |
| **Adım Adım Mentor** | Kademeli açıklama, kontrol sorusu | Fizikte kuvvet/hareket | Tek seferde uzun ders anlatmak |
| **Hata Dedektifi** | Öğrenci çözümündeki hata örüntüsünü buldurma | Cebir işlem hataları | Öğrenciyi küçük düşürmek |
| **Bilimsel Araştırmacı** | Hipotez, kanıt ve deney mantığı | Kimya/biyoloji | Belirsiz bilgiyi kesin sunmak |
| **Sınav Stratejisti** | Zaman yönetimi, geri çağırma, mini quiz | TYT/AYT hazırlığı | Öğrencinin yerine ödevi bitirmek |
| **Argüman Atölyesi** | Metin yorumlama, kanıt, karşı görüş | Edebiyat/tarih | Kaynaksız alıntı/uydurma kaynak |

İsim/görünüm öğrencilerin yaşına uygun ve öğretmen tarafından yeniden adlandırılabilir olmalı. Farklı karakter avatarları da seçilebilir ama **pedagojik stratejiden bağımsız** kalsın.

### Öğretmen editörü

- Persona adı, açıklama, avatar, dil, ses tercihi (uygunsa), iletişim tonu.
- Öğretim stratejisi ve öğrenme hedefi.
- İpucu adedi, cevabı açıklama politikası, öğrenciye soru sorma sıklığı, kısa/uzun yanıt limiti.
- Kullanılabilir ders/konu/sınıf aralığı, dosya ve başarı verisine erişim izinleri.
- Sistem güvenlik politikalarının üstüne çıkamayacak öğretmen talimatı; prompt injection'a karşı sunucu tarafı yetki kontrolleri.
- **Önizleme/sandbox:** öğretmen persona taslağını sentetik öğrenciyle deneyebilir.
- **Sürümleme:** `persona_version` kayıtları değişmez; yayımlanmış ödev sürümü sonradan sessizce değişmez.
- Sistemin hazır şablonları ile öğretmenin özel personalarını ayır; `draft/published/archived` durumları.

### Veri modeli taslağı (mevcut şemayla uzlaştır)

`personas`, `persona_versions`, `persona_permissions`, `persona_templates` (gerekirse). `owner_teacher_id`, `school/class scope`, `visibility`, `published_version_id`, `created_at`, `archived_at`.

### Kabul testleri

- Öğretmen persona oluşturur/kopyalar/düzenler/önizler/yayımlar/arşivler.
- Öğretmen A, öğretmen B'nin özel personasını izinsiz düzenleyemez.
- Yayınlanmış sürüm immutabledır; ödeve bağlanan eski persona davranışı korunur.
- Sistemin default guardrail'leri persona promptuyla devre dışı bırakılamaz.

---

## AŞAMA 3 — Ödev-persona eşleştirmesi ve öğretmen politikaları

**Hedef:** Öğretmen ödev oluştururken hangi pedagojik personanın kullanılacağını seçebilsin.

### Gereksinimler

- Var olan ödev oluşturma ekranını genişlet; ödev yoksa mevcut sınıf yapısına uygun **minimum** ödev CRUD geliştir.
- Tek bir **varsayılan persona** + isteğe bağlı öğretmen onaylı alternatifler (ilk sürüm tek persona ile başlayabilir).
- Ödevde: ders, konu, sınıf, teslim tarihi, pedagojik hedef, persona sürümü, yardım kuralları.
- Politika örnekleri: “ilk 2 ipucu soru biçiminde”, “doğrudan çözüm kapalı”, “görsel yükleme açık”, “kaynak sınırı”, “kısa cevap”.
- Öğrenci yalnızca kendi aktif ödevine atanmış persona ile ödev bağlamında konuşabilir; genel sohbet modu ayrı yönetilir.
- Öğretmenin politika değişiklikleri **denetim izine** kaydedilir; geçmiş etkileşimlerde etkin olan sürüm korunur.
- Persona, belirlenmiş yardım politikasına uysa bile öğrenciye yanlış/zararlı bilgiler vermemek için ayrı güvenlik ve doğruluk katmanından geçer.

### Kabul testleri

- Öğretmen ödeve persona atar; öğrenci doğru persona ve kurallarla sohbete girer.
- Başka sınıfa ait/kapalı ödev erişimi engellenir.
- Öğrenci API isteğinde başka `personaId` veya `assignmentId` vererek yetki aşamaz.
- Ödev-persona bağı doğru sürümü saklar; geçmiş etkileşimler izlenebilir.

---

## AŞAMA 4 — Öğretmen dashboard'u ve etkileşim analitiği

**Hedef:** Öğretmenin **kendi sınıfındaki** öğrencilerin AI destek süreçlerini, yetki sınırlarıyla ve açıklanabilir metriklerle izlemesi.

### Ekranlar

- Sınıf genel görünümü; tarih / ders / konu / ödev / persona filtreleri.
- Öğrenci detay görünümü: persona oturumları, yardım talepleri, zaman çizelgesi, konuşma kayıtları (izin politikalarına bağlı).
- Ödev görünümü: hangi persona kullanılmış, katılım, ipucu kullanım örüntüsü, tamamlanma ve öğretmen müdahale notu.
- Persona karşılaştırma görünümü: etkileşim, kullanım, anonimleştirilmiş/kümeleştirilmiş dağılımlar, **öğrenme başarısı iddiası olmadan**.
- Hatalı veya problemli AI cevabını `incele`, `yanlış`, `yararlı` şeklinde işaretleme ve öğretmen geri bildirimi.
- Erişim/silme talepleri ve denetim kaydı için yönetim işlemleri (rol kontrolüyle).

### Metriği doğru tanımla

- `oturum_sayısı`, `mesaj_sayısı`, `yardım_isteği`, `ipucu_adedi`, `görev_tamamlama`, `konu_bazlı tekrar eden hata önerileri`.
- “Öğrendi”, “başarısız”, “motivasyonu düşük” gibi tanısal etiketleri mesaj sayısından türetme.
- AI'nın özetlediği hata örüntüsü **inceleme önerisidir**, kesin ölçme sonucu değildir.
- İstatistiklerde payda ve zaman aralığı net olsun; küçük gruplarda öğrenci mahremiyetini gözet.

### Veri modeli taslağı

`learning_sessions`, `interaction_events`, `teacher_reviews`, `teacher_interventions`, `audit_logs`; var olan robot mesaj tablolarıyla ilişkinin netleştirilmesi. Fiziksel cihaz erişimi ile öğrenci oturumunu ayrı tut.

### Kabul testleri

- Öğretmen yalnızca kendi sınıfını görür; admin izni gerekmedikçe başka öğretmenin öğrencilerine erişmez.
- Öğrenci başka öğrenci verisini veya öğretmen iç notlarını göremez.
- Filtreler/tarih ve hesaplamalar sentetik veriyle doğrulanır.
- Konuşma saklama kapalıysa dashboard ham metin göstermeye kalkmaz; veri saklama/silme davranışı açıkça tanımlıdır.
- Dashboard yüksek konuşma sayısında pagination kullanır ve gereksiz LLM çağrısı yapmaz.

---

## AŞAMA 5 — Öğrencinin resim yüklemesi ve multimodal yardım

**Hedef:** Öğrenci defterindeki çözümün, grafik/tablonun veya öğretmenin izin verdiği ödev görselinin fotoğrafını gönderebilsin.

### Teknik gereksinimler

- Dosya seçme + mobil kamera; yükleme önizlemesi ve gönderim öncesi kaldırma.
- Sadece izinli dosya biçimleri ve sınırlandırılmış boyut/çözünürlük. **İçeriği sadece uzantıya göre kabul etme:** MIME/magic byte doğrulaması; zararlı dosya denetimi.
- Meta verilerinden gereksiz EXIF/konum bilgilerini temizle; mümkünse sunucu tarafında yeniden kodla.
- Görselleri **public bucket** veya sınırsız erişimli URL'de saklama; özel nesne depolama ve kısa ömürlü, yetkili erişim kullan.
- Sınıf, öğrenci, ödev ve dosya sahibi yetkilerini her istekte kontrol et.
- Görselleri mevcut **robot ses endpoint'ine** gömmek yerine ayrı yükleme/asset akışı kur; Vercel yükleme sınırlarını kontrol et.
- Görsel anlayabilen seçilmiş model/servisle entegre et; model/format desteğini mevcut sağlayıcı API'sinden doğrula.
- Okunamayan yazıda öğrenciden doğrulama iste; uydurma çözüm vermesin.
- Öğretmen ödev/persona bazında görsel desteğini açıp kapatabilsin; silme ve retention politikası olsun.

### Kabul testleri

- Yetkili öğrenci kendi ödevine özel görsel yükleyip metinle soru sorabilir (mock model ile).
- Başka öğrenciye ait görsel URL'si / tahmin edilen ID ile erişilemez.
- Dosya türü, büyük boyut, bozuk dosya ve çoklu istek limitleri test edilir.
- İzin kapalıysa görsel yüklenmez; silme işlemi depodan ve ilgili kayıtlardan temizler.

---

## AŞAMA 6 — Excel başarı verisi içe aktarma ve öğretmen onaylı kişiselleştirme

**Hedef:** Öğretmen öğrenci ölçme sonuçlarını Excel ile yükleyebilsin; kayıtlı verinin persona tarafından kullanımı **açık ve sınırlandırılmış öğretmen seçimine bağlı** olsun.

### Dosya kabulü

- İlk sürüm `.xlsx`; istenirse CSV de eklenebilir. `.xlsm` / makro çalıştırma **yok**.
- Beklenen alanlar: `student_id` (platformda kayıtlı veya güvenli kurum kimliği), `class_id`, `subject`, `topic`, `assessment_name`, `assessment_date`, `score`, `max_score` (alternatif `percentage`), opsiyonel öğretmen notu.
- “Öğrenci adı” tek eşleştirme anahtarı olmasın; açık eşleştirme ekranı kullan.
- Şablon indir, dosya yükle, sütun eşleştir, satır doğrula, hataları göster, **önizleme / dry-run**, ardından öğretmen onayı ile import et.
- Puan aralığı, tarih, ders, sınıf üyeliği, çakışan kayıt, tekrar yükleme (`import id` / içerik hash) doğrulaması.
- DB yazıları transaction ile; hatalı/şüpheli satırlar kullanıcıya bildirilsin. İptal/geri alma stratejisi olsun.
- Orijinal Excel'in saklanıp saklanmayacağı kurum politikasıyla belirlensin; varsayılan olarak gereksiz kopya tutma.

### Kişiselleştirme politikası

- Öğretmen kontrolü: `kapalı / belirli konu verilerini kullan / önceden onaylanmış kurallarla uyarlama`.
- Öğrenci/ödev/persona düzeyinde hangi ölçme verisinin kullanılabileceği açıkça tanımlansın.
- AI'ya yalnızca gereken **asgari alanlar** (örn. konu, tarih, ölçme performansı bandı, öğretmenin notu) aktarılsın; tüm Excel veya tüm not geçmişi gönderilmesin.
- Model çıktısı kişiyi kesin “zayıf/güçlü” diye etiketlemesin; geçmiş tek ölçüm kalıcı seviye değildir.
- “Neden bu desteği seçti?” sorusuna öğretmenin anlayacağı kaynak/ölçüm izi sağla.
- Öğretmen değişikliği onaylamadan **otomatik not verme veya öğrenci seviyesini kalıcı sınıflandırma yok**.

### Veri modeli taslağı

`assessment_imports`, `assessment_records`, `student_topic_progress`, `personalization_policies`, `personalization_decisions` (provenance/açıklama). Mevcut sınav/puan tabloları varsa bunları yeniden kullan.

### Kabul testleri

- Geçerli Excel yüklenir, satır önizlenir, onaylandığında doğru öğrencilere bağlanır.
- Hatalı, çakışan, yanlış sınıftan, mükerrer ve yetkisiz satırlar reddedilir.
- Kişiselleştirme kapalıyken persona ölçme verisi almaz; açıkken yalnızca izinli alanları alır.
- İlgisiz öğretmen veya öğrenciler performans verisini göremez.

---

## AŞAMA 7 — Öğretmen kontrol merkezi ve öğrenme araçları

**Hedef:** Persona üzerinden verilen eğitsel desteği öğretmen görünür biçimde yönetsin.

### Özellikler

1. **Persona politika paneli:** Ders/ödev düzeyinde tam çözüm, ipucu sayısı, max yanıt uzunluğu, kaynak ve araç izinleri.
2. **Kaynak temelli yanıt (RAG):** Öğretmenin yüklediği ders notları/PDF'ler/kaynaklardan arama; kaynak gösterimi; sınıf ve ödev erişim sınırı. Öğrenciye ham gizli öğretmen dosyası URL'sini açma.
3. **Öğretmen müdahalesi:** Hatalı cevabı işaretleme, geri bildirim, belirli konular için yönlendirme notu ve inceleme kuyruğu.
4. **Teach-back:** “Bu kavramı kendi sözlerinle açıklar mısın?” adımı; AI'nın değerlendirmesi yalnızca öneri, gerçek not değil.
5. **Mini quiz / öğrenme kanıtı:** Ödev öncesi/sonrası kısa değerlendirmeler, öğretmen onaylı rubrik ve bağımsız performans ölçümü.
6. **Maliyet ve güvenlik kontrolü:** Öğrenci/ödev/gün bazlı çağrı sınırı, görsel ve ses kotası, uyarı ve öğretmen kullanım paneli.
7. **Denetlenebilir ayarlar:** Politika değişikliklerinde kim, ne zaman, neyi değiştirdi kaydı; kritik işlemler için admin/öğretmen onayı.

### Kabul testleri

- Öğretmen kuralı sunucu tarafında uygulanır; öğrencinin prompt metniyle aşılamaz.
- Yetkisiz kaynak içeriği retrieval sonucuna giremez.
- Öğretmen geri bildirimi etkileşimin orijinal kaydını sessizce değiştirmez, ayrı denetim izi oluşturur.
- Mini quiz otomatik notu öğretmen onayı olmadan resmî öğrenci notuna yazılmaz.

---

## AŞAMA 8 — Öğretmen denetimli Agentic AI ve bilimsel değerlendirme

> **Bu aşamaya, sabit personalı sistem, analitik, izin yönetimi ve değerlendirmeler çalışmadan geçme.** Önce kural tabanlı/adım adım kişiselleştirmeyi baseline olarak tut.

### Agentic özelliklerin sınırı

Agent, öğrenci bağlamını değerlendirip **öğretmenin izin verdiği** araçları seçebilir:

- Mevcut ödev ve izinli kazanımları **oku**.
- Konuya ilişkin izinli ders notlarında arama yap.
- Öğrencinin çözümündeki olası hata örüntüsünü **öneri olarak** belirle.
- Öğretim yöntemi seç: Sokratik soru, kısa ipucu, worked example, teach-back veya mini quiz.
- Öğretmen paneli için **taslak** destek/tekrar önerisi hazırla.

**Kesin sınırlar:** Öğrencinin resmî notunu değiştiremez, yeni zorunlu ödev atayamaz, kural/izinlerini genişletemez, sınıflar arası veri okuyamaz, herhangi bir kullanıcı adına mesaj gönderemez ve öğretmen onayı olmadan kalıcı eğitim kararı alamaz. Tool-call yetkileri sunucuda ayrıca kontrol edilir; sadece prompt ile güvenlik sağlanamaz.

### Güvenilirlik / gözlenebilirlik

- Bütçe (çağrı/token), max tool step, zaman aşımı ve başarısızlıkta basit fallback.
- Her adaptasyon için: kullanılan veri kaynağı, pedagojik gerekçe, seçilen strateji, model/prompt/versiyon, öğretmen onayı, sonuç.
- Öğretmenin öneriyi kabul/reddet/düzeltmesi ve sistemin basit destek moduna dönebilmesi.
- Reşit olmayan öğrenciler için yaşa uygun moderasyon ve destekleyici yanıt; acil riskli durumlarda öğrenciye uygun güvenlik yönlendirmesi ve kurum prosedürlerine uygun insan müdahalesi planı.

### TÜBİTAK araştırma önerisi

**Araştırma sorusu:** “Öğretmen denetimindeki çoklu pedagojik persona ve performans verisine dayalı uyarlanabilir desteğin lise öğrencilerinin öğrenme kazanımı ve bağımsız problem çözme becerileri üzerindeki etkisi nedir?”

Karşılaştırılabilir ve etik olarak onaylanmış bir çalışmada:

- **Kontrol:** Alışılagelmiş materyal ve öğretmen desteği.
- **Sabit AI persona:** Aynı içerik, belirli öğretim stratejisi, adaptasyon kapalı.
- **Denetimli uyarlanabilir AI:** Öğretmenin izin verdiği sınırlı başarı verisiyle strateji uyarlaması.

**Birincil metrik:** Ön test/son test ve mümkünse gecikmeli kalıcılık testiyle doğrulanan öğrenme kazanımı.  
**İkincil metrikler:** Bağımsız problem çözme, ipucu kullanımı, öğretmen iş yükü/inceleme, kullanılabilirlik, AI hata oranı, konuşma başlangıç gecikmesi, maliyet.  
**Önemli:** Çok mesaj/çok süre = yüksek öğrenme başarısı değildir. Gruplar, öğretmen etkisi, konu zorluğu, ön bilgi ve örneklem büyüklüğü gibi karıştırıcı değişkenleri planla. Katılım ve veli/öğrenci bilgilendirme/izin gerekliliklerini kurumsal onayla değerlendir.

### Kabul testleri

- Öğretmenin izin vermediği tool-call reddedilir; loglanır.
- Karar izi öğretmenin inceleyebileceği biçimde gösterilir.
- Agent yanıldığında öğretmen müdahalesi ve basit moda dönüş çalışır.
- Sabit persona ile adaptif yaklaşım ayrı koşullarda karşılaştırılabilir; ölçümler üretim analytics'ten bağımsız hesaplanabilir.

---

## 3. Teknik karar noktaları ve önerilen veri modeli

Aşağıdaki isimler **öneri**; mevcut Drizzle şemasında eşdeğer tablolar varsa yenilerini oluşturma.

| Alan | Olası tablo / varlık | Kritik ilişki |
|---|---|---|
| Persona | `personas`, `persona_versions` | Öğretmen/sınıf sahipliği, yayımlanan sürüm |
| Ödev | `assignments`, `assignment_personas`, `assignment_policies` | Sınıf + persona sürümü + öğretmen |
| Etkileşim | `learning_sessions`, `interaction_events` | Öğrenci + ödev + persona sürümü + kanal |
| İnceleme | `teacher_reviews`, `teacher_interventions` | Etkileşim + öğretmen |
| Dosya | `student_assets`, `resource_assets` | Sahiplik, depolama anahtarı, silinme |
| Ölçme | `assessment_imports`, `assessment_records` | Öğrenci/konu/ölçme tarihi/kaynak |
| Uyarlama | `personalization_policies`, `personalization_decisions` | Öğretmen izni + girdi kaynağı + karar |
| Denetim | `audit_events` | Erişim ve kritik değişiklikler |

**Veri ilkeleri:** Öğrenci kimliği istemciden gelen değere göre doğrulanmaz, oturumdan ve enrollment'tan türetilir. Persona ve atama sürümleri değişmez referans taşır. Fiziksel robot cihaz oturumu ile öğrenci kullanıcı oturumu farklı kimlik doğrulama yollarıdır; eğer robot bir öğrenci adına çalışacaksa ayrıca geçici, kısa ömürlü, açık kimlik eşleştirme tasarla.

### Öğrenci verisi erişim matrisi — taslak

| İşlem | Öğrenci | Kendi sınıfının öğretmeni | Yönetici | Fiziksel robot token'ı |
|---|---|---|---|---|
| Kendi sohbetini görme | Evet | Politika ve yetki kapsamında | Sınırlı/idari | Hayır |
| Başkasının sohbetini görme | Hayır | Sadece yetkili öğrencileri | Gerekçe/rol bazlı | Hayır |
| Persona oluşturma | Hayır | Evet | Gerekirse | Hayır |
| Ödeve persona atama | Hayır | Evet | Politika gereği | Hayır |
| Görsel yükleme | İzinli ödevde | Öğretmen kaynağı olarak | Politika gereği | Ayrı izin olmadan hayır |
| Excel başarı verisi yükleme | Hayır | Sadece yetkili sınıflar | Politika gereği | Hayır |
| Kalıcı not değiştirme | Hayır | Mevcut akademik iş akışında | Politika gereği | Hayır/AI da hayır |

---

## 4. Güvenlik, gizlilik, eğitim etiği: aşamalar arası zorunlu kontrol listesi

- [ ] Rol ve sınıf bazlı **server-side authorization** (IDOR/BOLA testleri dahil).
- [ ] Öğrenci/veli/öğretmen bilgilendirmesi, gerektiğinde izin kaydı; okul ve proje etik onayı değerlendirmesi.
- [ ] Görüşme ve dosyalar için belirli saklama süresi, silme/export yetkisi, veri minimizasyonu.
- [ ] Öğretmenlerin konuşmaları görebildiği kapsam öğrenciye açıkça belirtilmiş.
- [ ] Konuşma, fotoğraf veya notlar gizli model eğitimi için kendiliğinden paylaşılmıyor; sağlayıcı veri işleme şartları değerlendirilmiş.
- [ ] Öğrenci dosyalarından EXIF/konum gibi gereksiz veri temizlenmiş; herkese açık URL yok.
- [ ] Farklı öğretmen/sınıf/öğrenciler arası izolasyon test edilmiş.
- [ ] AI cevabı “kesin öğretmen kararı”, “psikolojik analiz” veya resmî not gibi gösterilmiyor.
- [ ] Prompt injection, maliyet suistimali, aşırı büyük dosya, rate-limit ve abuse testleri var.
- [ ] Secrets tarayıcıya/commit'e/test kaydına/analytics'e sızmıyor.
- [ ] Production deploy ve migration için geri dönüş planı var.

---

## 5. UX ve ürün metrikleri

### Lise öğrenci deneyimi

- Olgun, sade ve motive edici görsel dil; çocukça maskot zorunluluğu yok.
- Web robot ekranında metin + ses + izinli görsel, kısa geri bildirim, durum göstergesi, erişilebilir alternatifler.
- Ödevin öğrenme hedefi ve persona yardım sınırı öğrenciye açıkça gösterilir.
- “Benim yerime çöz” baskısına karşı cezalandırıcı değil, öğrenmeyi destekleyici yönlendirme.

### Öğretmen deneyimi

- Persona şablonundan yeni persona oluşturma, önizleme ve ödeve hızlı bağlama.
- Bir öğrencinin etkileşimlerini **ödev ve ders bağlamında** inceleme.
- Excel yüklerken ilk olarak önizleme, eşleştirme ve onay.
- Adaptif kararların nedenini, kullanılan kanıtı ve değiştirme imkanını görme.

### Ölçülebilir ürün hedefleri (başlangıç hedefleri, garanti değil)

- Bağımsız metin tabanlı sohbet modu her cihazda kullanılabilir.
- Sesli yanıt gecikmesi stage bazında ölçülür (STT/LLM/TTS/transfer); optimizasyon ölçüme dayalı yapılır.
- Dönüşüm başarısı, yetki engelleme testleri, API maliyeti/oturum ve hata oranı raporlanır.
- Her aşamada erişilebilirlik, kullanım sınırları ve mobil görünüm gözden geçirilir.

---

## 6. Claude Code ile çalışma protokolü

### Yeni oturumda ilk mesaj (SADECE analiz)

```text
Read the file TUBITAK_Lise_AI_Persona_Roadmap_Claude_Code.md in this repository.
This is our master roadmap for a high-school (grades 9–12) AI learning platform.
Start with PHASE 0 ONLY: inspect the existing codebase and produce the architecture,
permission/data model and phase-by-phase implementation plan.
Do not modify files, create migrations, run paid APIs, push or deploy.
Do not assume features exist; verify from the code.
Stop after the report and wait for approval to begin Phase 1.
```

### Sonraki her aşama için kullanılacak şablon

```text
Follow TUBITAK_Lise_AI_Persona_Roadmap_Claude_Code.md.
Implement PHASE <N> ONLY on a new feature branch.
First inspect existing code and state a concise execution plan.
Preserve current Raspberry Pi client and production behavior.
Use mock providers and synthetic data; no paid AI calls.
No production DB changes, no pushes, no merges, no deployments without approval.
Implement the phase acceptance tests, run relevant checks, and report changes.
Stop at the end of this phase for my review.
```

### Her aşama sonu rapor şablonu

```text
Phase:
Branch:
Implemented features:
Changed files:
New/changed migrations (NOT applied to production):
Tests and results:
Security and permission checks:
Demo / how to verify locally:
Known limitations:
Expected API/storage cost impact:
Rollback or migration considerations:
Ready for review? Yes/No
No push/deploy performed: Yes/No
```

---

## 7. MVP ve kapsam sınırı — araştırma için önerim

**İlk sunulabilir lise MVP'si:** Aşama 1–4. Yani canlı web robot arayüzü, hazır + özel persona, ödeve persona atama, öğretmen etkileşim analitiği. Bu aşama bile başlı başına öğretmen denetimli çoklu persona deneyimini test etmek için kullanılabilir.

**İkinci ürün sürümü:** Aşama 5–7. Görsel çözüm yardımı, Excel ölçme import'u, öğretmen izinli kişiselleştirme, kaynak/RAG ve mini değerlendirme.

**Araştırma/ileri sürüm:** Aşama 8. Agentic AI'yı sonradan ekle; öncesinde sabit persona ile ölçülebilir karşılaştırma grubu oluştur. Böylece kişiselleştirmeyi eklediğinde farkın nereden kaynaklandığını inceleyebilirsin.

**Özgünlük iddiasını doğru kur:** Yenilik sadece “AI sohbet robotu” değildir. Önerilen katkı; **öğretmen tarafından tanımlanan pedagojik persona + ödev bağlamı + izinli performans verisi + açıklanabilir uyarlama + web/fiziksel robot sürekliliği** birleşimidir. Bu bileşenlerin eğitim etkisi **henüz kanıtlanmış değildir**; uygun çalışmayla değerlendirilecektir.

---

## 8. Hemen yapılacak ilk iş

1. Bu dosyayı proje köküne `TUBITAK_Lise_AI_Persona_Roadmap_Claude_Code.md` adıyla koy.
2. Claude Code'u `~/Developer/TUBITAK` klasöründen aç.
3. **Bölüm 6'daki “Yeni oturumda ilk mesaj (SADECE analiz)”** promptunu gönder.
4. Aşama 0 raporunu incele; kodlamaya başlamadan önce Aşama 1 kapsamını doğrula.
5. Aşama 1 için ayrı feature branch'te çalış; `main`e otomatik deploy etkisini unutma.

**Bitiş hedefi:** Lise öğrencilerinin ses, metin ve görselle ulaşabildiği; öğretmenin persona, ödev, veri kullanımı, yardım politikası ve izleme yetkisini elinde tuttuğu; fiziksel Raspberry Pi ve Vercel web arayüzünün ortak pedagojik servisleri kullandığı, ölçülebilir ve güvenli bir öğrenme platformu.
