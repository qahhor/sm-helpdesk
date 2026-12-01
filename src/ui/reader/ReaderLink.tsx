import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * Ссылка на страницу справки. Адрес приходит уже с языком: его строит единственный построитель адресов
 * (src/modules/hdk/urls.ts), поэтому ссылка портала с подстановкой языка (@/i18n/navigation) здесь не подходит.
 * Заранее страницы не подгружаются: список статей не должен давать по запросу на каждую строку.
 */
export function ReaderLink({ href, ...props }: Omit<ComponentProps<typeof NextLink>, 'href' | 'prefetch'> & { href: string }) {
  return <NextLink href={href} prefetch={false} {...props} />;
}
