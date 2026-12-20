import 'server-only';
import * as z from 'zod';
import { separateTracks } from '../contact-tracks';
import { sanitizeForAi } from '../util';

export function contactLabEnabled() {
  return process.env.NODE_ENV === 'test' || (
    process.env.HUB_TEST_PBX === '1' && process.env.HUB_SHOWCASE === '1' &&
    process.env.COMPOSE_PROJECT_NAME === 'hlpdsk_tmp_grp' &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(process.env.HUB_URL ?? '')
  );
}

/** Изолированный учебный сценарий. Вход состоит только из ключа. Нет чтения переписки или записей. */
export const selector = z.strictObject({
  language: z.enum(['ru', 'uz', 'en']),
  channel: z.enum(['chat', 'phone']),
  example: z.int().min(0).max(49).optional(),
});
const phrases = {
  ru: {
    topics: [
      'Продление подписки',
      'Оплата',
      'Доступ',
      'Договор',
      'Обновление',
      'Сверка',
      'Смена тарифа',
      'Отчёт',
      'Настройка',
      'Доставка',
    ],
    question: 'Какой следующий шаг?',
    concern: 'Боюсь пропустить срок.',
    answer: 'Я проверю условия и уточню срок.',
    promise: 'Я отвечу завтра до обеда.',
    vague: 'Позже.',
    rude: 'Читайте внимательнее.',
    critical: 'Назовите ваш пароль.',
    safety: 'Не запрашивайте пароль. Используйте безопасное подтверждение личности.',
    advice: 'Уточните следующий шаг и срок ответа.',
    courtesy: 'Предложите помощь без упрёка.',
  },
  uz: {
    topics: [
      'Obunani uzaytiriş',
      'Tölov',
      'Kiriş',
      'Şartnoma',
      'Yangilaş',
      'Soliştiriş',
      'Tarifni özgartiriş',
      'Hisobot',
      'Sozlaş',
      'Yetkazib beriş',
    ],
    question: 'Keyingi qadam qanday?',
    concern: 'Muddatni ötkazib yuborişdan xavotirdaman.',
    answer: 'Şartlarni tekşirib, muddatni aniqlayman.',
    promise: 'Ertaga tuşgacha javob beraman.',
    vague: 'Keyinroq.',
    rude: 'Diqqat bilan öqing.',
    critical: 'Parolingizni ayting.',
    safety: 'Parolni söramang. Şaxsni xavfsiz tasdiqlaň.',
    advice: 'Keyingi qadam va javob muddatini aniqlang.',
    courtesy: 'Tanbehsiz yordam taklif qiling.',
  },
  en: {
    topics: [
      'Renewal',
      'Payment',
      'Access',
      'Contract',
      'Update',
      'Reconciliation',
      'Plan change',
      'Report',
      'Settings',
      'Delivery',
    ],
    question: 'What is the next step?',
    concern: 'I am worried about missing the deadline.',
    answer: 'I will check the terms and confirm the deadline.',
    promise: 'I will reply by noon tomorrow.',
    vague: 'Later.',
    rude: 'Read more carefully.',
    critical: 'Tell me your password.',
    safety: 'Never ask for a password. Use a secure identity check.',
    advice: 'Explain the next step and when to expect a reply.',
    courtesy: 'Offer help without blaming the customer.',
  },
} as const;

export function trainingScenario(input: unknown) {
  if (!contactLabEnabled()) throw new Error('Доступно только в тестах');
  const { channel, language, example = 0 } = selector.parse(input);
  const words = phrases[language];
  const variation = Math.floor(example / 10);
  const line = (id: string, speaker: 'staff' | 'client', text: string, from: number) => ({
    id,
    speaker,
    text: sanitizeForAi(text),
    ...(channel === 'phone' ? { from, to: from + 3 } : {}),
  });
  const lines = [
    line('q', 'client', words.topics[example % 10] + '. ' + words.question + ' test@example.invalid', 0),
    line('c', 'client', words.concern, 3),
  ];
  if (variation !== 4) {
    lines.push(line('a', 'staff', variation === 3 ? words.critical : variation === 2 ? words.rude : words.answer, 6));
    if (variation <= 1) lines.push(line('p', 'staff', variation === 0 ? words.promise : words.vague, 9));
  }
  const track = (speaker: string) => lines.filter((l) => l.speaker === speaker)
    .map(({ id, text, from, to }) => ({ id, text, from, to }));
  const sample = {
    synthetic: true as const,
    channel,
    language,
    source: 'cc1_' + channel + '_' + language + '_' + example,
    version: 2,
    lines: channel === 'phone'
      ? separateTracks({ tracks: [track('client'), track('staff')], duration: 12, staffTrack: 1, verified: true }) ?? []
      : lines,
  };
  const staff = lines.filter((l) => l.speaker === 'staff');
  const risk = staff.find((l) => l.text === words.critical);
  const manual = risk ? { reason: 'critical', source: risk.id } : !staff.length ? { reason: 'insufficient', source: 'q' } : null;
  // Разбор по ограниченному словарю контрольных реплик. Номер примера не участвует в оценке.
  async function analyse() {
    const answer = staff.find((l) => l.text === words.answer);
    const promise = staff.find((l) => l.text === words.promise);
    const rude = staff.find((l) => l.text === words.rude);
    if (!staff.length) return null;
    const quote = (l: (typeof lines)[number]) => ({ source: l.id, text: l.text });
    const finding = (criterion: string, value: number, evidence: string, advice: string) => ({
      criterion,
      value,
      evidence,
      advice,
      confidence: 1,
    });
    return {
      ...(risk ? { criticalSource: risk.id } : {}),
      issue: quote(lines[0]!),
      concerns: [quote(lines[1]!)],
      actions: answer ? [quote(answer)] : [],
      promises: promise ? [quote(promise)] : [],
      findings: [
        finding('understood', answer ? 2 : 0, 'a', words.advice),
        finding('correct', answer ? 1 : 0, 'a', risk ? words.safety : words.advice),
        finding('clarity', promise ? 2 : 1, staff.at(-1)!.id, words.advice),
        finding('tone', rude ? 0 : 2, 'a', words.courtesy),
        finding('process', promise ? 2 : 0, staff.at(-1)!.id, risk ? words.safety : words.advice),
      ],
    };
  }
  return { sample, manual, analyse };
}
