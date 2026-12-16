/**
 * ACG Secrets.HK season table reader.
 *
 * A season page carries one JSON-LD ItemList with names, alternate names,
 * genres, staff and start dates, plus one HTML card per show with the
 * new/sequel mark and the broadcast slot. The parser joins both by anime id.
 * Seasons before 202610 are never fetched.
 */

/** First season this plugin fetches; older seasons stay out of the database. */
export const MIN_SEASON = '202610'

/** Base URL of the public season table. */
const BANGUMI_URL = 'https://acgsecrets.hk/bangumi/'

/** Decode HTML entities; titles and names come from remote HTML. */
function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return named[body.toLowerCase()] ?? whole
  })
}

/** Strip tags, decode entities and collapse whitespace. */
function cleanText(html) {
  return decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** Quarter code (`202701`) from a date's year and month. */
export function quarterOf(date = new Date()) {
  const month = date.getMonth()
  const quarter = String(Math.floor(month / 3) * 3 + 1).padStart(2, '0')
  return `${date.getFullYear()}${quarter}`
}

/** The quarter after one `yyyyqq` code. */
export function nextQuarter(code) {
  let year = Number(code.slice(0, 4))
  let month = Number(code.slice(4, 6)) + 3
  if (month > 12) {
    month -= 12
    year += 1
  }
  return `${year}${String(month).padStart(2, '0')}`
}

/**
 * Seasons offered by the page: from 202610 through the next quarter after
 * today, so the upcoming table is selectable and old tables never are.
 * @param now - clock used to pick the range end.
 */
export function seasonCodes(now = new Date()) {
  const end = nextQuarter(quarterOf(now))
  const codes = []
  for (let code = MIN_SEASON; code <= end; code = nextQuarter(code)) codes.push(code)
  return codes
}

/** Validate a requested season and keep it inside the supported range. */
export function isSupportedSeason(season, now = new Date()) {
  return /^\d{6}$/.test(String(season)) && String(season) >= MIN_SEASON && String(season) <= nextQuarter(quarterOf(now))
}

/** Parse the HTML of one season page into anime rows. */
export function parseSeasonHtml(html) {
  const source = String(html ?? '')
  let list = []
  const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(source)
  if (block !== null) {
    try {
      const parsed = JSON.parse(block[1])
      if (Array.isArray(parsed?.itemListElement)) list = parsed.itemListElement
    } catch {
      list = []
    }
  }
  const ldById = new Map()
  for (const item of list) {
    const match = /\/anime\/(\d+)\/?/.exec(String(item.url ?? ''))
    if (match !== null) ldById.set(match[1], item)
  }

  // Chinese genre labels from the page's filter buttons.
  const genreLabels = new Map()
  const genreRe = /target-class="anime-genre-([A-Za-z0-9]+)"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/g
  for (const match of source.matchAll(genreRe)) genreLabels.set(match[1], decodeEntities(match[2]).trim())

  const cards = source.split(/<div class="CV-search acgs-card /).slice(1)
  const rows = []
  cards.forEach((raw, index) => {
    const head = raw.slice(0, Math.max(0, raw.indexOf('>')))
    const idMatch = /acgs-bangumi-data-id="anime-(\d+)"/.exec(raw)
    if (idMatch === null) return
    const animeId = idMatch[1]
    const card = ldById.get(animeId) ?? {}
    const nameMatch = /<div class="anime_name">([^<]*)<\/div>/.exec(raw)
    const titleZh = cleanText(nameMatch?.[1] ?? card.name ?? '')
    const imageMatch = /<img[^>]+src="([^"]+)"/.exec(raw)
    const imageUrl = imageMatch?.[1] ?? (typeof card.image === 'string' ? card.image : (card.image?.[0]?.url ?? ''))
    const kindNew = /\banime-type-new\b/.test(head)
    const kindContinue = /\banime-type-continue\b/.test(head) || /\bacgs-anime-continue\b/.test(head)
    const genreKeys = [...new Set([...head.matchAll(/anime-genre-([A-Za-z0-9]+)/g)].map(m => m[1]))]
    const genres = genreKeys.map(key => genreLabels.get(key) ?? key)
    // The visible variant without `hide` is today's; fall back to the first one.
    const airdateBlock = /<div class="anime_airdate time_today[^"]*"[^>]*>([^<]*)<\/div>/.exec(raw)
      ?? /<div class="anime_airdate"[^>]*>([^<]*)<\/div>/.exec(raw)
    const airDateText = cleanText(airdateBlock?.[1] ?? '')
    const tsMatch = /acgs-data="(\d{10,})"/.exec(raw)
    const airTimestamp = tsMatch === null ? null : Number(tsMatch[1])
    const airtimeBlock = /<div class="anime_airtime time_today[^"]*"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(raw)
      ?? /<div class="anime_airtime[^"]*"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(raw)
    const dayMatch = airtimeBlock === null ? null : /<div class="day">([^<]*)/.exec(airtimeBlock[1])
    const timeMatch = airtimeBlock === null ? null : /<div class="time">([^<]*)/.exec(airtimeBlock[1])
    const alternateNames = Array.isArray(card.alternateName)
      ? card.alternateName.filter(name => typeof name === 'string' && name.trim() !== '').map(name => name.trim())
      : []
    rows.push({
      animeId,
      sortOrder: index,
      titleZh,
      titleOriginal: alternateNames[0] ?? '',
      alternateNames,
      imageUrl,
      kind: kindContinue ? 'continue' : kindNew ? 'new' : '',
      airDateText,
      airTimestamp,
      airDay: cleanText(dayMatch?.[1] ?? ''),
      airTime: cleanText(timeMatch?.[1] ?? ''),
      startDate: typeof card.startDate === 'string' ? card.startDate : '',
      genres,
      genreKeys,
      siteUrl: typeof card.url === 'string' ? card.url : `https://acgsecrets.hk/anime/${animeId}/`,
      extra: {
        author: card.author ?? null,
        director: card.director ?? null,
        productionCompany: card.productionCompany ?? null,
        numberOfEpisodes: card.numberOfEpisodes ?? null,
        numberOfSeasons: card.numberOfSeasons ?? null,
        sameAs: card.sameAs ?? null,
      },
    })
  })
  return rows.filter(row => row.titleZh !== '')
}

/** Extract `<original>` from a detail page title like `中文名 (原名)`. */
function originalFromDetail(html) {
  const meta = /<meta property="og:title" content="([^"]*)"/.exec(String(html))
  const title = meta === null ? (/<title>([^<]*)<\/title>/.exec(String(html))?.[1] ?? '') : decodeEntities(meta[1])
  const match = /^(.*?)\s*[（(]([^()（）]+)[)）]\s*$/.exec(title.trim())
  return match === null ? '' : decodeEntities(match[2]).trim()
}

/** Fetch a season table and fill in the original title for cards without JSON-LD. */
export async function fetchSeasonAnime(season, { timeoutMs = 30_000 } = {}) {
  if (!isSupportedSeason(season)) throw new Error(`season ${season} is outside the supported range`)
  const response = await fetch(`${BANGUMI_URL}${season}/`, {
    headers: { 'user-agent': 'Mozilla/5.0 dsh-qbittorrent-rss' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`ACG Secrets ${season} answered HTTP ${response.status}`)
  const html = await response.text()
  const titleMatch = /<title>([^<]*)<\/title>/.exec(html)
  const items = parseSeasonHtml(html)
  // Cards outside the JSON-LD list (cross-season carries) lack an original name.
  await Promise.all(items.filter(item => item.titleOriginal === '').map(async (item) => {
    try {
      const detail = await fetch(`https://acgsecrets.hk/anime/${item.animeId}/`, {
        headers: { 'user-agent': 'Mozilla/5.0 dsh-qbittorrent-rss' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (detail.ok) item.titleOriginal = originalFromDetail(await detail.text())
    } catch {
      // A missing original name does not hide the rest of the season.
    }
  }))
  return { season, title: cleanText(titleMatch?.[1] ?? ''), items }
}
