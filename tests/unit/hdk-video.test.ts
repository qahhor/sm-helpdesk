import { expect, test } from 'vitest';
import { VIDEO_PROVIDERS } from '@/modules/hdk/doc-rules';
import { parseVideoUrl, VIDEO_FRAME_ORIGINS, videoEmbedUrl, videoPageUrl } from '@/modules/hdk/video';

// Разбор ссылки на видео (веха K1, задача 1; KB-37; план K1, решение 2): из ссылки остаются поставщик и
// идентификатор, адрес в документ не попадает. Запросов в сеть нет. Перечень разрешённых сайтов: YouTube и Vimeo
// (решение владельца 0220, пункт 3); разбор с явным списком проверяет и сужение перечня.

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

test('allowed sites are youtube and vimeo; an empty list accepts no video', () => {
  expect(VIDEO_PROVIDERS).toEqual(['youtube', 'vimeo']);
  expect(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ provider: 'youtube', videoId: 'dQw4w9WgXcQ' });
  expect(parseVideoUrl('https://vimeo.com/76979871')).toEqual({ provider: 'vimeo', videoId: '76979871' });
  expect(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', [])).toBeNull();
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

// Вредные ссылки на видео с утверждённым перечнем (решение 0220): из ссылки не уходит ничего, кроме кода поставщика и
// идентификатора из букв и цифр, поэтому адрес кадра нельзя подменить ни узлом, ни путём, ни параметрами.
test('harmful video links give nothing with the approved list', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ%22%20onload%3D%22alert(1)',
    'https://www.youtube.com/embed/dQw4w9WgXcQ"onload="alert(1)',
    'https://www.youtube.com/embed/..%2F..%2Fevil',
    'https://www.youtube.com/embed/dQw4w9WgXcQ/extra',
    'https://youtu.be/dQw4w9WgXcQ/../../evil',
    'https://youtu.be/',
    'https://www.youtube.com/watch',
    'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://youtube-nocookie.com.evil.example/embed/dQw4w9WgXcQ',
    'https://player.vimeo.com/video/76979871/../../evil',
    'https://player.vimeo.com.evil.example/video/76979871',
    'https://vimeo.com/76979871abc',
    'https://vimeo.com/12345',
    'https://evil.example/?u=https://vimeo.com/76979871',
    'data:text/html,<iframe src=https://www.youtube.com/embed/dQw4w9WgXcQ>',
    'javascript:alert(1)',
    'file:///etc/passwd',
    '//www.youtube.com/watch?v=dQw4w9WgXcQ',
    '/ru/help/a/1',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ\n',
    'https://www.youtube.com/watch?v=' + 'a'.repeat(40),
  ])
    expect(parseVideoUrl(url), url).toBeNull();
});

test('page address is built from the provider code, not from the document', () => {
  expect(videoPageUrl('youtube', 'dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  expect(videoPageUrl('vimeo', '76979871')).toBe('https://vimeo.com/76979871');
});

test('frame address uses youtube-nocookie and the vimeo player only, built from the provider code', () => {
  expect(videoEmbedUrl('youtube', 'dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1');
  expect(videoEmbedUrl('vimeo', '76979871')).toBe('https://player.vimeo.com/video/76979871?autoplay=1&dnt=1');
  // Идентификатор кодируется: даже если бы непроверенное значение дошло сюда, оно осталось бы частью пути.
  expect(videoEmbedUrl('youtube', 'a/b?c')).toBe('https://www.youtube-nocookie.com/embed/a%2Fb%3Fc?autoplay=1');
  expect(VIDEO_FRAME_ORIGINS).toEqual(['https://www.youtube-nocookie.com', 'https://player.vimeo.com']);
  for (const provider of ['youtube', 'vimeo'] as const) expect(VIDEO_FRAME_ORIGINS).toContain(new URL(videoEmbedUrl(provider, 'abcdef')).origin);
});
