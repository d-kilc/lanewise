import { z } from 'zod';
import type { FetchLike } from '../routing/types';
import { userAgent } from '../user-agent';
import type { About, PlaceGuide } from './types';

const Entities = z.object({
  entities: z.record(
    z.string(),
    z.object({
      // An empty list, not an object, when there are none.
      descriptions: z.unknown(),
      sitelinks: z.unknown(),
    }),
  ),
});
const English = z.object({ en: z.object({ value: z.string() }) });
const Article = z.object({ enwiki: z.object({ title: z.string() }) });
const Summary = z.object({
  type: z.string(),
  extract: z.string(),
  content_urls: z.object({ desktop: z.object({ page: z.url({ protocol: /^https$/ }) }) }),
});

/**
 * Short texts about places. Wikidata gives one line for many places in a single call, and says which
 * English article belongs to a castle whose name is in Dutch. Its text is free of rights. Wikipedia's
 * is under CC BY-SA 4.0, so it is always shown with a link to the article.
 */
export function createWikimediaGuide(
  options: { fetch?: FetchLike; baseUrl?: string | undefined } = {},
): PlaceGuide {
  const doFetch: FetchLike = options.fetch ?? fetch;
  const [wikidata, wikipedia] = options.baseUrl
    ? [`${options.baseUrl}/wikidata`, `${options.baseUrl}/wikipedia`]
    : ['https://www.wikidata.org', 'https://en.wikipedia.org'];
  const get = async (url: string): Promise<unknown> => {
    const response = await doFetch(url, {
      headers: { 'User-Agent': userAgent() },
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Wikimedia answered ${response.status}`);
    return response.json();
  };

  return {
    async brief(ids) {
      const found = new Map<string, { brief: About | null; article: string | null }>();
      const asked = [...new Set(ids)].filter((id) => /^Q\d+$/.test(id)).slice(0, 50);
      if (asked.length === 0) return found;
      const query = new URLSearchParams({
        action: 'wbgetentities',
        format: 'json',
        ids: asked.join('|'),
        props: 'descriptions|sitelinks',
        languages: 'en',
        sitefilter: 'enwiki',
      });
      const { entities } = Entities.parse(await get(`${wikidata}/w/api.php?${query}`));
      for (const [id, entity] of Object.entries(entities)) {
        const text = English.safeParse(entity.descriptions).data?.en.value;
        found.set(id, {
          brief: text
            ? { text: tidy(text, 160), source: 'Wikidata', url: `https://www.wikidata.org/wiki/${id}` }
            : null,
          article: Article.safeParse(entity.sitelinks).data?.enwiki.title ?? null,
        });
      }
      return found;
    },

    async article(title) {
      const body = await get(
        `${wikipedia}/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(' ', '_'))}`,
      );
      if (body === null) return null;
      const { type, extract, content_urls } = Summary.parse(body);
      // A page that only lists other pages says nothing about this place.
      if (type !== 'standard' || !extract.trim()) return null;
      return { text: tidy(extract, 260), source: 'Wikipedia', url: content_urls.desktop.page };
    },
  };
}

/** Whole sentences up to a length, or a cut marked with dots if the first one is longer. */
export function tidy(text: string, most: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= most) return clean;
  let end = 0;
  // Not after an initial or a short form, as in "J. Smith" or "St. Mary".
  for (const match of clean.matchAll(/(?<=\p{L}{3}|\d|\))[.!?](?=\s\p{Lu})/gu)) {
    if (match.index + 1 > most) break;
    end = match.index + 1;
  }
  return end > 40 ? clean.slice(0, end) : `${clean.slice(0, clean.lastIndexOf(' ', most))}…`;
}
