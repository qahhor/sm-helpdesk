import { expect, test } from 'vitest';
import { parseVideoUrl, videoPageUrl } from '@/modules/hdk/video';

// Разбор ссылки на видео (веха K1, задача 1; KB-37; план K1, решение 2): из ссылки остаются поставщик и
// идентификатор, адрес в документ не попадает. Запросов в сеть нет. Перечень разрешённых сайтов пуст до решения
// владельца, поэтому разбор проверяется с явным списком.

const both = ['youtube', 'vimeo'] as const;

test('youtube and vimeo links give a provider and an id', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://m.youtube.com/shorts/dQw4w9WgXcQ',
  ])
    expect(parseVideoUrl(url, both), url).toEqual({ provider: 'youtube', videoId: 'dQw4w9WgXcQ' });
  for (const url of ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'])
    expect(parseVideoUrl(url, both), url).toEqual({ provider: 'vimeo', videoId: '76979871' });
});

test('empty list of allowed sites accepts no video', () => {
  expect(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
});

test('provider outside the list, http, foreign hosts, credentials and scripts give nothing', () => {
  expect(parseVideoUrl('https://vimeo.com/76979871', ['youtube'])).toBeNull();
  for (const url of [
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ',
    'https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=<script>',
    'https://www.youtube.com/watch?v=../../etc',
    'https://vimeo.com/channels/staff',
    ' https://youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com\\@evil.example/watch?v=dQw4w9WgXcQ',
  ])
    expect(parseVideoUrl(url, both), url).toBeNull();
});

test('page address is built from the provider code, not from the document', () => {
  expect(videoPageUrl('youtube', 'dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  expect(videoPageUrl('vimeo', '76979871')).toBe('https://vimeo.com/76979871');
});
