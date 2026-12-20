import { expect, test } from 'vitest';
import { separateTracks } from '@/modules/hda/contact-tracks';

test('CC1.10. Атрибуция по подтверждённым дорожкам, границы и неопределённость', () => {
  const a = { id: 'a', text: 'Ответ', from: 3, to: 6 };
  const q = { id: 'q', text: 'Вопрос', from: 0, to: 3 };
  const source = { tracks: [[a], [q]], staffTrack: 0, duration: 6, verified: true };
  expect(separateTracks(source)).toEqual([{ ...q, speaker: 'client' }, { ...a, speaker: 'staff' }]);
  for (const patch of [{ verified: false }, { duration: 5 }, { staffTrack: 2 },
  { tracks: [[{ ...a, from: 2 }], [q]] }, { tracks: [[{ ...a, id: 'q' }], [q]] }])
    expect(separateTracks({ ...source, ...patch })).toBeNull();
});
