/**
 * Minimal RSS/Atom article reader for subscribed feeds.
 *
 * The plugin keeps its own link history in MySQL, so it reads the feed XML
 * directly instead of depending on qBittorrent's limited article cache. Only
 * the fields needed to identify a release and re-download it are parsed:
 * title, link, magnet/torrent URL, and publication time.
 */

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Decode the XML entities a feed title or URL carries. */
export function decodeXml(text) {
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITY[body.toLowerCase()] ?? whole
  })
}

/** Strip tags and normalize whitespace from a CDATA or escaped XML fragment. */
function textOf(inner) {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(inner)
  const raw = cdata ? cdata[1] : decodeXml(inner)
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** First matching tag's text inside an item block. */
function tagText(block, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = re.exec(block)
  return m ? textOf(m[1]) : ''
}

/** An attribute value from a tag, e.g. an enclosure URL. */
function attrOf(block, tag, attr) {
  const re = new RegExp(`<${tag}\\b[^>]*\\b${attr}\\s*=\\s*([\"'])(.*?)\\1`, 'i')
  const m = re.exec(block)
  return m ? decodeXml(m[2]).trim() : ''
}

/**
 * Parse one RSS or Atom document into release rows.
 * @param xml - feed body.
 * @returns rows sorted newest first; rows without a title or link are dropped.
 */
export function parseFeedArticles(xml) {
  const text = String(xml ?? '')
  const blocks = []
  for (const re of [/<item\b[^>]*>([\s\S]*?)<\/item>/gi, /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi]) {
    for (const m of text.matchAll(re)) blocks.push(m[1])
  }
  const rows = []
  for (const block of blocks) {
    const title = tagText(block, 'title')
    const link = tagText(block, 'link') || tagText(block, 'id') || attrOf(block, 'link', 'href')
    const enclosure = attrOf(block, 'enclosure', 'url')
    const magnet = enclosure !== '' ? enclosure : (link.startsWith('magnet:') ? link : '')
    const timeText = tagText(block, 'pubDate') || tagText(block, 'published') || tagText(block, 'updated') || tagText(block, 'date')
    const time = Date.parse(timeText)
    if (title === '' || (link === '' && magnet === '')) continue
    rows.push({
      id: link || magnet,
      title,
      link,
      magnet,
      time: Number.isFinite(time) ? time : Date.now(),
    })
  }
  rows.sort((left, right) => right.time - left.time)
  return rows
}

/**
 * Fetch one feed and parse its articles.
 * @param url - feed URL from the qBittorrent RSS tree.
 * @param options - timeout in milliseconds.
 * @returns parsed rows; throws on HTTP or network failure.
 */
export async function fetchFeedArticles(url, { timeoutMs = 20_000 } = {}) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 dsh-qbittorrent-rss' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`feed ${url} answered HTTP ${response.status}`)
  return parseFeedArticles(await response.text())
}
