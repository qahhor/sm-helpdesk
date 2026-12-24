// Гипотезы для разметки, отдельные от исходных 180. Клавиши заданы вручную.
export const version = 'uz-extra-v1';
export const words = [
  { id: 'W01', label: 'ғалаба', legacy: "g'alaba", reform: 'ğalaba', keys: '-fkf,f' },
  { id: 'W02', label: 'ҳисоб', legacy: 'hisob', reform: 'hisob', keys: '=bcj,' },
  { id: 'W03', label: 'қўшиқ', legacy: 'qoʻshiq', reform: 'qõşiq', keys: 'soibs' },
  { id: 'W04', label: 'ўқиш', legacy: 'oʼqish', reform: 'õqiş', keys: 'osbi' },
  { id: 'W05', label: 'кўча', legacy: 'ko‘cha', reform: 'kõça', keys: 'roxf' },
  { id: 'W06', label: 'сўз', legacy: 'so’z', reform: 'sõz', keys: 'cop' },
  { id: 'W07', label: 'ғўза', legacy: "gʻo'za", reform: 'ğõza', keys: '-opf' },
  { id: 'W08', label: 'ҳужжат', legacy: 'hujjat', reform: 'hujjat', keys: '=e;;fn' },
  { id: 'W09', label: 'қишлоқ', legacy: 'qishloq', reform: 'qişloq', keys: 'sbikjs' },
  { id: 'W10', label: 'маълумот', legacy: 'maʼlumot', reform: "ma'lumot", keys: 'vf]kevjn' },
];

export const negatives = [
  'ombor', 'yetkazish', 'narx', 'ариза', 'чегирма', 'манзил', 'yangilik', 'UZ-0018', '018', '917003',
];

// Как в исходном профиле, названия служат метками вымышленных записей справочника.
export const people = [
  ...words,
  { id: 'C01', label: 'Kamol' },
  { id: 'C02', label: 'Kumila' },
  { id: 'G01', label: 'ўчириш' },
  { id: 'G02', label: 'ўчиишов' },
];
