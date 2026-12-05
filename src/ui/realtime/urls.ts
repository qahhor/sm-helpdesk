// Адреса потока событий (веха C0). Отдельный модуль без 'use client': их вызывают и серверные страницы, а функцию из
// клиентского модуля сервер вызвать не может.

export const ticketStreamUrl = (number: number) => `/api/stream?topic=ticket&ticket=${number}`;
export const QUEUE_STREAM_URL = '/api/stream?topic=queue';
