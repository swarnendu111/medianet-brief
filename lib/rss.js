// Minimal RSS and Atom parser with no dependencies. Good enough for headlines, links, dates and summaries.
import { fetchWithTimeout } from './http.js';

function decode(s) {
  return (s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#8217;/g, "'").replace(/&#8216;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"').replace(/&#8211;|&#8212;/g, '-').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

export function parseFeed(xml, sourceName) {
  const items = [];
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const re = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  const blocks = xml.match(re) || [];
  for (const b of blocks.slice(0, 40)) {
    const title = decode(tag(b, 'title')).replace(/\s+via @\w+(,\s*@\w+)*\s*$/i, '').trim();
    let link = '';
    if (isAtom) {
      const m = b.match(/<link[^>]*href="([^"]+)"/i);
      link = m ? m[1] : '';
    } else {
      link = decode(tag(b, 'link')) || decode(tag(b, 'guid'));
    }
    const date = decode(tag(b, isAtom ? 'updated' : 'pubDate')) || decode(tag(b, 'dc:date')) || decode(tag(b, 'published'));
    const summary = decode(tag(b, isAtom ? 'summary' : 'description')).slice(0, 300);
    if (title && link) items.push({ title, url: link, date: date ? new Date(date).toISOString() : null, summary, source: sourceName });
  }
  return items;
}

export async function fetchFeed(feed, ms = 4500) {
  const started = Date.now();
  try {
    const r = await fetchWithTimeout(feed.rss, { headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } }, ms);
    if (!r.ok) return { name: feed.name, ok: false, status: r.status, items: [], ms: Date.now() - started };
    const xml = await r.text();
    const items = parseFeed(xml, feed.name).map(i => ({ ...i, tier: feed.tier, group: feed.group }));
    return { name: feed.name, ok: true, status: r.status, items, ms: Date.now() - started };
  } catch (e) {
    return { name: feed.name, ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout' : e.message, items: [], ms: Date.now() - started };
  }
}
