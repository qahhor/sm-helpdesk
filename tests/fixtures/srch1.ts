// Вымышленные записи. Набор подбора SRCH1, отдельный от оценки ответов по ТЗ 15.4.
// Каждая колонка соответствует одному ID. Написания для проверки храним буквально.
export const selectionCases = {
  ru: {
    words: "касса накладная договор адрес магазин склад телефон заказ валюта возврат".split(' '),
    script: "kassa nakladnaya dogovor adres magazin sklad telefon zakaz valyuta vozvrat".split(' '),
    typo: "кассаа наклданая догоовр адерс магазн скалд телфон заакз валюат возварат".split(' '),
    names: "Юсуфов Петров Сидоров Иванов Кузнецов Смирнов Фёдоров Попов Соколов Волков".split(' '),
    sound: "Юсупов Патраф Сатарев Ибанав Казнисов Смарнаф Фатарев Папеф Сагалаф Вилгаф".split(' '),
    negative: "программа транспорт наличные перевод счёт реклама товар КТ-1042 007 98765".split(' '),
    layout: "rfccf yfrkflyfz ljujdjh flhtc vfufpby crkfl ntktajy pfrfp dfk.nf djpdhfn".split(' '),
  },
  uz: {
    words: "тўлов ҳисобот ўчириш мижоз қолдиқ дўкон сўров савдо қайтариш шартнома".split(' '),
    script: "to‘lov xisobot õçiriş mijoz qoldiq do'kon sõrov savdo qaytariş şartnoma".split(' '),
    typo: "тўолв ҳисоот ўчииш мжиоз қолидқ дўокн сўорв савод қайтриш шарнтома".split(' '),
    names: "Karimov Rasulov Salimov Akbarov Qodirov Anvarbek Temirov Hasanov Sobirov Umidov".split(' '),
    sound: "Kirumef Rasulef Salemaf Akparef Qaturef Anferpak Timaraf Husunaf Saparaf Umatef".split(' '),
    negative: "qaydnoma xizmat mahalla yordam jo‘natma belgi tasdiq UZ-774 000 50138".split(' '),
    layout: "nokjd =bcj,jn oxbhbi vb;jp sjklbs lorjy cohjd cfdlj sfqnfhbi ifhnyjvf".split(' '),
  },
  en: {
    words: "report bonus limit status monitor portal server terminal format plan".split(' '),
    script: "репорт бонус лимит статус монитор портал сервер терминал формат план".split(' '),
    typo: "reprot bnous limti stats monior poratl sevrer termnal foramt plna".split(' '),
    names: "Robert Jackson Smith Williams Johnson Campbell Harrison Edwards Bennett Miller".split(' '),
    sound: "Rupert Jeksan Smythe Welyams Jansan Cembil Haresen Etworts Banat Muller".split(' '),
    negative: "printer payment warehouse access invoice keyboard order SUP-1029 009 88842".split(' '),
    layout: "кузщке ищтгы дшьше ыефегы ьщтшещк зщкефд ыукмук еукьштфд ащкьфе здфт".split(' '),
  },
};

export const kinds = ['words', 'script', 'typo', 'layout', 'sound', 'negative'] as const;
export type Kind = typeof kinds[number];

export function selectionSet(lang: keyof typeof selectionCases) {
  const data = selectionCases[lang];
  const rows = [...data.words, ...data.names].map((label, i) => ({ id: lang + i, label, name: i >= 10 }));
  const cases = kinds.flatMap(kind => data[kind].map((q, i) => ({
    kind, q, id: kind === 'negative' ? null : lang + (kind === 'sound' ? i + 10 : i),
  })));
  return { rows, cases };
}
