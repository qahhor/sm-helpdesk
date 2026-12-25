'use client';

import { useContext, useEffect, useRef, useState } from 'react';
import type { ReleaseSummary, ReleaseView } from '@/modules/hdk/api/release-reader';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { isLocale } from '@/i18n/locales';
import { releaseDate, ReleaseContent } from '@/ui/reader/ReleaseContent';
import { useWidget } from './session';
import { ReleaseCountContext } from './WidgetFrame';
import { PageTitle } from '@/ui/components/typography';

type Releases = { items: ReleaseSummary[]; unread: number; subscribed: boolean };

export function WhatsNewView() {
  const { request, locale: pageLocale, labels, hints, renewing } = useWidget();
  const locale = isLocale(pageLocale) ? pageLocale : 'ru';
  const count = useContext(ReleaseCountContext);
  const [list, setList] = useState<Releases>();
  const [detail, setDetail] = useState<ReleaseView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const focus = useRef<HTMLButtonElement>(null);
  const words = Object.fromEntries(Object.entries(labels).filter(([key]) => key.startsWith('release.')).map(([key, value]) => [key.slice(8), value]));
  useEffect(() => {
    if (renewing) return;
    let current = true;
    void request(`/api/embed/whats-new?locale=${locale}`).then(async (response) => {
      if (!response.ok) throw new Error();
      const result: Releases = await response.json();
      if (current) { setList(result); count(result.unread); setError(false); }
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [locale, request, count, renewing]);
  useEffect(() => { if (detail) focus.current?.focus(); }, [detail]);
  async function apply(body: { action: 'open'; version: string } | { action: 'subscribe'; subscribed: boolean }) {
    if (!list || busy) return;
    setBusy(true);
    setError(false);
    try {
      const response = await request('/api/embed/whats-new', { body: body.action === 'open' ? { ...body, locale, module: hints.module } : body });
      if (!response.ok) throw new Error();
      if (body.action === 'subscribe') setList({ ...list, subscribed: body.subscribed });
      else {
        const { release }: { release: ReleaseView } = await response.json();
        const items = list.items.map((i) => i.version === release.version ? { ...i, read: true } : i);
        const unread = items.filter((i) => !i.read).length;
        setList({ ...list, items, unread }); count(unread); setDetail(release);
      }
    } catch { setError(true); } finally { setBusy(false); }
  }
  if (detail) return <>
    <Button ref={focus} variant="secondary" onClick={() => setDetail(undefined)}>{words.back}</Button>
    <ReleaseContent release={detail} labels={words} locale={locale} external />
  </>;
  return <>
    <PageTitle>{words.title}</PageTitle>
    {error && <p role="alert">{words.error}</p>}
    {!list && !error && <p role="status">{words.loading}</p>}
    {list && <>
      {!list.items.length && <p>{words.empty}</p>}
      <ul className="flex flex-col gap-2">{list.items.map((r) => <li key={r.version}>
        <Card asChild className="min-h-control w-full p-3 text-start"><button type="button" disabled={busy}
          onClick={() => void apply({ action: 'open', version: r.version })}>
          <span className="block text-sm text-secondary-foreground">{r.version} · {releaseDate(r.releasedAt, locale)}{!r.read && <> · {words.unread}</>}</span>
          <span lang={r.locale} className="font-semibold">{r.title}</span>
        </button></Card>
      </li>)}</ul>
      <Button variant="secondary" disabled={busy} onClick={() => void apply({ action: 'subscribe', subscribed: !list.subscribed })}>{list.subscribed ? words.unsubscribe : words.subscribe}</Button>
    </>}
  </>;
}
