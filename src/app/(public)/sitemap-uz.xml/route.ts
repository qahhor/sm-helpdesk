import { localeSitemap } from '../locale-sitemap';

export function GET(request: Request) {
  return localeSitemap(request, 'uz');
}
