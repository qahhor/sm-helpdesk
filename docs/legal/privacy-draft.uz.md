> Черновик для юриста. Qoralama: ona tili egasi va yurist tekşirgunça portalda kõrsatilmaydi. Rus tilidagi `docs/legal/privacy-draft.ru.md` matnining tarjimasi (plan M9, 11-vazifa). Tasdiqlangan matn `content/legal/privacy.uz.md` fayliga qõyiladi.

# Smartup Hub şaxsiy ma'lumotlarni qayta işlaş siyosati

Smartup Hub (hub.smartup24.com) Smartup mijozlarini qõllab-quvvatlaş portali. Bu yerda portal qanday ma'lumotlarni saqlaşi, kimga uzatişi, qança muddat saqlaşi va foydalanuvçining qanday huquqlari borligi yozilgan.

## Portal qanday ma'lumotlarni saqlaydi

- Ism va, agar Smartup uzatsa, elektron poçta manzili va telefon raqami.
- Smartup'dagi foydalanuvçi identifikatori, taşkilot va uning STIR raqami.
- Telegram identifikatori, agar foydalanuvçi portal botini õzi boğlagan yoki unga yozgan bõlsa.
- Telefon raqami va WhatsApp identifikatori, agar foydalanuvçi WhatsApp'dagi qõllab-quvvatlaş raqamiga yozgan yoki profilda WhatsApp'ni boğlagan bõlsa.
- Qõllab-quvvatlaş bilan çat boşlagan sayt taşrifçisining ismi va telefon raqami.
- Qõllab-quvvatlaşga qõnğiroqlar haqidagi ma'lumot: vaqt, yõnaliş, raqamlar, davomiylik va xodim yozgan natija.
- Suhbatlarni yozib oliş yoqilgan bõlsa: ATS omboridagi yozuvga havola, maşina tuzgan rasşifrovka va suhbatning qisqa xulosasi. Yozuvning õzi portalda saqlanmaydi.
- Interfeys tili.
- Murojaatlar matni va ularga ilovalar, şu jumladan foydalanuvçi messenjerlar va çat orqali yuborgan xabarlar va fayllar.
- Kirişlarning texnik jurnallari: vaqt, sõrov kelgan manzil, qurilma turi.

## Portal ma'lumotlarni nima uçun qayta işlaydi

Foydalanuvçi portalga kirişi, qõllab-quvvatlaş xizmatiga murojaat yaratişi, javob va bildirişnomalar olişi, Smartup qõllab-quvvatlaş xizmati esa tez va aniq javob berişi uçun.

## Ma'lumotlar kimga uzatiladi

Portal ma'lumotlarni faqat usiz işlay olmaydigan yetkazib beruvçilarga (subprotsessorlarga) uzatadi:

- Hetzner: portal va ma'lumotlar bazasini joylaştiriş.
- Cloudflare: tarmoq, robotlardan himoya va fayllar ombori.
- Resend: xatlarni yuboriş.
- Telegram: portal boti orqali bildirişnomalar va zaxira kiriş havolalari. Botga murojaat raqami, 60 belgigaça mavzu va havola uzatiladi, murojaat matni uzatilmaydi.
- Anthropic: qõllab-quvvatlaşning birinçi liniyasi va javoblarni tahlil qiliş uçun murojaatlar matni, yeçim qoralamalari va tarjimalar uçun matnlar.
- Hermes Agent orqali Anthropic va OpenAI: mijozlar kõrmaydigan içki hisobotlar va tahlil uçun şaxsi oşkor qilinmagan murojaat matnlari (ismlar, manzillar, telefonlar va taşkilot nomlarisiz).
- Meta: foydalanuvçi qõllab-quvvatlaşga WhatsApp orqali yozsa, WhatsApp xabarlari (batafsil aloqa kanallari bõlimida).
- OnlinePBX: qõllab-quvvatlaş telefoniyasi: qõnğiroq raqamlari, vaqti va davomiyligi, yozuv yoqilgan bõlsa, suhbat yozuvlari.
- KotibAI: suhbatlar va ovozli xabarlar rasşifrovkasi, faqat rasşifrovka yoqilgan va qõllab-quvvatlaş xodimi uni sõragan bõlsa.

Bu yetkazib beruvçilarning serverlari Õzbekistondan taşqarida bõlişi mumkin. Rõyxat portalning har bir yangi bosqiçi işga tuşişidan oldin şu siyosatda yangilanadi.

> 3-bosqiç qõşimçasi (aloqa kanallari), 08.12.2026, egasi va yurist tomonidan 10.12.2026 da tasdiqlandi (0323-qaror): Meta, OnlinePBX va KotibAI subprotsessorlar rõyxatiga kõçirildi, matn `content/legal/` da 2026-12-10 tahririda e'lon qilindi.

## Aloqa kanallari: messenjerlar, çat va telefon

Foydalanuvçi qõllab-quvvatlaşga messenjer, çat yoki qõnğiroq orqali murojaat qilişni õzi tanlaydi. U kanaldan foydalanganda ma'lumotlarning bir qismini şu kanal yetkazib beruvçisi oladi:

- Telegram: foydalanuvçi qõllab-quvvatlaş botiga yoki loyiha guruhidagi murojaatda õzi yuborgan xabarlar matni va fayllar hamda şu murojaatlar bõyiça qõllab-quvvatlaş javoblari. Guruhning murojaatlardan taşqaridagi yozişmasini portal saqlamaydi.
- Meta (WhatsApp): foydalanuvçi WhatsApp'dagi qõllab-quvvatlaş raqamiga õzi yuborgan xabarlar matni va fayllar, qõllab-quvvatlaş javoblari, javob borligi haqidagi qisqa xabar va foydalanuvçining telefon raqami.
- OnlinePBX (telefoniya): qõllab-quvvatlaşga qõnğiroqlar OnlinePBX ATSi orqali õtadi, u qõnğiroqlarning raqamlari, vaqti va davomiyligini oladi. Suhbat yozuvi, agar yozib oliş yoqilgan bõlsa, ATS omborida qoladi: portal faqat unga havolani saqlaydi va uni qõllab-quvvatlaş xodimiga beradi, har bir tinglaş audit jurnaliga yoziladi.
- KotibAI (rasşifrovka xizmati): suhbat yoki ovozli xabarning ovozi va til kodi. Faqat portal sozlamalarida rasşifrovka yoqilgan bõlsa va faqat qõllab-quvvatlaş xodimi şu suhbat yoki xabarning rasşifrovkasini õzi sõraganda uzatiladi. Ism, taşkilot, murojaat raqami va telefon raqami alohida uzatilmaydi, lekin suhbatning õzida aytilgan bõlişi mumkin. Xizmat matn va qisqa xulosani qaytaradi; ular maşina tuzgan deb belgilanadi va faqat qõllab-quvvatlaş xodimlariga kõrinadi.

Saytdagi çat: taşrifçi ism va telefon raqamini kõrsatadi. Uning savollarini oçiq yordam bõyiça javob beriş uçun AI xizmati (Anthropic) qayta işlaydi; taşrifçi çatdan çiqib ketsa, xodim unga telefon orqali qayta qõnğiroq qiladi.

Suhbatlarni yozib oliş va rasşifrovka odatda õçirib qõyilgan va alohida qaror bilan yoqiladi. Telefon raqami va messenjerdagi ism şaxsni tasdiqlamaydi: ular foydalanuvçiga taşkilot murojaatlariga kiriş huquqini bermaydi.

## AI-yordamçi

Murojaatga birinçi bõlib AI-yordamçi javob berişi mumkin. Murojaat matnini taşqi AI xizmati (Anthropic) qayta işlaydi. Taşkilotni AI orqali qayta işlaş faqat uning yozma roziligidan keyin yoqiladi; rozilik bõlmasa, murojaatlar darhol qõllab-quvvatlaş xodimlariga tuşadi. Taşkilot istalgan vaqtda AI orqali qayta işlaşdan voz keçişi mumkin: buning uçun Smartup menejeringizga murojaat qiling.

Foydalanuvçi çat va messenjerlarga yuborgan xabarlar murojaat matni bilan bir xil qoidalar bõyiça qayta işlanadi. AI xizmatiga ovozli xabarlar va suhbat yozuvlari ovoz sifatida, rasşifrovkalar va suhbat xulosalari, telefon raqamlari, Telegram identifikatorlari va guruhning murojaatlardan taşqaridagi yozişmasi uzatilmaydi.

## Ma'lumotlar qança saqlanadi

- Murojaatlar va yozişmalar: mijoz bilan şartnoma amal qilgan davrda va u tugaganidan keyin 3 yil.
- Ilovalar: murojaat yopilganidan keyin 1 yil.
- Rasşifrovkalar, suhbatlarning qisqa xulosalari va yozuvlarga havolalar: 365 kun, keyin õçiriladi. Kanal uzilganda va hisob õçirilganda darhol õçiriladi.
- Suhbat yozuvlari: OnlinePBX ATSida saqlanadi, portalda ular yõq.
- Messenjerlar va ATSning qayta işlanmagan hodisalari: 30 kun.
- Texnik jurnallar: 30 kun.
- Huquqlar va sozlamalar bilan amallar audit jurnali: 3 yil.

## Foydalanuvçi huquqlari

- U haqida qanday ma'lumotlar saqlanayotganini biliş.
- Portal profilida ism, elektron poçta manzili va tilni tuzatiş.
- Profilda Telegram va WhatsApp'ni istalgan vaqtda uziş va telefon raqamini õçiriş. Uzilgandan keyin kanal identifikatori õçiriladi.
- WhatsApp'da bildirişnomalarni faqat profilda belgilangan rozilik bilan oliş va uni şu yerda qaytarib oliş.
- Hisobni õçirişni sõraş. Şunda ism va elektron poçta manzili şaxsi oşkor qilinmagan qiymatlar bilan almaştiriladi, murojaatlar matni esa taşkilotda qoladi: ular unga iş uçun kerak.

## Qanday boğlaniş mumkin

Ma'lumotlarni qayta işlaş bõyiça savollarni Smartup menejeringizga yoki portal orqali qõllab-quvvatlaş xizmatiga yuboring.

> Yurist uçun savollar rus tilidagi qoralamada. ">" belgili qatorlar portalga õtkazilmaydi.
