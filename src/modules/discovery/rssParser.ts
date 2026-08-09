import { XMLParser } from "fast-xml-parser";

/** A single normalized feed entry, before candidate mapping. */
export interface FeedEntry {
  title: string;
  link: string | null;
  summary: string | null;
  /** Raw date string as the feed provided it (RSS pubDate / Atom updated). */
  publishedAt: string | null;
}

interface RssItem {
  title?: unknown;
  link?: unknown;
  description?: unknown;
  pubDate?: unknown;
  published?: unknown;
  "dc:date"?: unknown;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
});

/**
 * Parse an RSS 2.0, RSS 1.0/RDF, or Atom feed document into uniform entries.
 * Returns [] for documents that are not a feed we understand.
 */
export function parseFeedXml(xml: string): FeedEntry[] {
  let doc: Record<string, unknown>;
  try {
    doc = xmlParser.parse(xml) as Record<string, unknown>;
  } catch {
    return [];
  }

  if (doc.rss && typeof doc.rss === "object") {
    const channel = (doc.rss as { channel?: unknown }).channel;
    if (!channel || typeof channel !== "object") return [];
    return asArray((channel as { item?: unknown }).item).map(toRssEntry);
  }

  if (doc.feed && typeof doc.feed === "object") {
    return asArray((doc.feed as { entry?: unknown }).entry).map(toAtomEntry);
  }

  // RSS 1.0: <rdf:RDF><item>...</item></rdf:RDF>
  if (doc.RDF && typeof doc.RDF === "object") {
    return asArray((doc.RDF as { item?: unknown }).item).map(toRssEntry);
  }

  return [];
}

function toRssEntry(item: unknown): FeedEntry {
  const raw = (item ?? {}) as RssItem;
  const title = textOf(raw.title) ?? "";
  const publishedAt = textOf(raw.pubDate) ?? textOf(raw.published) ?? textOf(raw["dc:date"]);
  return {
    title: title.trim(),
    link: textOf(raw.link),
    summary: textOf(raw.description),
    publishedAt,
  };
}

function toAtomEntry(entry: unknown): FeedEntry {
  const raw = (entry ?? {}) as Record<string, unknown>;
  return {
    title: (textOf(raw.title) ?? "").trim(),
    link: extractAtomLink(raw.link),
    summary: textOf(raw.summary) ?? textOf(raw.content),
    // <published> is the first-submission date (freshness); <updated> is the
    // last-revision date, which arXiv bumps on every edit.
    publishedAt: textOf(raw.published) ?? textOf(raw.updated),
  };
}

/** Atom links carry the href as an attribute; prefer rel="alternate". */
function extractAtomLink(link: unknown): string | null {
  const links = asArray<Record<string, unknown>>(link);
  for (const l of links) {
    if (typeof l["@_rel"] !== "string" || typeof l["@_href"] !== "string") continue;
    if (l["@_rel"] === "alternate") return l["@_href"] as string;
  }
  for (const l of links) {
    const href = l["@_href"];
    if (typeof href === "string" && href.startsWith("http")) return href;
  }
  return null;
}

/** fast-xml-parser returns single objects or arrays depending on the doc. */
function asArray<T>(value: unknown): T[] {
  if (value == null) return [];
  return (Array.isArray(value) ? value : [value]) as T[];
}

/** Text nodes are strings, or { "#text": string } when they carry attributes. */
function textOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const text = (value as { "#text"?: unknown })["#text"];
    if (typeof text === "string") return text;
  }
  return null;
}
