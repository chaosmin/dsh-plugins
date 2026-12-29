/**
 * Host half of the qBittorrent RSS bundle.
 *
 * One connector talks to the qBittorrent Web API of the NAS, one same-origin HTTP
 * API serves the sidebar page in the browser, and one agent tool exposes the very
 * same operations to the model — the page and the tool call one implementation.
 *
 * qBittorrent 5.x reads POST parameters from the request body, not the query
 * string, so every mutation is sent form-encoded.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAnimeStore, linkHash, infoHashOf, MYSQL_URL_ENV } from './anime-store.js'
import { fetchSeasonAnime, seasonCodes, isSupportedSeason } from './anime-source.js'
import { fetchFeedArticles } from './rss-feed.js'

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const ENV_FILES = [path.resolve(PLUGIN_DIR, '..', '..', '.env'), path.resolve(PLUGIN_DIR, '.env')]
const ENV_VALUES = new Map()

/** Read one name from a dotenv file, without touching the rest of the file. */
function readEnvFile(file, name) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    let value = ''
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
      if (match !== null && match[1] === name) value = match[2].replace(/^(['"])(.*)\1$/, '$2')
    }
    return value
  } catch {
    return ''
  }
}

/** Environment value: process env first, then the repo-local .env files (never committed). */
function envValue(name) {
  const direct = process.env[name]
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
  if (ENV_VALUES.has(name)) return ENV_VALUES.get(name)
  let value = ''
  for (const file of ENV_FILES) {
    const found = readEnvFile(file, name)
    if (found !== '') value = found
  }
  ENV_VALUES.set(name, value)
  return value
}

/**
 * Fallback when the row sets no baseUrl: the `QBT_BASE_URL` environment variable,
 * then a local qBittorrent. Put the real address in your profile's cordis.patch.yml.
 */
const DEFAULT_BASE_URL = envValue('QBT_BASE_URL') || 'http://localhost:8080'

/** Upper bound for one qBittorrent round trip. */
const DEFAULT_TIMEOUT_MS = 12_000

/** Route namespace owned by this bundle; nothing else may register under it. */
const ROUTE_ROOT = '/qbittorrent-rss'

/** The browser-facing JSON API under {@link ROUTE_ROOT}. */
const API_ROOT = `${ROUTE_ROOT}/api`

/** Credential record holding the optional Web UI login (`<scope>/<id>`). */
const CREDENTIAL_KEY = 'qbittorrent-rss/webui'

/** Credential record holding the qBittorrent address configured from the plugin page. */
const SETTINGS_KEY = 'qbittorrent-rss/settings'

/** A request body above this many bytes is refused unread. */
const MAX_BODY_BYTES = 64 * 1024

/** Host services this plugin cannot work without: the route carrier, the tool registry, and the trust fence. */
export const inject = ['webServer', 'tools', 'connection']

/** Path of the RSS tree, relative to the configured base URL. */
const RSS_ITEMS = '/api/v2/rss/items'
const RSS_RULES = '/api/v2/rss/rules'

/** A failure this plugin states deliberately, carrying a code the UI localizes. */
class QbError extends Error {
  /**
   * @param code - stable failure code, such as `qb/duplicate-feed`.
   * @param message - human-readable detail, normally qBittorrent's own text.
   * @param status - HTTP status of the qBittorrent response, when there was one.
   * @param details - extra facts the page interpolates, such as the conflicting rule name.
   */
  constructor(code, message, status, details) {
    super(message)
    this.name = 'QbError'
    this.code = code
    this.status = status
    this.details = details
  }
}

/** Coerce a configured URL into `scheme://host[:port][/path]` without a trailing slash. */
function normalizeBaseUrl(value) {
  const text = typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULT_BASE_URL
  let url
  try {
    url = new URL(text)
  } catch {
    throw new QbError('qb/invalid-base-url', `baseUrl is not a valid URL: ${text}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new QbError('qb/invalid-base-url', `baseUrl must use http or https: ${text}`)
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/** Positive millisecond budget from configuration, falling back to the default. */
function timeoutOf(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS
}

/** Reject a feed path that qBittorrent would read as a different tree. */
function assertItemPath(value, field) {
  if (typeof value !== 'string') throw new QbError('qb/invalid-argument', `${field} must be a string`)
  const path = value.trim()
  if (path === '') throw new QbError('qb/invalid-argument', `${field} must not be empty`)
  if (path.startsWith('/') || path.endsWith('/')) {
    throw new QbError('qb/invalid-argument', `${field} must not start or end with "/": ${value}`)
  }
  if (path.split('/').some(segment => segment.trim() === '' || segment === '.' || segment === '..')) {
    throw new QbError('qb/invalid-argument', `${field} contains an empty or relative segment: ${value}`)
  }
  return path
}

/** The one rule object qBittorrent accepts for a rule it has never seen. */
function defaultRule() {
  return {
    enabled: true,
    mustContain: '',
    mustNotContain: '',
    useRegex: false,
    episodeFilter: '',
    smartFilter: false,
    affectedFeeds: [],
    ignoreDays: 0,
    addPaused: false,
    assignedCategory: '',
    savePath: '/Downloads',
    priority: 0,
    torrentContentLayout: 'Original',
  }
}

/** A trailing season marker names the same show, not a different subscription. */
const SEASON_SUFFIX = /\s*(?:s\d{1,2}|season\s*\d{1,2}|第[0-9一二三四五六七八九十]+[季部]|part\s*\d{1,2})$/u

/**
 * Identity of the show a rule subscribes to: width- and case-insensitive, with
 * every trailing season marker dropped, so "X" and "X S01" collide.
 * @param value - a rule name as qBittorrent stores it.
 * @returns the comparable key.
 */
function showKey(value) {
  let text = String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
  for (let previous = ''; previous !== text;) {
    previous = text
    text = text.replace(SEASON_SUFFIX, '').trim()
  }
  return text.replace(/\s+/gu, '')
}

/**
 * Identity of a `mustContain` filter, so two rules that would download the same
 * articles are recognized as one subscription.
 * @param value - a rule's mustContain text.
 * @returns the comparable key, empty when the filter is empty.
 */
function filterKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
}

/**
 * Episode label in a torrent or article title: `S02E03`, `[07]`, `第7话`, or
 * ` - 7`. Returns a zero-padded label, or undefined when the title names none.
 * @param title - a torrent name or RSS article title.
 */
function episodeOf(title) {
  const text = String(title ?? '')
  const season = /[Ss](\d{1,2})[Ee](\d{1,3})/.exec(text)
  if (season !== null) return `S${season[1].padStart(2, '0')}E${season[2].padStart(2, '0')}`
  const bracket = /\[(\d{1,3})\]/.exec(text)
  if (bracket !== null) return bracket[1].padStart(2, '0')
  const chinese = /第\s*(\d{1,3})\s*[集话話]/.exec(text)
  if (chinese !== null) return chinese[1].padStart(2, '0')
  const dashed = /\s-\s*(\d{1,3})(?=\s|\[|$)/.exec(text)
  if (dashed !== null) return dashed[1].padStart(2, '0')
  return undefined
}

/** Numeric episode from a release title, for comparing feeds. */
function episodeNumberFromTitle(title) {
  const label = episodeOf(title)
  if (label === undefined) return undefined
  if (/^\d+$/.test(label)) return Number(label)
  const match = /^S\d+E(\d+)$/.exec(label)
  return match === null ? undefined : Number(match[1])
}

/** Display name embedded in a magnet link, when present. */
function magnetDisplayName(magnet) {
  const match = /[?&]dn=([^&]*)/i.exec(String(magnet ?? ''))
  if (match === null || match[1] === '') return ''
  try {
    return decodeURIComponent(match[1].replace(/\+/g, ' ')).trim()
  } catch {
    return ''
  }
}

/** Nearest Sonarr season to a feed article, by publication and air dates. */
function nearestSonarrSeason(time, episodes) {
  if (!Number.isFinite(time)) return null
  let best = null
  let bestDistance = Infinity
  for (const episode of episodes) {
    if ((episode.seasonNumber ?? 0) <= 0) continue
    const air = Date.parse(String(episode.airDateUtc ?? ''))
    if (!Number.isFinite(air)) continue
    const distance = Math.abs(air - time)
    if (distance < bestDistance) {
      bestDistance = distance
      best = episode.seasonNumber
    }
  }
  return bestDistance <= 45 * 24 * 60 * 60 * 1000 ? best : null
}

/**
 * Release titles whose episode Sonarr already imported. Handles both
 * season-relative numbering and long-running absolute numbering (where a
 * second season's first release is `15` while Sonarr calls it S02E01).
 */
function importedHitTitles(hits, episodes) {
  const regular = (Array.isArray(episodes) ? episodes : []).filter(episode => (episode.seasonNumber ?? 0) > 0)
  const bySeason = new Map()
  for (const episode of regular) {
    const list = bySeason.get(episode.seasonNumber) ?? []
    list.push(episode)
    bySeason.set(episode.seasonNumber, list)
  }
  const assignments = []
  for (const hit of hits) {
    const label = episodeOf(hit.title)
    if (label === undefined) continue
    const explicit = /^S(\d+)E(\d+)$/.exec(label)
    if (explicit !== null) {
      assignments.push({
        hit,
        seasonNumber: Number(explicit[1]),
        episodeNumber: Number(explicit[2]),
      })
      continue
    }
    if (!/^\d+$/.test(label)) continue
    const seasonNumber = nearestSonarrSeason(hit.time, regular)
    if (seasonNumber === null) continue
    assignments.push({ hit, seasonNumber, numeric: Number(label) })
  }

  // Per season, decide whether release numbers are season-relative (offset 0)
  // or absolute (offset = earlier seasons' episode count).
  const offsets = new Map()
  const numericBySeason = new Map()
  for (const assignment of assignments) {
    if (assignment.numeric === undefined) continue
    const list = numericBySeason.get(assignment.seasonNumber) ?? []
    list.push(assignment)
    numericBySeason.set(assignment.seasonNumber, list)
  }
  for (const [seasonNumber, list] of numericBySeason) {
    const seasonEpisodes = bySeason.get(seasonNumber) ?? []
    const numbers = new Set(seasonEpisodes.map(episode => episode.episodeNumber))
    if (numbers.size === 0) continue
    const minEpisode = Math.min(...numbers)
    const minLabel = Math.min(...list.map(assignment => assignment.numeric))
    const cumulative = regular.filter(episode => episode.seasonNumber < seasonNumber).length
    const candidates = [...new Set([0, cumulative, Math.max(0, minLabel - minEpisode)])]
    let bestOffset = 0
    let bestScore = -1
    for (const offset of candidates) {
      const score = list.filter(assignment => numbers.has(assignment.numeric - offset)).length
      if (score > bestScore) {
        bestScore = score
        bestOffset = offset
      }
    }
    offsets.set(seasonNumber, bestOffset)
  }

  const excluded = new Set()
  for (const assignment of assignments) {
    const episodeNumber = assignment.episodeNumber
      ?? (assignment.numeric - (offsets.get(assignment.seasonNumber) ?? 0))
    const episode = regular.find(entry => entry.seasonNumber === assignment.seasonNumber
      && entry.episodeNumber === episodeNumber)
    if (episode?.hasFile === true) excluded.add(assignment.hit.title)
  }
  return excluded
}

/** Descending episode order, used for downloads added in the same second. */
function compareEpisodeDesc(left, right) {
  const key = (label) => {
    if (typeof label !== 'string') return [0, -1, '']
    const explicit = /^S(\d+)E(\d+)$/.exec(label)
    if (explicit !== null) return [Number(explicit[1]), Number(explicit[2]), label]
    if (/^\d+$/.test(label)) return [0, Number(label), label]
    return [0, -1, label]
  }
  const a = key(left)
  const b = key(right)
  return b[0] - a[0] || b[1] - a[1] || String(b[2]).localeCompare(String(a[2]))
}

/** Ranking facts for one feed's matching articles. */
function rankFacts(hits) {
  let newest = 0
  let latestEpisode = 0
  let latestAt = Infinity
  const labels = new Set()
  for (const article of hits) {
    if (Number.isFinite(article.time)) newest = Math.max(newest, article.time)
    const label = episodeOf(article.title)
    if (label === undefined) continue
    labels.add(label)
    const number = episodeNumberFromTitle(article.title)
    if (number === undefined) continue
    if (number > latestEpisode) {
      latestEpisode = number
      latestAt = article.time
    } else if (number === latestEpisode) {
      latestAt = Math.min(latestAt, article.time)
    }
  }
  return {
    latestEpisode,
    episodeCount: labels.size,
    latestAt: Number.isFinite(latestAt) ? latestAt : newest,
    newest,
  }
}

/**
 * Pick one feed: the feed with the newest/latest episode ("most complete")
 * first, then the one that released that episode earliest, then more matched
 * episodes, newest article, and a stable path order.
 */
function rankFeedCandidates(candidates) {
  const ranked = candidates.map(candidate => ({
    ...candidate,
    facts: rankFacts(candidate.hits),
  }))
  return ranked.sort((left, right) =>
    right.facts.latestEpisode - left.facts.latestEpisode
    || right.facts.episodeCount - left.facts.episodeCount
    || left.facts.latestAt - right.facts.latestAt
    || left.facts.newest - right.facts.newest
    || right.hits.length - left.hits.length
    || String(left.feed?.path ?? left.path ?? '').localeCompare(String(right.feed?.path ?? right.path ?? '')))
}

/** Compress episode labels into a readable list, e.g. `01–09, 12`. */
function formatEpisodes(labels) {
  const numeric = labels.filter(label => /^\d+$/.test(label)).map(Number).sort((left, right) => left - right)
  const others = labels.filter(label => !/^\d+$/.test(label)).sort()
  const parts = []
  for (let index = 0; index < numeric.length; index++) {
    const start = numeric[index]
    let end = start
    while (index + 1 < numeric.length && numeric[index + 1] === end + 1) {
      index += 1
      end = numeric[index]
    }
    parts.push(end > start ? `${String(start).padStart(2, '0')}–${String(end).padStart(2, '0')}` : String(start).padStart(2, '0'))
  }
  return [...parts, ...others].join(', ')
}

/** The most frequent non-empty value, or undefined. */
function mostCommonValue(values) {
  const counts = new Map()
  for (const value of values) {
    if (typeof value !== 'string' || value === '') continue
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  let best
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value
      bestCount = count
    }
  }
  return best
}

/**
 * Torrents a rule owns: it carries one of the rule's tags, or its name carries
 * every token of the rule's `mustContain`.
 * @param torrents - `torrents/info` rows.
 * @param rule - a stored auto-download rule.
 * @returns the matching torrents.
 */
function ownedTorrents(torrents, rule) {
  return (Array.isArray(torrents) ? torrents : []).filter(torrent => ruleOwnsTorrent(rule, torrent))
}

/** How far behind the newest release a feed may be and still count as current. */
const CURRENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Tokens that mark a batch release rather than a weekly episode. */
const BATCH_MARKERS = ['合集', 'Fin', '全集', '全话', 'Batch']

/** Case- and width-insensitive text used for every title comparison. */
function foldText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
}

/** The most frequent value, but only when at least half the sample carries it. */
function favourite(counts, total) {
  let best
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value
      bestCount = count
    }
  }
  return bestCount * 2 >= total ? best : undefined
}

/** The resolution token most of these titles share. */
function favouriteResolution(titles) {
  const counts = new Map()
  for (const title of titles) {
    const match = /\b(2160p|1080p|720p|480p|4k)\b/i.exec(title)
    if (match === null) continue
    const token = match[1].toLowerCase()
    counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  return favourite(counts, titles.length)
}

/** Language/subtitle bracket expressions in one release title. */
function languageExpressions(title) {
  const results = []
  const text = String(title ?? '')
  const pattern = /\[([^\]]{1,24})\]|【([^】]{1,24})】/g
  for (const match of text.matchAll(pattern)) {
    if (match.index === 0) continue // release group / channel prefix
    const inner = (match[1] ?? match[2] ?? '').trim()
    if (inner === '' || inner.includes('/')) continue
    if (/2160p|1080p|720p|480p|4k|hevc|avc|x26[45]|aac|flac|web|bdrip|bluray|mp4|mkv/i.test(inner)) continue
    if (!/简|繁|chs|cht|簡/i.test(inner)) continue
    results.push(inner)
  }
  return [...new Set(results)]
}

/** simplified, dual (simplified+traditional), or traditional language tag. */
function languageKind(text) {
  const lower = String(text ?? '').normalize('NFKC').toLowerCase()
  const simplified = lower.includes('chs') || lower.includes('简') || lower.includes('簡')
  const traditional = lower.includes('cht') || lower.includes('繁')
  if (simplified && traditional) return 'dual'
  if (simplified) return 'simplified'
  if (traditional) return 'traditional'
  return ''
}

/**
 * Language tags to filter for: simplified first, dual-sub next, traditional
 * only when no simplified release of this show exists.
 */
function preferredLanguageGroups(titles) {
  const byKind = { simplified: new Map(), dual: new Map(), traditional: new Map() }
  for (const title of titles) {
    for (const expression of languageExpressions(title)) {
      const kind = languageKind(expression)
      if (kind === '') continue
      const counts = byKind[kind]
      counts.set(expression, (counts.get(expression) ?? 0) + 1)
    }
  }
  for (const kind of ['simplified', 'dual', 'traditional']) {
    const counts = byKind[kind]
    if (counts.size === 0) continue
    return [...counts.keys()].sort((left, right) =>
      (counts.get(right) - counts.get(left)) || left.localeCompare(right))
  }
  return []
}

/**
 * The show name as the feed writes it, so a partial query does not become an
 * over-broad filter: the bracketed title group, or the name segment before the
 * episode marker, that contains what the user typed.
 * @param title - one article title from the chosen feed.
 * @param query - what the user typed.
 * @returns the show name, falling back to the query.
 */
function canonicalName(title, query) {
  const needle = foldText(query)
  for (const group of title.match(/\[[^\]]+\]/g) ?? []) {
    const inner = group.slice(1, -1)
    if (!foldText(inner).includes(needle)) continue
    for (const part of inner.split('/')) {
      if (foldText(part).includes(needle)) return part.trim()
    }
  }
  const head = title.replace(/^[[【][^\]】]*[\]】]/, '').split(/\s+-\s+\d/)[0]
  for (const part of head.split('/')) {
    if (!foldText(part).includes(needle)) continue
    const name = part.trim().replace(/^[★☆·・\s]+/, '')
    if (name !== '') return name
  }
  return query
}

/**
 * Compose the `mustContain` phrase: the query tokens plus the resolution and
 * language tokens this feed's releases share. qBittorrent matches every
 * space-separated token independently, so the order only aids the reader.
 */
function composeContain(query, resolution, language) {
  const tokens = []
  const seen = new Set()
  for (const token of [...query.split(/\s+/), resolution, language]) {
    if (typeof token !== 'string' || token.trim() === '') continue
    const key = token.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tokens.push(token.trim())
  }
  return tokens.join(' ')
}

/** Batch markers that appear among the matched titles, in house order. */
function batchMarkers(feeds) {
  return BATCH_MARKERS
    .filter(marker => feeds.some(feed => feed.hits.some(article => foldText(article.title).includes(foldText(marker)))))
    .join(' ')
}

/**
 * Tag every rule that shares a show name or a filter with another rule.
 * @param rows - projected rules, mutated in place.
 * @returns the same rows, each carrying `duplicateNames`.
 */
export function markDuplicates(rows) {
  const byShow = new Map()
  const byFilter = new Map()
  for (const row of rows) {
    const show = showKey(row.name)
    byShow.set(show, [...(byShow.get(show) ?? []), row.name])
    const filter = filterKey(row.mustContain)
    if (filter !== '') byFilter.set(filter, [...(byFilter.get(filter) ?? []), row.name])
  }
  for (const row of rows) {
    const names = new Set([
      ...(byShow.get(showKey(row.name)) ?? []),
      ...(byFilter.get(filterKey(row.mustContain)) ?? []),
    ])
    names.delete(row.name)
    row.duplicateNames = [...names].sort()
  }
  return rows
}

/** The rule fields this plugin is willing to change, keyed by their API names. */
const RULE_FIELDS = [
  'enabled', 'mustContain', 'mustNotContain', 'useRegex', 'episodeFilter', 'smartFilter',
  'savePath', 'assignedCategory', 'ignoreDays', 'priority', 'addPaused',
]

/**
 * Turn the nested `rss/items` payload into rows, keeping qBittorrent's order.
 * A node with a URL is a feed; anything else is a folder of further nodes.
 */
function flattenFeeds(tree, parent = '') {
  const rows = []
  for (const [name, node] of Object.entries(tree ?? {})) {
    if (node === null || typeof node !== 'object') continue
    const path = parent === '' ? name : `${parent}/${name}`
    const children = Object.entries(node).filter(([, child]) => child !== null && typeof child === 'object')
    if (typeof node.url === 'string' && node.url !== '') {
      rows.push({ kind: 'feed', name, path, folder: parent, url: node.url, uid: typeof node.uid === 'string' ? node.uid : null })
      continue
    }
    rows.push({ kind: 'folder', name, path, folder: parent, url: null, uid: null })
    if (children.length > 0) rows.push(...flattenFeeds(Object.fromEntries(children), path))
  }
  return rows
}

/** Project one stored rule onto the fields the page and the tool show. */
function projectRule(name, rule) {
  const projected = { name }
  for (const field of RULE_FIELDS) projected[field] = rule?.[field]
  projected.affectedFeeds = Array.isArray(rule?.affectedFeeds)
    ? rule.affectedFeeds.filter(url => typeof url === 'string' && url !== '')
    : []
  projected.lastMatch = typeof rule?.lastMatch === 'string' ? rule.lastMatch : ''
  return projected
}

/** Normalize a title for Sonarr series matching (width, case, punctuation and year). */
function normSeriesTitle(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/\(\d{4}\)\s*$/, '')
    .replace(/[^0-9a-z\u3040-\u30ff\u4e00-\u9fff]/g, '')
}

/** Every name an anime row carries: Chinese, original and aliases. */
function animeNameList(anime) {
  const names = [anime?.titleZh, anime?.titleOriginal, ...(Array.isArray(anime?.alternateNames) ? anime.alternateNames : [])]
  return [...new Set(names.filter(name => typeof name === 'string' && name.trim() !== '').map(name => name.trim()))]
}

/** Title text with width, case, spaces and punctuation removed, for loose matching. */
function looseText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/[^0-9a-z\u3040-\u30ff\u4e00-\u9fff]/g, '')
}

/** Trailing season/quarter/cour markers that do not name a different show. */
const SEASON_MARKER = /(?:[\s·・]*(?:第\s*[0-9一二三四五六七八九十百]+\s*[季期部度]|(?:season|part)\s*\d{1,2}|s\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+season|第?\s*\d{1,2}\s*(?:クール|cour)|前半|後半|后半))$/iu

/** Names plus their base forms without a season/cour suffix or bracketed tags. */
function animeNameVariants(anime) {
  const variants = []
  for (const name of animeNameList(anime)) {
    variants.push(name)
    let base = name
    for (let previous = ''; previous !== base;) {
      previous = base
      base = base.replace(SEASON_MARKER, '').trim()
    }
    if (base !== '' && base !== name) variants.push(base)
    // Feeds often move a bracketed marker like [Re] to the end or drop it:
    // "Battle Spirits [Re] 絕界之空" is posted as "Battle Spirits 絕界之空 - Re".
    for (const candidate of [name, base]) {
      const stripped = candidate.replace(/[\[【][^\]】]*[\]】]/g, ' ').replace(/\s+/g, ' ').trim()
      if (stripped !== '' && stripped !== candidate) variants.push(stripped)
    }
  }
  return [...new Set(variants)]
}

/** Per-series-list lookup cache: normalized title/alias -> series. */
const SERIES_INDEXES = new WeakMap()

/** Find the Sonarr series whose title or alias equals one of an anime's names. */
function matchSeriesForAnime(seriesList, anime) {
  if (!Array.isArray(seriesList) || seriesList.length === 0) return null
  let index = SERIES_INDEXES.get(seriesList)
  if (index === undefined) {
    index = new Map()
    for (const series of seriesList) {
      const titles = [series?.title, ...(Array.isArray(series?.alternateTitles) ? series.alternateTitles.map(alt => alt?.title) : [])]
        .map(normSeriesTitle)
        .filter(Boolean)
      for (const title of titles) if (!index.has(title)) index.set(title, series)
    }
    SERIES_INDEXES.set(seriesList, index)
  }
  for (const name of animeNameList(anime).map(normSeriesTitle).filter(Boolean)) {
    const series = index.get(name)
    if (series !== undefined) return series
  }
  const names = animeNameVariants(anime).map(normSeriesTitle).filter(name => name.length >= 6)
  for (const name of names) {
    const series = index.get(name)
    if (series !== undefined) return series
  }
  // Fallback: one catalog title is a meaningful prefix of the other name
  // (for example "SAKAMOTO DAYS" for "SAKAMOTO DAYS 坂本日常 第2季"). A bare
  // substring match would wrongly map "七葉樹王國的七名騎士" to "Kingdom".
  let best = null
  let bestScore = 0
  for (const series of seriesList) {
    const titles = [series?.title, ...(Array.isArray(series?.alternateTitles) ? series.alternateTitles.map(alt => alt?.title) : [])]
      .map(normSeriesTitle)
      .filter(title => title.length >= 6)
    for (const title of titles) {
      for (const name of names) {
        const shorter = title.length <= name.length ? title : name
        const longer = title.length <= name.length ? name : title
        if (shorter.length < 6 || !longer.startsWith(shorter)) continue
        const score = shorter.length
        if (score > bestScore) {
          best = series
          bestScore = score
        }
      }
    }
  }
  return bestScore >= 6 ? best : null
}

/**
 * Map a release episode label to a Sonarr episode. `SxxEyy` is exact; a numeric
 * label picks the most recently aired matching episode (the same choice the
 * rename hook makes for the current season).
 */
function findSonarrEpisode(label, episodes) {
  if (typeof label !== 'string' || !Array.isArray(episodes)) return null
  const explicit = /^S(\d+)E(\d+)$/.exec(label)
  if (explicit !== null) {
    return episodes.find(episode => episode.seasonNumber === Number(explicit[1]) && episode.episodeNumber === Number(explicit[2])) ?? null
  }
  if (!/^\d+$/.test(label)) return null
  const number = Number(label)
  const candidates = episodes.filter(episode => episode.episodeNumber === number)
  if (candidates.length === 0) return null
  const now = Date.now()
  const aired = candidates
    .filter(episode => typeof episode.airDateUtc === 'string' && Date.parse(episode.airDateUtc) <= now)
    .sort((left, right) => Date.parse(right.airDateUtc) - Date.parse(left.airDateUtc))
  return aired[0] ?? [...candidates].sort((left, right) => Date.parse(left.airDateUtc ?? '') - Date.parse(right.airDateUtc ?? ''))[0] ?? null
}

/** Normalize a release-group label for comparison. */
function normReleaseGroup(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^0-9a-z\u3040-\u30ff\u4e00-\u9fff]/g, '')
}

/** Bracket groups in a release title, including each `&`-joined team. */
function releaseGroupCandidates(text) {
  const groups = []
  const source = String(text ?? '')
  for (const match of source.matchAll(/[\[【]([^\]】]{1,80})[\]】]/g)) {
    const inner = match[1].trim()
    if (inner === '') continue
    groups.push(inner)
    for (const part of inner.split(/\s*[&＆+＋]\s*/)) {
      if (part.trim() !== '') groups.push(part.trim())
    }
  }
  return [...new Set(groups)]
}

/** Common fansub names whose Sonarr release group differs from the feed label. */
const RELEASE_GROUP_ALIASES = [
  { match: /喵萌|nekomoe/i, aliases: ['喵萌奶茶屋', '喵萌', 'Nekomoe kissaten', 'Nekomoe'] },
  { match: /桜都|樱都|sakurato/i, aliases: ['桜都字幕组', '樱都字幕组', 'Sakurato'] },
  { match: /天月|skymoon/i, aliases: ['天月動漫&發佈組', '天月动漫&发布组', 'Skymoon-Raws', 'Skymoon'] },
  { match: /lolihouse/i, aliases: ['LoliHouse', 'GreenTea', '绿茶字幕组'] },
  { match: /绿茶|greentea/i, aliases: ['绿茶字幕组', 'GreenTea'] },
]

/** Extra group aliases implied by a feed path or channel name. */
function releaseGroupAliasesFor(value) {
  const keys = new Set()
  const text = String(value ?? '')
  for (const entry of RELEASE_GROUP_ALIASES) {
    if (!entry.match.test(text)) continue
    for (const alias of entry.aliases) {
      const key = normReleaseGroup(alias)
      if (key !== '') keys.add(key)
    }
  }
  return keys
}

/** Feed paths that name a release group (from its titles, aliases and learned pairs). */
function feedReleaseGroupKeys(feed, learned) {
  const keys = new Set()
  for (const key of releaseGroupAliasesFor(feed?.path ?? '')) keys.add(key)
  const leaf = String(feed?.path ?? '').split('/').pop() ?? ''
  const leafKey = normReleaseGroup(leaf)
  if (leafKey !== '') keys.add(leafKey)
  for (const article of Array.isArray(feed?.articles) ? feed.articles : []) {
    for (const group of releaseGroupCandidates(article.title)) {
      const key = normReleaseGroup(group)
      if (key !== '') keys.add(key)
    }
  }
  for (const key of learned?.get(feed?.path) ?? []) keys.add(key)
  return keys
}

/** Learn release-group -> feed mappings from archived downloads. */
function learnedReleaseGroups(rows) {
  const map = new Map()
  for (const row of rows) {
    if (typeof row?.name !== 'string' || typeof row?.feedPath !== 'string') continue
    const set = map.get(row.feedPath) ?? new Set()
    for (const group of releaseGroupCandidates(row.name)) {
      const key = normReleaseGroup(group)
      if (key !== '') set.add(key)
    }
    if (set.size > 0) map.set(row.feedPath, set)
  }
  return map
}

/** The release group most of the already-imported Sonarr files use. */
function preferredReleaseGroup(files) {
  const stats = new Map()
  for (const file of Array.isArray(files) ? files : []) {
    const label = typeof file?.releaseGroup === 'string' ? file.releaseGroup.trim() : ''
    const key = normReleaseGroup(label)
    if (key === '') continue
    const current = stats.get(key) ?? { label, count: 0, latest: 0 }
    current.count += 1
    const added = Date.parse(String(file?.dateAdded ?? ''))
    if (Number.isFinite(added) && added > current.latest) {
      current.latest = added
      current.label = label
    }
    stats.set(key, current)
  }
  let best = null
  for (const entry of stats.values()) {
    if (best === null || entry.count > best.count || (entry.count === best.count && entry.latest > best.latest)) best = entry
  }
  return best === null ? '' : best.label
}

/** Escape one literal for a qBittorrent regex rule. */
function escapeRegex(value) {
  return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Regex requiring every token of one quality/name group (qB regex mode). */
function tokenGroupRegex(group) {
  return String(group ?? '').split(/\s+/).filter(Boolean)
    .map(token => `(?=[\\s\\S]*${escapeRegex(token)})`)
    .join('')
}

/** The anime whose name occurs in a text (rule name, torrent name, tag). */
function findAnimeByText(animeList, text) {
  const folded = looseText(text)
  let best = null
  let bestLength = 0
  for (const anime of Array.isArray(animeList) ? animeList : []) {
    for (const name of animeNameVariants(anime)) {
      const needle = looseText(name)
      if (needle.length < 2) continue
      if (folded.includes(needle) && needle.length > bestLength) {
        best = anime
        bestLength = needle.length
      }
    }
  }
  return best
}

/** First name of one anime that occurs in an article title, else null. */
function matchAnimeNameInTitle(title, names) {
  const folded = looseText(title)
  for (const name of names) {
    const needle = looseText(name)
    if (needle === '') continue
    if (folded.includes(needle)) return name
  }
  return null
}

/** qBittorrent rule tags (torrentParams.tags). */
function ruleTags(rule) {
  return Array.isArray(rule?.torrentParams?.tags)
    ? rule.torrentParams.tags.filter(tag => typeof tag === 'string' && tag.trim() !== '')
    : []
}

/**
 * qBittorrent's non-regex mustContain: `|` separates alternatives and a space
 * requires every token. An empty filter matches everything.
 */
function ruleFilterMatches(filter, foldedTitle) {
  const text = String(filter ?? '')
  if (text.trim() === '') return true
  return text.split('|').some((group) => {
    const tokens = foldText(group).split(/\s+/).filter(Boolean)
    return tokens.length > 0 && tokens.every(token => foldedTitle.includes(token))
  })
}

/** Whether one release title is matched by a stored rule. */
function ruleMatchesTitle(rule, foldedTitle) {
  if (rule?.useRegex) {
    try {
      if (!new RegExp(rule.mustContain ?? '', 'i').test(foldedTitle)) return false
      if (rule.mustNotContain && new RegExp(rule.mustNotContain, 'i').test(foldedTitle)) return false
      return true
    } catch {
      // An invalid regex falls back to the token form.
    }
  }
  if (!ruleFilterMatches(rule?.mustContain, foldedTitle)) return false
  if (rule?.mustNotContain && ruleFilterMatches(rule.mustNotContain, foldedTitle)) return false
  return true
}

/** Whether a torrent belongs to a rule by tag or by the rule's title filter. */
function ruleOwnsTorrent(rule, torrent) {
  const tags = ruleTags(rule)
  const torrentTags = typeof torrent?.tags === 'string'
    ? torrent.tags.split(',').map(tag => tag.trim()).filter(Boolean)
    : []
  if (tags.length > 0 && torrentTags.some(tag => tags.includes(tag))) return true
  return ruleMatchesTitle(rule, foldText(torrent?.name))
}

/** Small Sonarr API client: series catalog, lookup, add and the few defaults needed for add. */
function createSonarrClient({ url, apiKey }) {
  const base = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : ''
  const key = typeof apiKey === 'string' ? apiKey.trim() : ''
  let cache = null
  let cachedAt = 0

  async function request(pathname, options = {}) {
    if (base === '' || key === '') throw new QbError('sonarr/not-configured', 'Sonarr URL/API key is not configured')
    const response = await fetch(`${base}${pathname}`, {
      method: options.method ?? 'GET',
      headers: {
        'X-Api-Key': key,
        accept: 'application/json',
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) {
      let detail = ''
      try {
        detail = (await response.text()).slice(0, 200)
      } catch {
        detail = ''
      }
      throw new QbError('sonarr/http-error', `Sonarr answered HTTP ${response.status}${detail === '' ? '' : `: ${detail}`}`)
    }
    const text = await response.text()
    return text.trim() === '' ? null : JSON.parse(text)
  }

  return {
    get configured() {
      return base !== '' && key !== ''
    },
    /** Cached Sonarr series list; callers treat a failure as "no series". */
    async series({ force = false } = {}) {
      if (!force && cache !== null && Date.now() - cachedAt < 60_000) return cache
      const body = await request('/api/v3/series')
      cache = Array.isArray(body) ? body : []
      cachedAt = Date.now()
      return cache
    },
    /** Everything Sonarr knows about one series' episodes. */
    async episodes(seriesId) {
      return await request(`/api/v3/episode?seriesId=${encodeURIComponent(String(seriesId))}`)
    },
    /** Episode files (quality, size, path) of one series. */
    async episodeFiles(seriesId) {
      return await request(`/api/v3/episodefile?seriesId=${encodeURIComponent(String(seriesId))}`)
    },
    /** Download clients, used to read the Sonarr category name for qBittorrent. */
    async downloadClients() {
      return await request('/api/v3/downloadclient')
    },
    /** Current download queue (blocked imports are useful to inspect). */
    async queue() {
      return await request('/api/v3/queue?pageSize=250&includeUnknownSeriesItems=true')
    },
    /** One episode by id. */
    async episode(episodeId) {
      return await request(`/api/v3/episode/${encodeURIComponent(String(episodeId))}`)
    },
    /** Manual import candidates for one download folder. */
    async manualImportCandidates(folder) {
      const query = new URLSearchParams({ folder: String(folder), filterExistingFiles: 'true' })
      return await request(`/api/v3/manualimport?${query.toString()}`)
    },
    /** Start a Sonarr command such as ManualImport. */
    async startCommand(body) {
      return await request('/api/v3/command', { method: 'POST', body })
    },
    /** Poll one command. */
    async commandStatus(id) {
      return await request(`/api/v3/command/${encodeURIComponent(String(id))}`)
    },
    /** Remove one queue record, optionally removing the download-client item too. */
    async removeQueueItem(id, removeFromClient = false) {
      return await request(`/api/v3/queue/${encodeURIComponent(String(id))}?removeFromClient=${removeFromClient ? 'true' : 'false'}&blocklist=false&skipRedownload=true&changeCategory=false`, { method: 'DELETE' })
    },
    /** Search the TVDB catalog for a name. */
    async lookup(term) {
      return await request(`/api/v3/series/lookup?term=${encodeURIComponent(term)}`)
    },
    /** Add one series; the catalog cache is dropped so the next read sees it. */
    async addSeries(body) {
      const created = await request('/api/v3/series', { method: 'POST', body })
      cache = null
      return created
    },
    async rootFolders() {
      return await request('/api/v3/rootfolder')
    },
    async qualityProfiles() {
      return await request('/api/v3/qualityprofile')
    },
    async languageProfiles() {
      return await request('/api/v3/languageprofile')
    },
    async tags() {
      return await request('/api/v3/tag')
    },
  }
}

/** The qBittorrent Web API client: cookie handling, optional login, one error vocabulary. */
function createConnector(options) {
  let baseUrl = normalizeBaseUrl(options.baseUrl)
  let settingsReady = null
  const timeoutMs = timeoutOf(options.timeoutMs)
  /** The Web UI session cookie, refreshed from every response. */
  let cookie = null

  /** Overlay the address saved from the plugin page over the profile/env fallback. */
  async function ensureSettings() {
    if (settingsReady === null) {
      settingsReady = (async () => {
        if (typeof options.readSettings !== 'function') return
        try {
          const record = await options.readSettings()
          const payload = record?.kind === 'grant' && record.payload !== null && typeof record.payload === 'object'
            ? record.payload
            : null
          if (typeof payload?.baseUrl === 'string' && payload.baseUrl.trim() !== '') {
            baseUrl = normalizeBaseUrl(payload.baseUrl)
            cookie = null
          } else if (typeof options.writeSettings === 'function') {
            // Seed plugin-owned settings once so the profile/env address is only a first-run fallback.
            try {
              await options.writeSettings({ baseUrl })
            } catch {
              // No credential store: the fallback still works for this run.
            }
          }
        } catch {
          // Keep the configured fallback when stored settings cannot be read.
        }
      })()
    }
    await settingsReady
  }

  /** Read the optional stored login, if the profile has a credentials service. */
  async function login() {
    const record = await options.readCredential()
    const payload = record?.kind === 'grant' && record.payload !== null && typeof record.payload === 'object'
      ? record.payload
      : null
    const username = typeof payload?.username === 'string' ? payload.username : ''
    const password = typeof payload?.password === 'string' ? payload.password : ''
    if (username === '') return false
    const response = await send('/api/v2/auth/login', { method: 'POST', form: { username, password } })
    if (!response.ok) return false
    return (await response.text()).trim() === 'Ok.'
  }

  /** Capture a rotated `QBT_SID_*` cookie so authenticated calls keep working. */
  function rememberCookie(response) {
    const lines = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? '']
    for (const line of lines) {
      const pair = line.split(';', 1)[0]
      if (pair !== undefined && pair.includes('=')) cookie = pair
    }
  }

  /** One round trip, bounded by the configured timeout and carrying the session cookie. */
  async function send(pathname, request) {
    await ensureSettings()
    const url = `${baseUrl}${pathname}`
    const headers = { accept: 'application/json' }
    if (cookie !== null) headers.cookie = cookie
    let body
    if (request?.form !== undefined) {
      body = new URLSearchParams(request.form).toString()
      headers['content-type'] = 'application/x-www-form-urlencoded'
    }
    let response
    try {
      response = await fetch(url, {
        method: request?.method ?? 'GET',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      })
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new QbError('qb/timeout', `qBittorrent did not answer within ${timeoutMs} ms: ${url}`)
      }
      throw new QbError('qb/unreachable', `cannot reach ${baseUrl}: ${error?.message ?? String(error)}`)
    }
    rememberCookie(response)
    return response
  }

  /** Read a failure response into the plugin's error vocabulary. */
  async function failure(pathname, response) {
    let detail = ''
    try {
      detail = (await response.text()).slice(0, 400).trim()
    } catch {
      detail = ''
    }
    if (response.status === 409) throw new QbError('qb/duplicate-feed', detail || 'qBittorrent refused a duplicate feed URL', 409)
    if (response.status === 404) throw new QbError('qb/not-found', detail || `qBittorrent has no such item: ${pathname}`, 404)
    if (response.status === 401 || response.status === 403) {
      throw new QbError('qb/unauthorized', detail || 'qBittorrent requires a Web UI login', response.status)
    }
    throw new QbError('qb/http-error', detail || `${pathname} answered ${response.status}`, response.status)
  }

  /** One API call that logs in once on a refused call, then reports failures. */
  async function call(pathname, request) {
    let response = await send(pathname, request)
    if ((response.status === 401 || response.status === 403) && await login()) {
      response = await send(pathname, request)
    }
    if (!response.ok) await failure(pathname, response)
    return response
  }

  /** One API call that yields parsed JSON. */
  async function json(pathname, request) {
    const response = await call(pathname, request)
    const text = await response.text()
    if (text.trim() === '') return null
    try {
      return JSON.parse(text)
    } catch {
      throw new QbError('qb/http-error', `${pathname} answered non-JSON content: ${text.slice(0, 120)}`, response.status)
    }
  }

  /** Best-effort version facts: a missing version must not hide the feed list. */
  async function versions() {
    const read = async (pathname) => {
      try {
        return (await (await call(pathname)).text()).trim()
      } catch {
        return null
      }
    }
    return { version: await read('/api/v2/app/version'), apiVersion: await read('/api/v2/app/webapiVersion') }
  }

  /** Cached article scan: the `withData` payload is several megabytes. */
  let scan = null
  let scannedAt = 0

  /** Walk the feed tree, keeping each feed's articles with parsed times. */
  function collectFeeds(tree, parent, out) {
    for (const [name, node] of Object.entries(tree ?? {})) {
      if (node === null || typeof node !== 'object') continue
      const path = parent === '' ? name : `${parent}/${name}`
      if (typeof node.url === 'string' && node.url !== '') {
        const articles = (Array.isArray(node.articles) ? node.articles : [])
          .map(article => ({
            id: typeof article?.id === 'string' ? article.id : '',
            magnet: typeof article?.torrentURL === 'string' ? article.torrentURL : '',
            title: typeof article?.title === 'string' ? article.title : '',
            time: Date.parse(String(article?.date ?? '')),
          }))
          .filter(article => article.title !== '' && Number.isFinite(article.time))
        out.push({ path, url: node.url, articles })
        continue
      }
      collectFeeds(node, path, out)
    }
    return out
  }

  /**
   * Every subscribed feed with its articles, at most a minute stale.
   *
   * Feeds are read directly so the plugin sees the feed's full window (and is
   * not limited by qBittorrent's article cache). A feed that cannot be fetched
   * falls back to qBittorrent's cached articles when it has them.
   */
  async function scanFeeds() {
    if (scan !== null && Date.now() - scannedAt < 60_000) return scan
    const tree = await json(RSS_ITEMS)
    const feedRows = flattenFeeds(tree).filter(row => row.kind === 'feed' && typeof row.url === 'string' && row.url !== '')
    const direct = await Promise.all(feedRows.map(async (row) => {
      try {
        const articles = await fetchFeedArticles(row.url)
        return articles.length === 0 ? null : { path: row.path, url: row.url, articles }
      } catch {
        return null
      }
    }))
    const feeds = direct.filter(feed => feed !== null)
    const missing = feedRows.filter(row => !feeds.some(feed => feed.url === row.url))
    if (missing.length > 0) {
      try {
        const data = await json(`${RSS_ITEMS}?withData=true`)
        for (const feed of collectFeeds(data, '', [])) {
          if (missing.some(row => row.url === feed.url) && feed.articles.length > 0) feeds.push(feed)
        }
      } catch {
        // The qBittorrent article cache is only a fallback.
      }
    }
    scan = feeds
    scannedAt = Date.now()
    return scan
  }

  return {
    get baseUrl() { return baseUrl },

    /** The effective address, including a value saved from the plugin page. */
    async currentBaseUrl() {
      await ensureSettings()
      return baseUrl
    },

    /** Save a new qBittorrent address in plugin-owned settings. */
    async saveBaseUrl(value) {
      const text = String(value ?? '').trim()
      if (text === '') throw new QbError('qb/invalid-base-url', 'baseUrl must not be empty')
      const next = normalizeBaseUrl(text)
      if (typeof options.writeSettings !== 'function') throw new QbError('qb/settings-unavailable', 'this profile has no credential store to save plugin settings in')
      await options.writeSettings({ baseUrl: next })
      baseUrl = next
      settingsReady = Promise.resolve()
      cookie = null
      scan = null
      scannedAt = 0
      return next
    },

    /** Every feed with its current articles (direct RSS, cached for a minute). */
    feeds: scanFeeds,

    /** Just the feed paths and URLs from qBittorrent's RSS tree (no article fetch). */
    feedPaths: async () => flattenFeeds(await json(RSS_ITEMS))
      .filter(row => row.kind === 'feed' && typeof row.url === 'string' && row.url !== '')
      .map(row => ({ path: row.path, url: row.url })),

    /** Raw stored auto-download rules. */
    rules: () => json(RSS_RULES),

    /** Current qBittorrent torrents. */
    torrents: () => json('/api/v2/torrents/info'),

    /** Whether a stored login exists, without revealing it. */
    async credentials() {
      const record = await options.readCredential()
      const payload = record?.kind === 'grant' && record.payload !== null && typeof record.payload === 'object' ? record.payload : null
      return {
        username: typeof payload?.username === 'string' ? payload.username : '',
        configured: typeof payload?.username === 'string' && payload.username !== '',
      }
    },

    /** Replace or clear the stored Web UI login. */
    async saveCredentials(username, password) {
      if (username === '') return options.clearCredential()
      return options.writeCredential({ username, password })
    },

    /** The whole page state: feeds, rules, and connection facts. */
    async state() {
      const [items, rules, facts, torrents] = await Promise.all([
        json(RSS_ITEMS),
        json(RSS_RULES),
        versions(),
        // Best effort: a torrent read failure must not hide the rule list.
        json('/api/v2/torrents/info').catch(() => []),
      ])
      const feeds = flattenFeeds(items)
      const feedNameByUrl = new Map(feeds.filter(row => row.url !== null).map(row => [row.url, row.path]))
      const projected = Object.entries(rules ?? {})
        .map(([name, rule]) => {
          const row = projectRule(name, rule)
          row.feedNames = row.affectedFeeds.map(url => feedNameByUrl.get(url)).filter(name => name !== undefined)
          const owned = ownedTorrents(torrents, rule)
          row.episodes = [...new Set(owned.map(torrent => episodeOf(torrent.name)).filter(label => label !== undefined))]
            .sort((left, right) => left.localeCompare(right, 'en'))
          row.episodeText = formatEpisodes(row.episodes)
          return row
        })
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'))
      markDuplicates(projected)
      const login = await this.credentials()
      return {
        baseUrl,
        version: facts.version,
        apiVersion: facts.apiVersion,
        username: login.username,
        credentialsConfigured: login.configured,
        feeds,
        rules: projected,
        fetchedAt: new Date().toISOString(),
      }
    },

    /**
     * Every episode one rule can download, with what qBittorrent already has.
     * @param name - the rule's name.
     * @returns the rule's feed-level facts and one row per episode.
     */
    async ruleEpisodes(name) {
      const rules = await json(RSS_RULES)
      const rule = rules?.[name]
      if (rule === undefined || rule === null) throw new QbError('qb/not-found', `no rule named "${name}"`)
      const feeds = await scanFeeds()
      const urls = new Set((Array.isArray(rule.affectedFeeds) ? rule.affectedFeeds : []).filter(url => typeof url === 'string' && url !== ''))
      const matches = []
      for (const feed of feeds) {
        if (!urls.has(feed.url)) continue
        for (const article of feed.articles) {
          if (!ruleMatchesTitle(rule, foldText(article.title))) continue
          const label = episodeOf(article.title)
          if (label === undefined) continue
          matches.push({ label, title: article.title, feedPath: feed.path, magnet: article.magnet, time: article.time })
        }
      }
      // Newest article wins for a repeated episode.
      matches.sort((left, right) => right.time - left.time)
      const torrents = await json('/api/v2/torrents/info').catch(() => [])
      const owned = ownedTorrents(torrents, rule)
      const present = new Map()
      for (const torrent of owned) {
        const label = episodeOf(torrent.name)
        if (label !== undefined && !present.has(label)) present.set(label, torrent)
      }
      const rows = new Map()
      for (const match of matches) {
        if (rows.has(match.label)) continue
        const torrent = present.get(match.label)
        rows.set(match.label, {
          label: match.label,
          title: match.title,
          feedPath: match.feedPath,
          magnet: match.magnet,
          present: torrent !== undefined,
          torrentHash: torrent?.hash ?? null,
        })
      }
      // An episode qBittorrent holds but the current feed window no longer lists
      // stays visible, so the page never hides something that exists.
      for (const [label, torrent] of present) {
        if (rows.has(label)) continue
        rows.set(label, { label, title: torrent.name, feedPath: '', magnet: '', present: true, torrentHash: torrent.hash ?? null })
      }
      // Links kept by the plugin outlive the feed window and qBittorrent's history.
      let stored = []
      try {
        stored = (await options.externalLinksForRule?.(name)) ?? []
      } catch {
        stored = []
      }
      for (const link of stored) {
        const label = link.episode || episodeOf(link.title ?? '')
        if (!label) continue
        const torrent = present.get(label)
        const existing = rows.get(label)
        if (existing !== undefined) {
          if ((existing.magnet === '' || existing.magnet === undefined) && typeof link.magnet === 'string' && link.magnet !== '') {
            existing.magnet = link.magnet
          }
          continue
        }
        rows.set(label, {
          label,
          title: link.title ?? '',
          feedPath: link.feedPath ?? '',
          magnet: typeof link.magnet === 'string' ? link.magnet : '',
          present: torrent !== undefined,
          torrentHash: torrent?.hash ?? null,
        })
      }
      const episodes = [...rows.values()].sort((left, right) => left.label.localeCompare(right.label, 'en'))
      return {
        name,
        category: typeof rule.assignedCategory === 'string' ? rule.assignedCategory : '',
        savePath: mostCommonValue(owned.map(torrent => torrent.save_path))
          ?? (typeof rule.torrentParams?.save_path === 'string' ? rule.torrentParams.save_path : ''),
        tags: Array.isArray(rule.torrentParams?.tags) ? rule.torrentParams.tags : [],
        addPaused: rule.addPaused === true,
        episodes,
      }
    },

    /**
     * Re-add episodes of one rule to qBittorrent from their feed magnets.
     * @param name - the rule's name.
     * @param labels - episode labels to download; omitted means every episode
     *   the rule does not have yet.
     * @param removeExisting - `files` deletes the held torrent and its data,
     *   `record` deletes the torrent only, anything else keeps it.
     * @returns how many were added, skipped, or failed.
     */
    async redownload(name, labels, removeExisting) {
      const inventory = await this.ruleEpisodes(name)
      const wanted = Array.isArray(labels) && labels.length > 0 ? new Set(labels) : null
      const rows = inventory.episodes.filter(row => wanted === null ? row.present !== true : wanted.has(row.label))
      const replace = removeExisting === 'files' || removeExisting === 'record'
      const hashes = replace
        ? rows.map(row => row.torrentHash).filter(hash => typeof hash === 'string' && hash !== '')
        : []
      if (hashes.length > 0) {
        await call('/api/v2/torrents/delete', {
          method: 'POST',
          form: { hashes: hashes.join('|'), deleteFiles: removeExisting === 'files' ? 'true' : 'false' },
        })
      }
      const addable = rows.filter(row => row.magnet !== '' && (row.present !== true || replace))
      let added = 0
      let skipped = rows.length - addable.length
      for (const row of addable) {
        const form = { urls: row.magnet, paused: inventory.addPaused ? 'true' : 'false' }
        if (inventory.savePath !== '') form.savepath = inventory.savePath
        if (inventory.category !== '') form.category = inventory.category
        if (inventory.tags.length > 0) form.tags = inventory.tags.join(',')
        const response = await send('/api/v2/torrents/add', { method: 'POST', form })
        if (response.ok) added += 1
        else if (response.status === 409) skipped += 1
        else throw await failure('/api/v2/torrents/add', response)
      }
      return { added, skipped, requested: rows.length }
    },

    /** Delete torrents, optionally deleting their downloaded files too. */
    async deleteTorrents(hashes, deleteFiles = true) {
      const list = Array.isArray(hashes)
        ? [...new Set(hashes.map(hash => String(hash ?? '').trim()).filter(hash => hash !== ''))]
        : []
      if (list.length === 0) return { deleted: 0 }
      const response = await send('/api/v2/torrents/delete', {
        method: 'POST',
        form: { hashes: list.join('|'), deleteFiles: deleteFiles === true ? 'true' : 'false' },
      })
      if (!response.ok) throw await failure('/api/v2/torrents/delete', response)
      return { deleted: list.length }
    },

    /** Add one manual magnet link with explicit qBittorrent parameters. */
    async addMagnet(magnet, options = {}) {
      const trimmed = String(magnet ?? '').trim()
      if (trimmed === '' || !/^magnet:\?/i.test(trimmed)) throw new QbError('qb/invalid-argument', 'magnet link must start with magnet:?')
      const form = { urls: trimmed }
      if (typeof options.savePath === 'string' && options.savePath !== '') form.savepath = options.savePath
      if (typeof options.category === 'string' && options.category !== '') form.category = options.category
      if (Array.isArray(options.tags) && options.tags.length > 0) form.tags = options.tags.join(',')
      if (options.paused === true) form.paused = 'true'
      const response = await send('/api/v2/torrents/add', { method: 'POST', form })
      if (response.ok) return { added: true }
      if (response.status === 409) throw new QbError('qb/duplicate-torrent', 'qBittorrent already has this torrent', response.status)
      throw await failure('/api/v2/torrents/add', response)
    },

    /**
     * Propose a rule for one show: scan every feed, keep the ones that publish
     * it, and choose the feed that released the current episode earliest.
     * @param query - the show name the user typed.
     * @returns the composed rule fields plus the candidate feeds.
     */
    async suggest(query) {
      const text = String(query ?? '').trim()
      if (text === '') throw new QbError('qb/invalid-argument', 'query must not be empty')
      const needle = foldText(text)
      const tokens = needle.split(/\s+/).filter(Boolean)
      const feeds = await scanFeeds()
      const matched = []
      for (const feed of feeds) {
        const hits = feed.articles.filter((article) => {
          const title = foldText(article.title)
          return title.includes(needle) || tokens.every(token => title.includes(token))
        })
        if (hits.length === 0) continue
        const newest = hits.reduce((latest, article) => Math.max(latest, article.time), 0)
        matched.push({ path: feed.path, url: feed.url, hits, newest })
      }
      if (matched.length === 0) {
        throw new QbError('qb/no-match', `no subscribed feed has an article containing "${text}"`, undefined, { query: text })
      }
      const ranked = rankFeedCandidates(matched)
      const chosen = ranked[0]
      const newestHit = [...chosen.hits].sort((left, right) => right.time - left.time)[0]
      const showName = canonicalName(newestHit.title, text)
      const titles = chosen.hits
        .filter(article => foldText(article.title).includes(foldText(showName)))
        .sort((left, right) => right.time - left.time)
        .map(article => article.title)
      // Count quality/language groups on actual episode releases, so posts such
      // as translator recruitment cannot erase the majority.
      const releaseTitles = titles.filter(title => episodeNumberFromTitle(title) !== undefined)
      const groupTitles = releaseTitles.length > 0 ? releaseTitles : titles
      const resolution = favouriteResolution(groupTitles)
      const languages = preferredLanguageGroups(groupTitles)
      const containAlternatives = languages.length === 0
        ? [composeContain(showName, resolution)]
        : languages.map(language => composeContain(showName, resolution, language))
      return {
        query: text,
        name: showName || text,
        mustContain: [...new Set(containAlternatives)].join('|'),
        mustNotContain: batchMarkers([chosen]),
        feedPath: chosen.path,
        feedUrl: chosen.url,
        feeds: [chosen.path],
        feedCount: 1,
        affectedFeeds: [chosen.url],
        newest: new Date(chosen.facts.newest).toISOString(),
        latestAt: new Date(chosen.facts.latestAt).toISOString(),
        latestEpisode: chosen.facts.latestEpisode,
        matchCount: chosen.hits.length,
        samples: titles.slice(0, 3),
        candidates: ranked.map(feed => ({
          feedPath: feed.path,
          feedUrl: feed.url,
          matchCount: feed.hits.length,
          newest: new Date(feed.facts.newest).toISOString(),
          latestEpisode: feed.facts.latestEpisode,
        })),
      }
    },

    /** Add one feed at `path`; qBittorrent rejects a URL that is already subscribed. */
    async addFeed(url, path) {
      if (typeof url !== 'string' || url.trim() === '') throw new QbError('qb/invalid-argument', 'url must not be empty')
      let parsed
      try {
        parsed = new URL(url.trim())
      } catch {
        throw new QbError('qb/invalid-argument', `url is not a valid URL: ${url}`)
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new QbError('qb/invalid-argument', `url must use http or https: ${url}`)
      }
      const form = { url: parsed.toString() }
      if (typeof path === 'string' && path.trim() !== '') form.path = assertItemPath(path, 'path')
      await call('/api/v2/rss/addFeed', { method: 'POST', form })
    },

    /** Remove one feed or folder; a folder takes its children with it. */
    async removeFeed(path) {
      await call('/api/v2/rss/removeItem', { method: 'POST', form: { path: assertItemPath(path, 'path') } })
    },

    /** Ask qBittorrent to re-download one feed now. */
    async refreshFeed(itemPath) {
      await call('/api/v2/rss/refreshItem', { method: 'POST', form: { itemPath: assertItemPath(itemPath, 'itemPath') } })
    },

    /** Move or rename one feed or folder. */
    async moveFeed(itemPath, destPath) {
      await call('/api/v2/rss/moveItem', {
        method: 'POST',
        form: { itemPath: assertItemPath(itemPath, 'itemPath'), destPath: assertItemPath(destPath, 'destPath') },
      })
    },

    /**
     * Merge a partial rule onto the stored rule (or a fresh default) and save it.
     * @param name - rule name as qBittorrent stores it.
     * @param patch - fields to change; omitted fields keep their stored value.
     * @param createOnly - refuse instead of overwriting an existing rule.
     */
    async saveRule(name, patch, createOnly) {
      if (typeof name !== 'string' || name.trim() === '') throw new QbError('qb/invalid-argument', 'name must not be empty')
      const trimmed = name.trim()
      const rules = await json(RSS_RULES)
      const stored = rules?.[trimmed]
      const isNew = stored === undefined || stored === null
      if (createOnly === true && !isNew) {
        throw new QbError('qb/rule-exists', `a rule named "${trimmed}" already exists`, undefined, { rule: trimmed })
      }
      const next = { ...(isNew ? defaultRule() : stored) }
      for (const field of RULE_FIELDS) {
        if (patch?.[field] !== undefined) next[field] = patch[field]
      }
      if (Array.isArray(patch?.affectedFeeds)) next.affectedFeeds = patch.affectedFeeds
      // qBittorrent reads these from torrentParams when it actually adds a
      // torrent; keep them in step with the top-level rule fields every save.
      const torrentParams = { ...(next.torrentParams ?? {}) }
      if (typeof next.savePath === 'string') torrentParams.save_path = next.savePath
      if (typeof next.assignedCategory === 'string') torrentParams.category = next.assignedCategory
      if (Array.isArray(patch?.tags)) {
        // Tags drive the Sonarr rename hook.
        torrentParams.tags = patch.tags.filter(tag => typeof tag === 'string' && tag.trim() !== '').map(tag => tag.trim())
      }
      next.torrentParams = torrentParams
      // One show, one subscription: a new rule may not duplicate an existing one.
      if (isNew) {
        const nameKey = showKey(trimmed)
        const containKey = filterKey(next.mustContain)
        for (const [otherName, otherRule] of Object.entries(rules ?? {})) {
          const sameShow = showKey(otherName) === nameKey
          const sameFilter = containKey !== '' && filterKey(otherRule?.mustContain) === containKey
          if (!sameShow && !sameFilter) continue
          throw new QbError(
            'qb/duplicate-rule',
            sameShow
              ? `the same show is already subscribed as "${otherName}"`
              : `the same "must contain" filter is already used by "${otherName}"`,
            undefined,
            { rule: otherName },
          )
        }
      }
      await call('/api/v2/rss/setRule', { method: 'POST', form: { ruleName: trimmed, ruleDef: JSON.stringify(next) } })
    },

    /** Flip one stored rule's switch without creating it when it is gone. */
    async setRuleEnabled(name, enabled) {
      if (typeof name !== 'string' || name.trim() === '') throw new QbError('qb/invalid-argument', 'name must not be empty')
      const rules = await json(RSS_RULES)
      const stored = rules?.[name]
      if (stored === undefined || stored === null) throw new QbError('qb/not-found', `no rule named "${name}"`)
      await call('/api/v2/rss/setRule', {
        method: 'POST',
        form: { ruleName: name, ruleDef: JSON.stringify({ ...stored, enabled: enabled === true }) },
      })
    },

    /** Delete one rule; the feeds it watched stay subscribed. */
    async removeRule(name) {
      if (typeof name !== 'string' || name.trim() === '') throw new QbError('qb/invalid-argument', 'name must not be empty')
      await call('/api/v2/rss/removeRule', { method: 'POST', form: { ruleName: name.trim() } })
    },
  }
}

/** One JSON response; every live fact is uncacheable. */
function sendJson(response, status, payload) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(payload))
}

/** Collect a bounded UTF-8 request body; `null` once the ceiling is passed. */
function readBoundedBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let overflow = false
    request.on('data', (chunk) => {
      if (overflow) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        overflow = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => { resolve(overflow ? null : Buffer.concat(chunks).toString('utf8')) })
    request.on('error', reject)
  })
}

/**
 * Register the qBittorrent connector, the page API, and the agent tool.
 * @param ctx - host context carrying the web server and tool registry.
 * @param config - the row's `baseUrl` and `requestTimeoutMs`.
 */
export function apply(ctx, config = {}) {
  const credentials = ctx.get('credentials')
  const readCredential = async () => {
    if (credentials === undefined) return undefined
    try {
      return await credentials.readRecord(CREDENTIAL_KEY)
    } catch {
      return undefined
    }
  }
  const writeCredential = async (payload) => {
    if (credentials === undefined) throw new QbError('qb/credentials-unavailable', 'this profile has no credential store to save a Web UI login in')
    await credentials.modifyRecord(CREDENTIAL_KEY, async () => ({ kind: 'grant', payload }))
  }
  const clearCredential = async () => {
    if (credentials === undefined) return
    await credentials.deleteRecord(CREDENTIAL_KEY)
  }
  const readSettings = async () => {
    if (credentials === undefined) return undefined
    try {
      return await credentials.readRecord(SETTINGS_KEY)
    } catch {
      return undefined
    }
  }
  const writeSettings = async (payload) => {
    if (credentials === undefined) throw new QbError('qb/settings-unavailable', 'this profile has no credential store to save plugin settings in')
    await credentials.modifyRecord(SETTINGS_KEY, async () => ({ kind: 'grant', payload }))
  }

  const mysqlUrl = (typeof config?.mysqlUrl === 'string' && config.mysqlUrl.trim() !== '')
    ? config.mysqlUrl.trim()
    : envValue(MYSQL_URL_ENV)
  let storePromise
  /** Lazily open the MySQL store; a failed attempt is retried on the next call. */
  const getStore = async () => {
    if (mysqlUrl === '') throw new QbError('anime/db-not-configured', `${MYSQL_URL_ENV} is not configured`)
    if (storePromise === undefined) {
      storePromise = createAnimeStore(mysqlUrl).catch((error) => {
        storePromise = undefined
        throw error
      })
    }
    return await storePromise
  }
  ctx.effect(() => () => {
    if (storePromise !== undefined) {
      void storePromise.then(store => store.close()).catch(() => {})
    }
  }, 'qbittorrent-rss: anime store')

  const sonarr = createSonarrClient({
    url: (typeof config?.sonarrUrl === 'string' && config.sonarrUrl.trim() !== '')
      ? config.sonarrUrl.trim()
      : envValue('QBT_RSS_SONARR_URL') || envValue('SONARR_URL'),
    apiKey: (typeof config?.sonarrApiKey === 'string' && config.sonarrApiKey.trim() !== '')
      ? config.sonarrApiKey.trim()
      : envValue('QBT_RSS_SONARR_API_KEY') || envValue('SONARR_API_KEY'),
  })

  const connector = createConnector({
    baseUrl: config?.baseUrl,
    timeoutMs: config?.requestTimeoutMs,
    readCredential,
    writeCredential,
    clearCredential,
    readSettings,
    writeSettings,
    externalLinksForRule: async (ruleName) => {
      if (mysqlUrl === '') return []
      try {
        const store = await getStore()
        const subscriptions = await store.subscriptions()
        const animeId = subscriptions.find(row => row.rule_name === ruleName)?.anime_id ?? ''
        const [links, downloads, animeLinks, animeDownloads] = await Promise.all([
          store.linksForRule(ruleName),
          store.downloadsForRule(ruleName),
          animeId === '' ? [] : store.linksForAnime(animeId),
          animeId === '' ? [] : store.downloadsForAnime(animeId),
        ])
        return [
          ...[...links, ...animeLinks].map(link => ({ episode: link.episode, title: link.title, magnet: link.magnet, feedPath: link.feedPath })),
          ...[...downloads, ...animeDownloads].map(row => ({ episode: row.episode, title: row.name, magnet: row.magnet_uri ?? '', feedPath: '' })),
        ]
      } catch {
        return []
      }
    },
  })

  /** One operation, usable by the page route and by the agent tool alike. */
  /**
   * Every mutation, one implementation for both callers. None of them reads the
   * feed list: a committed write must never be reported as a failed one just
   * because the follow-up read timed out.
   */
  const mutations = {
    addFeed: async request => {
      await connector.addFeed(request.url, request.path)
    },
    removeFeed: async request => {
      await connector.removeFeed(request.path)
    },
    refreshFeed: async request => {
      await connector.refreshFeed(request.itemPath)
    },
    moveFeed: async request => {
      await connector.moveFeed(request.itemPath, request.destPath)
    },
    saveRule: async request => {
      await connector.saveRule(request.name, request.patch, request.createOnly === true)
    },
    redownload: async request => connector.redownload(request.name, request.episodes, request.removeExisting),
    setRuleEnabled: async request => {
      await connector.setRuleEnabled(request.name, request.enabled === true)
    },
    removeRule: async request => {
      await connector.removeRule(request.name)
    },
    saveCredentials: async request => {
      await connector.saveCredentials(
        typeof request.username === 'string' ? request.username.trim() : '',
        typeof request.password === 'string' ? request.password : '',
      )
    },
    subscribeAnime: async request => subscribeAnime(request.animeId),
    addMagnet: async request => addManualMagnet(request.animeId, request.magnet),
    manualImportAnime: async request => manualImportAnime(request.animeId),
    clearAnimeRecords: async request => clearEndedDownloads(request.animeId),
    saveBaseUrl: async request => ({ baseUrl: await connector.saveBaseUrl(request.baseUrl) }),
    saveConnection: async request => {
      const baseUrl = await connector.saveBaseUrl(request.baseUrl)
      const username = typeof request.username === 'string' ? request.username.trim() : ''
      if (username !== '') {
        await connector.saveCredentials(username, typeof request.password === 'string' ? request.password : '')
      }
      return { baseUrl, credentialsSaved: username !== '' }
    },
  }

  /** Failure envelope shared by both callers. */
  const asFailure = (error) => {
    if (error instanceof QbError) {
      return { ok: false, code: error.code, message: error.message, ...(error.details ?? {}) }
    }
    return { ok: false, code: 'qb/internal-error', message: error?.message ?? String(error) }
  }

  /**
   * Apply one mutation, then read the list back on a best-effort basis.
   * @param request - action name plus that action's fields.
   * @returns the fresh state, or the failure of the read that followed a write.
   */
  const runMutation = async (request) => {
    const mutation = mutations[request.action]
    if (typeof mutation !== 'function') {
      throw new QbError('qb/invalid-argument', `unknown action: ${String(request.action)}`)
    }
    const result = await mutation(request)
    try {
      return { state: await connector.state(), stateError: null, result: result ?? null }
    } catch (error) {
      return { state: null, stateError: asFailure(error), result: result ?? null }
    }
  }

  /** Cached Sonarr catalog; an unconfigured or unreachable Sonarr reads as empty. */
  async function loadSeries() {
    if (!sonarr.configured) return []
    try {
      return await sonarr.series()
    } catch {
      return []
    }
  }

  /** The qBittorrent category Sonarr watches for imports (its TV category). */
  async function sonarrTvCategory() {
    if (!sonarr.configured) return ''
    try {
      const clients = await sonarr.downloadClients()
      const list = Array.isArray(clients) ? clients : []
      const client = list.find(entry => entry?.enable !== false && /qbittorrent/i.test(String(entry?.implementation ?? '')))
        ?? list.find(entry => entry?.enable !== false)
      const field = Array.isArray(client?.fields) ? client.fields.find(entry => entry?.name === 'tvCategory') : undefined
      if (typeof field?.value === 'string' && field.value.trim() !== '') return field.value.trim()
    } catch {
      // Fall through to the conventional category.
    }
    return 'sonarr'
  }

  /**
   * Find the Sonarr series for an anime, and when it is not in the catalog yet,
   * look it up and add it with the installation's own defaults (anime root
   * folder, first quality profile, "anime" tag, no automatic season search).
   */
  async function ensureSonarrSeries(anime) {
    if (!sonarr.configured) return null
    const catalog = await loadSeries()
    const known = matchSeriesForAnime(catalog, anime)
    if (known !== null) return known
    const terms = [...new Set([anime.titleZh, anime.titleOriginal, ...(anime.alternateNames ?? [])]
      .filter(term => typeof term === 'string' && term.trim() !== ''))].slice(0, 4)
    for (const term of terms) {
      let results
      try {
        results = await sonarr.lookup(term)
      } catch {
        continue
      }
      const match = matchSeriesForAnime(results, anime)
      if (match === null) continue
      if (Number(match.id) > 0) return match
      try {
        const [folders, profiles, languageProfiles, tags] = await Promise.all([
          sonarr.rootFolders(),
          sonarr.qualityProfiles(),
          sonarr.languageProfiles().catch(() => []),
          sonarr.tags().catch(() => []),
        ])
        const root = (Array.isArray(folders) ? folders : []).find(folder => /anime/i.test(String(folder?.path ?? '')) && folder?.accessible !== false)
          ?? (Array.isArray(folders) ? folders : []).find(folder => folder?.accessible !== false)
        const profile = (Array.isArray(profiles) ? profiles : [])[0]
        if (root === undefined || profile === undefined) return null
        const languageProfileId = (Array.isArray(languageProfiles) ? languageProfiles : [])[0]?.id ?? match.languageProfileId ?? 1
        const animeTag = (Array.isArray(tags) ? tags : []).find(tag => String(tag?.label ?? '').toLowerCase() === 'anime')
        const body = { ...match }
        delete body.id
        delete body.added
        delete body.statistics
        delete body.path
        body.rootFolderPath = root.path
        body.qualityProfileId = profile.id
        body.languageProfileId = languageProfileId
        body.monitored = true
        body.seasonFolder = true
        body.seriesType = 'standard'
        body.tags = animeTag !== undefined ? [animeTag.id] : (Array.isArray(match.tags) ? match.tags : [])
        body.addOptions = { monitor: 'all', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
        const created = await sonarr.addSeries(body)
        return created ?? match
      } catch {
        continue
      }
    }
    return null
  }

  let blockedImportPromise = null
  /**
   * Sonarr refuses to import episodes whose TheXEM scene mapping is marked
   * unverified, even when the release filename already says SxxEyy. For those
   * single-episode cases only, import explicitly with the episode Sonarr itself
   * identified, then clear the stuck queue record (the qBittorrent torrent stays).
   */
  async function repairBlockedImports() {
    if (!sonarr.configured) return { repaired: 0 }
    if (blockedImportPromise !== null) return await blockedImportPromise
    blockedImportPromise = (async () => {
      let repaired = 0
      const candidateCache = new Map()
      try {
        const queue = await sonarr.queue()
        const records = Array.isArray(queue?.records) ? queue.records : []
        for (const record of records) {
          try {
            if (record?.trackedDownloadState !== 'importBlocked') continue
            const messages = JSON.stringify(record.statusMessages ?? [])
            const knownBlock = /thexem|scene number|unverified|not been confirmed/i.test(messages)
            const parseBlock = /unable to parse download|automatic import is not possible/i.test(messages)
            if (!knownBlock && !parseBlock) continue
            if (typeof record.outputPath !== 'string' || record.outputPath === '') continue
            const label = /^S(\d+)E(\d+)$/.exec(episodeOf(record.title) ?? '')
            if (label === null) continue
            let seriesId = Number(record.seriesId)
            let episodeId = Number(record.episodeId)
            let quality = record.quality
            let languages = record.languages
            let releaseGroup = releaseGroupCandidates(record.title)[0] ?? ''
            if (!Number.isFinite(seriesId) || seriesId <= 0 || !Number.isFinite(episodeId) || episodeId <= 0) {
              if (!parseBlock) continue
              const folder = path.posix.dirname(record.outputPath)
              let candidates = candidateCache.get(folder)
              if (candidates === undefined) {
                candidates = await sonarr.manualImportCandidates(folder)
                candidateCache.set(folder, candidates)
              }
              const candidate = (Array.isArray(candidates) ? candidates : [])
                .find(entry => entry?.path === record.outputPath)
              if (candidate === undefined) continue
              if (Array.isArray(candidate.rejections) && candidate.rejections.length > 0) continue
              const episodes = Array.isArray(candidate.episodes) ? candidate.episodes : []
              if (episodes.length !== 1) continue
              seriesId = Number(episodes[0].seriesId)
              episodeId = Number(episodes[0].id)
              if (!Number.isFinite(seriesId) || seriesId <= 0 || !Number.isFinite(episodeId) || episodeId <= 0) continue
              quality = candidate.quality ?? quality
              languages = candidate.languages ?? languages
              releaseGroup = candidate.releaseGroup ?? releaseGroup
            }
            const target = await sonarr.episode(episodeId)
            if (target?.hasFile === true) {
              // A previous ManualImport finished after our polling window; clean up its stale queue record.
              await sonarr.removeQueueItem(record.id).catch(async () => {
                // Import-blocked records with no series mapping can make Sonarr's ignore path fail; removing from the client clears them.
                await sonarr.removeQueueItem(record.id, true).catch(() => {})
              })
              repaired += 1
              continue
            }
            if (Number(label[1]) !== Number(target.seasonNumber) || Number(label[2]) !== Number(target.episodeNumber)) continue
            const command = await sonarr.startCommand({
              name: 'ManualImport',
              importMode: 'copy',
              files: [{
                path: record.outputPath,
                folderName: path.posix.dirname(record.outputPath),
                seriesId,
                episodeIds: [episodeId],
                quality,
                languages,
                releaseGroup,
              }],
            })
            let completed = false
            if (Number.isFinite(Number(command?.id))) {
              for (let attempt = 0; attempt < 60; attempt += 1) {
                await new Promise(resolve => setTimeout(resolve, 500))
                const status = await sonarr.commandStatus(command.id).catch(() => null)
                if (status?.status === 'completed') {
                  completed = true
                  break
                }
                if (status?.status === 'failed' || status?.status === 'aborted') break
              }
            }
            if (!completed) {
              const episode = await sonarr.episode(record.episodeId).catch(() => null)
              completed = episode?.hasFile === true
            }
            if (!completed) continue
            await sonarr.removeQueueItem(record.id).catch(async () => {
              await sonarr.removeQueueItem(record.id, true).catch(() => {})
            })
            repaired += 1
          } catch {
            // One blocked item must not stop the rest.
          }
        }
      } catch {
        // Sonarr may be down; the next timer tries again.
      } finally {
        blockedImportPromise = null
      }
      return { repaired }
    })()
    return await blockedImportPromise
  }

  /** Fetch one season from ACG Secrets when its row is missing or older than 12 hours. */
  async function ensureSeason(season, force = false) {
    if (!isSupportedSeason(season)) {
      throw new QbError('anime/bad-season', `season ${season} is outside the supported range`)
    }
    const store = await getStore()
    const stored = await store.season(season)
    let stale = true
    if (stored !== undefined && stored !== null) {
      const fetched = Date.parse(`${String(stored.fetched_at ?? '').replace(' ', 'T')}Z`)
      stale = !Number.isFinite(fetched) || Date.now() - fetched > 12 * 60 * 60 * 1000
    }
    if (!force && !stale) return
    const result = await fetchSeasonAnime(season)
    await store.upsertSeason(season, result.title, result.items)
  }

  /** Refresh every supported season; failures are collected instead of aborting. */
  async function ensureSeasons(force = false) {
    const errors = []
    for (const season of seasonCodes()) {
      try {
        await ensureSeason(season, force)
      } catch (error) {
        errors.push(String(error?.message ?? error))
      }
    }
    return errors
  }

  /**
   * Map existing RSS rules to anime through their Sonarr tag, so rules created
   * by another tool (for example the hourly autosub job) show as subscribed.
   */
  async function reconcileSubscriptions() {
    if (mysqlUrl === '') return
    try {
      const store = await getStore()
      const [rules, subscriptions, animeList] = await Promise.all([
        connector.rules(), store.subscriptions(), store.allAnime(),
      ])
      const seriesList = await loadSeries()
      const byAnime = new Map(subscriptions.map(row => [row.anime_id, row.rule_name]))
      const byRule = new Map(subscriptions.map(row => [row.rule_name, row.anime_id]))
      const seriesToAnime = new Map()
      const seriesByAnime = new Map()
      for (const anime of animeList) {
        const series = matchSeriesForAnime(seriesList, anime)
        if (series !== null) {
          seriesToAnime.set(normSeriesTitle(series.title), anime.animeId)
          seriesByAnime.set(anime.animeId, series)
        }
      }
      for (const [ruleName, rule] of Object.entries(rules ?? {})) {
        let animeId = byRule.get(ruleName) ?? ''
        if (animeId === '') {
          for (const tag of ruleTags(rule)) {
            animeId = seriesToAnime.get(normSeriesTitle(tag)) ?? ''
            if (animeId !== '') break
          }
        }
        if (animeId === '') {
          const anime = findAnimeByText(animeList, ruleName)
          if (anime !== null) animeId = anime.animeId
        }
        if (animeId === '') continue
        if (!byRule.has(ruleName) && !byAnime.has(animeId)) {
          await store.saveSubscription(animeId, ruleName)
          byAnime.set(animeId, ruleName)
          byRule.set(ruleName, animeId)
        }
        // Repair a rule that predates the Sonarr-tag convention.
        const series = seriesByAnime.get(animeId)
        if (series === undefined) continue
        const tags = ruleTags(rule)
        if (tags.some(tag => normSeriesTitle(tag) === normSeriesTitle(series.title))) continue
        try {
          const nextTags = [...tags, series.title]
          await connector.saveRule(ruleName, { tags: nextTags })
          if (rule.torrentParams !== null && typeof rule.torrentParams === 'object') rule.torrentParams.tags = nextTags
        } catch {
          // Tag repair is best effort; the next sync tries again.
        }
      }
    } catch {
      // Mapping is best effort; the rest of the sync still runs.
    }
  }

  /** Article rows one rule matches in the current feed scan. */
  function linkRowsFor(ruleName, rule, feeds, animeId) {
    const rows = []
    for (const feed of feeds) {
      for (const article of feed.articles) {
        if (!ruleMatchesTitle(rule, foldText(article.title))) continue
        const magnet = typeof article.magnet === 'string' ? article.magnet : ''
        rows.push({
          linkHash: linkHash(`${ruleName}|${article.link || magnet || article.title}`, magnet, article.title),
          animeId: animeId ?? null,
          ruleName,
          feedPath: feed.path,
          feedUrl: feed.url,
          title: article.title,
          link: article.link ?? '',
          magnet,
          infoHash: infoHashOf(magnet),
          episode: episodeOf(article.title) ?? null,
          publishedAt: article.time,
        })
      }
    }
    return rows
  }

  /** Keep every link every rule matches; this is the plugin's own feed archive. */
  async function syncLinks() {
    const store = await getStore()
    const [rules, feeds] = await Promise.all([connector.rules(), connector.feeds()])
    await reconcileSubscriptions()
    const subscriptions = await store.subscriptions()
    const byRule = new Map(subscriptions.map(row => [row.rule_name, row.anime_id]))
    const rows = []
    for (const [ruleName, rule] of Object.entries(rules ?? {})) {
      rows.push(...linkRowsFor(ruleName, rule, feeds, byRule.get(ruleName) ?? null))
    }
    await store.upsertLinks(rows)
    return { rules: Object.keys(rules ?? {}).length, links: rows.length }
  }

  /** Remember what qBittorrent holds, including the magnet links it downloaded. */
  async function syncDownloads() {
    const store = await getStore()
    const [torrents, rules, animeList, subscriptions] = await Promise.all([
      connector.torrents(), connector.rules(), store.allAnime(), store.subscriptions(),
    ])
    const byRule = new Map(subscriptions.map(row => [row.rule_name, row.anime_id]))
    const ruleEntries = Object.entries(rules ?? {})
    const rows = []
    for (const torrent of Array.isArray(torrents) ? torrents : []) {
      let ruleName = ''
      for (const [name, rule] of ruleEntries) {
        if (ruleOwnsTorrent(rule, torrent)) {
          ruleName = name
          break
        }
      }
      let animeId = ruleName !== '' ? (byRule.get(ruleName) ?? '') : ''
      if (animeId === '') {
        const anime = findAnimeByText(animeList, `${torrent.name ?? ''} ${torrent.tags ?? ''}`)
        if (anime !== null) animeId = anime.animeId
      }
      const infoHash = String(torrent.infohash_v1 || torrent.hash || '').toLowerCase()
      const addedOn = Number(torrent.added_on)
      const completionOn = Number(torrent.completion_on)
      rows.push({
        torrentHash: String(torrent.hash || infoHash),
        animeId: animeId || null,
        ruleName: ruleName || null,
        name: String(torrent.name ?? ''),
        magnetUri: typeof torrent.magnet_uri === 'string' ? torrent.magnet_uri : null,
        infoHash: infoHash || null,
        episode: episodeOf(torrent.name) ?? null,
        savePath: typeof torrent.save_path === 'string' ? torrent.save_path : null,
        category: typeof torrent.category === 'string' ? torrent.category : null,
        tags: typeof torrent.tags === 'string' ? torrent.tags : null,
        state: typeof torrent.state === 'string' ? torrent.state : null,
        addedOn: Number.isFinite(addedOn) ? addedOn : null,
        completionOn: Number.isFinite(completionOn) && completionOn > 0 ? completionOn : null,
      })
    }
    await store.upsertDownloads(rows)
    await store.markDownloadedMany(rows.map(row => row.infoHash).filter(Boolean))
    return { torrents: rows.length }
  }

  /** One background sync at a time; returns the latest summary. */
  let syncPromise = null
  let lastSync = { at: 0, rules: 0, links: 0, torrents: 0, error: '' }
  async function runSync() {
    if (syncPromise !== null) return await syncPromise
    syncPromise = (async () => {
      try {
        const links = await syncLinks()
        const downloads = await syncDownloads()
        lastSync = { at: Date.now(), rules: links.rules, links: links.links, torrents: downloads.torrents, error: '' }
      } catch (error) {
        lastSync = { ...lastSync, at: Date.now(), error: error?.message ?? String(error) }
      } finally {
        syncPromise = null
      }
      return lastSync
    })()
    return await syncPromise
  }

  /** Season choices with what is already stored. */
  async function animeSeasons() {
    const store = await getStore()
    const stored = await store.seasons()
    const byCode = new Map(stored.map(row => [row.season, row]))
    const codes = [...new Set([...seasonCodes(), ...stored.map(row => row.season)])]
      .filter(code => String(code) >= '202610')
      .sort()
    return codes.map(code => ({
      code,
      label: `${code.slice(0, 4)}年${Number(code.slice(4, 6))}月`,
      count: byCode.get(code)?.item_count ?? 0,
      fetchedAt: byCode.get(code)?.fetched_at ?? null,
    }))
  }

  /** One season's anime rows, with subscription and Sonarr matching facts. */
  async function animeList(season, refresh = false) {
    await ensureSeason(season, refresh)
    await reconcileSubscriptions()
    const store = await getStore()
    let feedRows = []
    try {
      feedRows = await connector.feedPaths()
    } catch {
      feedRows = []
    }
    const [items, subscriptions, rules, seriesList] = await Promise.all([
      store.animeList(season), store.subscriptions(), connector.rules(), loadSeries(),
    ])
    const byAnime = new Map(subscriptions.map(row => [row.anime_id, row.rule_name]))
    const active = new Set(Object.keys(rules ?? {}))
    const feedNameByUrl = new Map(feedRows.map(row => [row.url, row.path]))
    return items.map((item) => {
      const subscribed = byAnime.get(item.animeId) ?? ''
      const rule = active.has(subscribed) ? rules[subscribed] : null
      const series = matchSeriesForAnime(seriesList, item)
      return {
        ...item,
        ruleName: rule === null ? '' : subscribed,
        source: rule === null
          ? ''
          : (Array.isArray(rule.affectedFeeds) ? rule.affectedFeeds : [])
            .map(url => feedNameByUrl.get(url))
            .filter(name => typeof name === 'string' && name !== '')
            .join('、'),
        sonarrTitle: series?.title ?? '',
        sonarrStatistics: series?.statistics ?? null,
      }
    })
  }

  /**
   * Create (or adopt) a qBittorrent RSS rule for one anime and archive every
   * matching link. A new rule watches every feed with a match, matches all
   * known title variants, and carries the Sonarr series title as its tag so the
   * existing rename hook can rename downloads for automatic Sonarr import.
   */
  async function subscribeAnime(animeId) {
    const store = await getStore()
    const anime = await store.animeById(String(animeId ?? ''))
    if (anime === undefined) throw new QbError('anime/not-found', `no anime with id ${String(animeId)}`)
    const rules = await connector.rules()
    const subscriptions = await store.subscriptions()
    const series = await ensureSonarrSeries(anime)
    const names = animeNameVariants(anime)
    let seriesEpisodes = []
    let seriesFiles = []
    if (series !== null && sonarr.configured) {
      try {
        [seriesEpisodes, seriesFiles] = await Promise.all([
          sonarr.episodes(series.id),
          sonarr.episodeFiles(series.id),
        ])
      } catch {
        seriesEpisodes = []
        seriesFiles = []
      }
    }
    const preferredGroup = preferredReleaseGroup(seriesFiles)

    let ruleName = subscriptions.find(row => row.anime_id === anime.animeId)?.rule_name ?? ''
    if (ruleName !== '' && rules[ruleName] === undefined) ruleName = ''
    if (ruleName === '') {
      for (const [name, rule] of Object.entries(rules ?? {})) {
        const sameShow = showKey(name) === showKey(anime.titleZh)
        const tagged = series !== null
          && ruleTags(rule).some(tag => normSeriesTitle(tag) === normSeriesTitle(series.title))
        if (sameShow || tagged) {
          ruleName = name
          break
        }
      }
    }

    if (ruleName !== '') {
      const rule = rules[ruleName]
      let tagsUpdated = false
      if (series !== null) {
        const tags = ruleTags(rule)
        if (!tags.some(tag => normSeriesTitle(tag) === normSeriesTitle(series.title))) {
          await connector.saveRule(ruleName, { tags: [...tags, series.title] })
          tagsUpdated = true
        }
      }
      await store.saveSubscription(anime.animeId, ruleName)
      void runSync()
      return {
        ruleName,
        created: false,
        tagsUpdated,
        sonarr: series?.title ?? '',
        warning: series === null ? 'sonarr/not-found' : '',
      }
    }

    const feeds = await connector.feeds()
    const matchedFeeds = []
    for (const feed of feeds) {
      const hits = feed.articles.filter(article => matchAnimeNameInTitle(article.title, names) !== null)
      if (hits.length > 0) matchedFeeds.push({ feed, hits })
    }
    if (matchedFeeds.length === 0) {
      throw new QbError('qb/no-match', `no subscribed feed has an article matching "${anime.titleZh}"`, undefined, { query: anime.titleZh })
    }
    let preferredFeeds = matchedFeeds
    if (preferredGroup !== '') {
      let learned = new Map()
      try {
        learned = learnedReleaseGroups(await store.releaseGroupFeeds())
      } catch {
        learned = new Map()
      }
      const preferredKey = normReleaseGroup(preferredGroup)
      const sameGroup = matchedFeeds.filter(candidate => feedReleaseGroupKeys(candidate.feed, learned).has(preferredKey))
      if (sameGroup.length > 0) preferredFeeds = sameGroup
    }
    const chosen = rankFeedCandidates(preferredFeeds)[0]
    const chosenHits = chosen.hits
    const matchedNames = new Set()
    for (const article of chosenHits) {
      const name = matchAnimeNameInTitle(article.title, names)
      if (name !== null) matchedNames.add(name)
    }

    let createdName = anime.titleZh.trim()
    if (rules[createdName] !== undefined) createdName = `${createdName} (${anime.season})`
    if (rules[createdName] !== undefined) createdName = `${createdName} ${anime.animeId}`
    const titles = chosenHits.map(article => article.title)
    const releaseTitles = titles.filter(title => episodeNumberFromTitle(title) !== undefined)
    const groupTitles = releaseTitles.length > 0 ? releaseTitles : titles
    const resolution = favouriteResolution(groupTitles)
    const languages = preferredLanguageGroups(groupTitles)
    // qBittorrent treats a space as "all tokens present" and `|` as OR; keep
    // each matched name variant, narrowed to the chosen source's usual quality
    // and preferred language group so one episode is not downloaded several times.
    const matchedVariantOrder = names.filter(name => matchedNames.has(name))
    const groups = [...new Set(matchedVariantOrder
      .map(name => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' '))
      .filter(name => name !== '')
      .flatMap(name => languages.length === 0
        ? [composeContain(name, resolution)]
        : languages.map(language => composeContain(name, resolution, language))))]
    const markers = BATCH_MARKERS.filter(marker => chosenHits.some(article => foldText(article.title).includes(foldText(marker))))
    // Exclude every release whose Sonarr episode already has a file, across
    // prior and current seasons. This also handles long-running absolute
    // episode numbers such as a second season starting at release 15.
    const excludedTitles = importedHitTitles(chosenHits, seriesEpisodes)
    const excludedHits = chosenHits.filter(article => excludedTitles.has(article.title))
    // When the chosen source has episodes Sonarr already imported, qBittorrent's
    // token filters cannot express "except these titles". Regex mode can: keep
    // the same token groups and reject the already-imported episode titles.
    const useRegex = excludedHits.length > 0
    let mustContain
    let mustNotContain
    if (useRegex) {
      const alternatives = groups.map(tokenGroupRegex).filter(group => group !== '')
      mustContain = alternatives.length === 1 ? alternatives[0] : `(?:${alternatives.join('|')})`
      const excluded = [...new Set([...excludedHits.map(article => article.title), ...BATCH_MARKERS])]
      mustNotContain = excluded.map(escapeRegex).join('|')
    } else {
      mustContain = groups.join('|')
      mustNotContain = markers.join('|')
    }
    const ruleList = Object.values(rules ?? {})
    const patch = {
      mustContain,
      mustNotContain,
      useRegex,
      affectedFeeds: [chosen.feed.url],
      savePath: mostCommonValue(ruleList.map(rule => rule?.savePath)) ?? '/Downloads',
      assignedCategory: sonarr.configured
        ? ((await sonarrTvCategory()) || 'sonarr')
        : (mostCommonValue(ruleList.map(rule => rule?.assignedCategory)) ?? ''),
    }
    if (series !== null) patch.tags = [series.title]
    await connector.saveRule(createdName, patch, true)
    const rows = []
    for (const article of chosenHits) {
      const magnet = typeof article.magnet === 'string' ? article.magnet : ''
      rows.push({
        linkHash: linkHash(`${createdName}|${article.link || magnet || article.title}`, magnet, article.title),
        animeId: anime.animeId,
        ruleName: createdName,
        feedPath: chosen.feed.path,
        feedUrl: chosen.feed.url,
        title: article.title,
        link: article.link ?? '',
        magnet,
        infoHash: infoHashOf(magnet),
        episode: episodeOf(article.title) ?? null,
        publishedAt: article.time,
      })
    }
    await store.upsertLinks(rows)
    await store.saveSubscription(anime.animeId, createdName)
    void runSync()
    return {
      ruleName: createdName,
      created: true,
      tagsUpdated: false,
      sonarr: series?.title ?? '',
      warning: series === null ? 'sonarr/not-found' : '',
      source: chosen.feed.path,
      releaseGroup: preferredGroup,
      excludedExisting: excludedHits.length,
      feeds: 1,
      links: rows.length,
    }
  }

  /**
   * Use Sonarr's ManualImport to pull matching files from the download folders
   * into the library, using explicit episode ids. This is the same rescue path
   * used for queue items that Sonarr cannot parse automatically.
   */
  async function manualImportAnime(animeId) {
    const store = await getStore()
    const anime = await store.animeById(String(animeId ?? ''))
    if (anime === undefined) throw new QbError('anime/not-found', `no anime with id ${String(animeId)}`)
    if (!sonarr.configured) throw new QbError('sonarr/not-configured', 'Sonarr URL/API key is not configured')
    const [rules, subscriptions] = await Promise.all([connector.rules(), store.subscriptions()])
    const ruleName = subscriptions.find(row => row.anime_id === anime.animeId)?.rule_name ?? ''
    const rule = ruleName !== '' ? rules[ruleName] : null
    if (rule === undefined || rule === null) throw new QbError('anime/not-subscribed', 'this anime has no RSS subscription rule yet')
    const series = await ensureSonarrSeries(anime)
    if (series === null) throw new QbError('sonarr/not-found', 'no matching Sonarr series')
    const live = await connector.torrents().catch(() => [])
    const owned = (Array.isArray(live) ? live : []).filter(torrent => ruleOwnsTorrent(rule, torrent))
    const ownedPaths = new Set()
    const incompletePaths = new Set()
    for (const torrent of owned) {
      const contentPath = typeof torrent?.content_path === 'string' ? torrent.content_path : ''
      if (contentPath === '') continue
      ownedPaths.add(contentPath)
      if (typeof torrent?.progress === 'number' && torrent.progress < 1) incompletePaths.add(contentPath)
    }
    const folders = new Set()
    if (typeof rule.savePath === 'string' && rule.savePath !== '') folders.add(rule.savePath)
    for (const torrent of owned) {
      if (typeof torrent?.save_path === 'string' && torrent.save_path !== '') folders.add(torrent.save_path)
    }
    if (folders.size === 0) folders.add('/Downloads')
    const candidates = []
    const seen = new Set()
    for (const folder of folders) {
      let list = []
      try {
        list = await sonarr.manualImportCandidates(folder)
      } catch {
        list = []
      }
      for (const candidate of Array.isArray(list) ? list : []) {
        if (typeof candidate?.path !== 'string' || candidate.path === '' || seen.has(candidate.path)) continue
        seen.add(candidate.path)
        if (Array.isArray(candidate.rejections) && candidate.rejections.length > 0) continue
        if ([...incompletePaths].some(prefix => candidate.path === prefix || candidate.path.startsWith(`${prefix}/`))) continue
        const episodes = Array.isArray(candidate.episodes) ? candidate.episodes : []
        const target = episodes.filter(episode => Number(episode?.seriesId) === Number(series.id) && episode.hasFile !== true)
        if (target.length === 0) continue
        const ownedFile = [...ownedPaths].some(prefix => candidate.path === prefix || candidate.path.startsWith(`${prefix}/`))
        candidates.push({ candidate, target, ownedFile })
      }
    }
    candidates.sort((left, right) => Number(right.ownedFile) - Number(left.ownedFile))
    const chosen = new Set()
    const files = []
    let episodeCount = 0
    for (const entry of candidates) {
      const pending = entry.target.filter(episode => !chosen.has(Number(episode.id)))
      if (pending.length === 0) continue
      for (const episode of pending) chosen.add(Number(episode.id))
      episodeCount += pending.length
      files.push({
        path: entry.candidate.path,
        folderName: path.posix.dirname(entry.candidate.path),
        seriesId: Number(series.id),
        episodeIds: pending.map(episode => Number(episode.id)),
        quality: entry.candidate.quality,
        languages: entry.candidate.languages,
        releaseGroup: entry.candidate.releaseGroup ?? '',
      })
    }
    if (files.length === 0) throw new QbError('sonarr/no-import-candidates', 'no matching files are waiting for manual import')
    const command = await sonarr.startCommand({ name: 'ManualImport', importMode: 'copy', files })
    let completed = false
    let failed = false
    if (Number.isFinite(Number(command?.id))) {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 500))
        const status = await sonarr.commandStatus(command.id).catch(() => null)
        if (status?.status === 'completed') {
          completed = true
          break
        }
        if (status?.status === 'failed' || status?.status === 'aborted') {
          failed = true
          break
        }
      }
    }
    if (failed) throw new QbError('sonarr/manual-import-failed', 'Sonarr ManualImport failed')
    if (completed) {
      const paths = new Set(files.map(file => file.path))
      const queue = await sonarr.queue().catch(() => null)
      for (const record of Array.isArray(queue?.records) ? queue.records : []) {
        if (!paths.has(record.outputPath)) continue
        await sonarr.removeQueueItem(record.id).catch(async () => {
          await sonarr.removeQueueItem(record.id, true).catch(() => {})
        })
      }
    }
    return { count: files.length, episodes: episodeCount, completed, commandId: command?.id ?? null }
  }

  /**
   * Delete qBittorrent torrents that already reached ratio 1 and whose Sonarr
   * episode has a file. The plugin history is kept and tagged [已结束].
   */
  async function clearEndedDownloads(animeId) {
    const store = await getStore()
    const anime = await store.animeById(String(animeId ?? ''))
    if (anime === undefined) throw new QbError('anime/not-found', `no anime with id ${String(animeId)}`)
    if (!sonarr.configured) throw new QbError('sonarr/not-configured', 'Sonarr URL/API key is not configured')
    const [rules, subscriptions] = await Promise.all([connector.rules(), store.subscriptions()])
    const ruleName = subscriptions.find(row => row.anime_id === anime.animeId)?.rule_name ?? ''
    const rule = ruleName !== '' ? rules[ruleName] : null
    if (rule === undefined || rule === null) throw new QbError('anime/not-subscribed', 'this anime has no RSS subscription rule yet')
    const series = await ensureSonarrSeries(anime)
    if (series === null) throw new QbError('sonarr/not-found', 'no matching Sonarr series')
    const [episodes, live] = await Promise.all([
      sonarr.episodes(series.id),
      connector.torrents().catch(() => []),
    ])
    const owned = (Array.isArray(live) ? live : []).filter(torrent => ruleOwnsTorrent(rule, torrent))
    const eligible = new Map()
    let skipped = 0
    for (const torrent of owned) {
      const hash = String(torrent?.hash ?? torrent?.infohash_v1 ?? '').toLowerCase()
      const ratio = typeof torrent?.ratio === 'number' ? torrent.ratio : Number(torrent?.ratio ?? 0)
      const label = episodeOf(torrent?.name ?? '') ?? null
      const episode = findSonarrEpisode(label, Array.isArray(episodes) ? episodes : [])
      const complete = typeof torrent?.progress !== 'number' || torrent.progress >= 1
      if (hash === '' || !Number.isFinite(ratio) || ratio < 1 || !complete || episode === null || episode.hasFile !== true) {
        skipped += 1
        continue
      }
      if (!eligible.has(hash)) eligible.set(hash, torrent)
    }
    if (eligible.size === 0) return { removed: 0, skipped }
    // Keep the download history even if the periodic sync has not written it yet.
    await store.upsertDownloads([...eligible.values()].map((torrent) => ({
      torrentHash: String(torrent.hash ?? torrent.infohash_v1 ?? '').toLowerCase(),
      animeId: anime.animeId,
      ruleName,
      name: torrent.name ?? '',
      magnetUri: torrent.magnet_uri ?? null,
      infoHash: torrent.infohash_v1 ?? null,
      episode: episodeOf(torrent.name ?? '') ?? null,
      savePath: torrent.save_path ?? null,
      category: torrent.category ?? null,
      tags: torrent.tags ?? null,
      state: torrent.state ?? null,
      addedOn: torrent.added_on ?? null,
      completionOn: torrent.completion_on ?? null,
    })))
    const hashes = [...eligible.keys()]
    await connector.deleteTorrents(hashes, true)
    await store.addDownloadTag(hashes, '[已结束]')
    return { removed: hashes.length, skipped }
  }

  /** Add one magnet to qBittorrent for a subscribed anime and archive the link. */
  async function addManualMagnet(animeId, magnetInput) {
    const magnet = String(magnetInput ?? '').trim()
    if (!/^magnet:\?/i.test(magnet) || !/[?&]xt=urn:btih:/i.test(magnet)) {
      throw new QbError('qb/invalid-argument', 'enter a magnet link with xt=urn:btih')
    }
    const store = await getStore()
    const anime = await store.animeById(String(animeId ?? ''))
    if (anime === undefined) throw new QbError('anime/not-found', `no anime with id ${String(animeId)}`)
    const [rules, subscriptions] = await Promise.all([connector.rules(), store.subscriptions()])
    const ruleName = subscriptions.find(row => row.anime_id === anime.animeId)?.rule_name ?? ''
    const rule = ruleName !== '' ? rules[ruleName] : undefined
    if (rule === undefined || rule === null) {
      throw new QbError('anime/not-subscribed', 'this anime has no RSS subscription rule yet')
    }
    const category = (typeof rule.assignedCategory === 'string' && rule.assignedCategory !== '')
      ? rule.assignedCategory
      : (typeof rule.torrentParams?.category === 'string' && rule.torrentParams.category !== ''
        ? rule.torrentParams.category
        : (sonarr.configured ? await sonarrTvCategory() : ''))
    const savePath = (typeof rule.savePath === 'string' && rule.savePath !== '')
      ? rule.savePath
      : (typeof rule.torrentParams?.save_path === 'string' ? rule.torrentParams.save_path : '')
    let tags = ruleTags(rule)
    if (tags.length === 0) {
      const series = matchSeriesForAnime(await loadSeries(), anime)
      if (series !== null) tags = [series.title]
    }
    const hash = infoHashOf(magnet)
    if (hash === '') throw new QbError('qb/invalid-argument', 'magnet link has no usable info hash')
    const name = magnetDisplayName(magnet) || `手动添加 ${hash.slice(0, 12)}`
    await connector.addMagnet(magnet, { savePath, category, tags, paused: rule.addPaused === true })
    const now = Date.now()
    await Promise.all([
      store.upsertLinks([{
        linkHash: linkHash(`${ruleName}|${magnet}`, magnet, name),
        animeId: anime.animeId,
        ruleName,
        feedPath: '手动添加',
        feedUrl: Array.isArray(rule.affectedFeeds) ? (rule.affectedFeeds[0] ?? '') : '',
        title: name,
        link: '',
        magnet,
        infoHash: hash,
        episode: episodeOf(name) ?? null,
        publishedAt: now,
      }]),
      store.upsertDownloads([{
        torrentHash: hash,
        animeId: anime.animeId,
        ruleName,
        name,
        magnetUri: magnet,
        infoHash: hash,
        episode: episodeOf(name) ?? null,
        savePath: savePath || null,
        category: category || null,
        tags: tags.join(','),
        state: 'added',
        addedOn: Math.floor(now / 1000),
        completionOn: null,
      }]),
    ])
    return { animeId: anime.animeId, ruleName, hash, name, tags }
  }

  /**
   * Everything the detail view needs for one anime: its Sonarr episodes and
   * files, the qBittorrent torrents (live and archived) and the RSS rule with
   * its episode inventory.
   */
  async function animeDetail(animeId) {
    const store = await getStore()
    const anime = await store.animeById(String(animeId ?? ''))
    if (anime === undefined) throw new QbError('anime/not-found', `no anime with id ${String(animeId)}`)
    await reconcileSubscriptions()
    const [rules, subscriptions] = await Promise.all([connector.rules(), store.subscriptions()])
    const ruleName = subscriptions.find(row => row.anime_id === anime.animeId)?.rule_name ?? ''
    const rule = ruleName !== '' && rules[ruleName] !== undefined ? rules[ruleName] : null
    // A subscribed anime may already have had its Sonarr series added during
    // subscription creation; look it up again if the catalog still misses it.
    const series = rule !== null
      ? await ensureSonarrSeries(anime)
      : matchSeriesForAnime(await loadSeries(), anime)

    let sonarrInfo = { configured: sonarr.configured, matched: false, series: null, episodes: [] }
    if (series !== null) {
      let episodes = []
      let files = []
      if (sonarr.configured) {
        try {
          [episodes, files] = await Promise.all([
            sonarr.episodes(series.id),
            sonarr.episodeFiles(series.id).catch(() => []),
          ])
        } catch {
          episodes = []
          files = []
        }
      }
      const fileById = new Map((Array.isArray(files) ? files : []).map(file => [file.id, file]))
      const allEpisodes = Array.isArray(episodes) ? episodes : []
      const regularEpisodes = allEpisodes.filter(episode => (episode.seasonNumber ?? 0) > 0)
      const visibleEpisodes = regularEpisodes.length > 0 ? regularEpisodes : allEpisodes
      sonarrInfo = {
        configured: sonarr.configured,
        matched: true,
        series: {
          id: series.id,
          title: series.title ?? '',
          year: series.year ?? null,
          path: series.path ?? '',
          rootFolderPath: series.rootFolderPath ?? '',
          tvdbId: series.tvdbId ?? null,
          monitored: series.monitored === true,
          seriesType: series.seriesType ?? '',
          statistics: series.statistics ?? null,
        },
        episodes: visibleEpisodes.map((episode) => {
          const file = fileById.get(episode.episodeFileId)
          return {
            id: episode.id,
            seasonNumber: episode.seasonNumber,
            episodeNumber: episode.episodeNumber,
            absoluteEpisodeNumber: episode.absoluteEpisodeNumber ?? null,
            title: episode.title ?? '',
            airDateUtc: episode.airDateUtc ?? null,
            hasFile: episode.hasFile === true,
            monitored: episode.monitored === true,
            file: file === undefined
              ? null
              : {
                quality: file.quality?.quality?.name ?? '',
                relativePath: file.relativePath ?? '',
                size: file.size ?? null,
                releaseGroup: file.releaseGroup ?? '',
              },
          }
        }).sort((left, right) => left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber),
      }
    }

    let ruleSummary = null
    let inventory = null
    if (rule !== null) {
      const projected = projectRule(ruleName, rule)
      projected.tags = ruleTags(rule)
      try {
        const feeds = await connector.feeds()
        const nameByUrl = new Map(feeds.map(feed => [feed.url, feed.path]))
        projected.feedNames = projected.affectedFeeds.map(url => nameByUrl.get(url)).filter(name => name !== undefined)
      } catch {
        projected.feedNames = []
      }
      ruleSummary = projected
      try {
        inventory = await connector.ruleEpisodes(ruleName)
      } catch {
        inventory = null
      }
    }

    const liveTorrents = await connector.torrents().catch(() => [])
    const liveRows = Array.isArray(liveTorrents) ? liveTorrents : []
    const ownedLive = rule !== null
      ? liveRows.filter(torrent => ruleOwnsTorrent(rule, torrent))
      : liveRows.filter(torrent => findAnimeByText([anime], `${torrent.name ?? ''} ${torrent.tags ?? ''}`) !== null)
    const history = await store.downloadsForAnime(anime.animeId)
    let ruleHistory = []
    if (ruleName !== '') {
      try {
        ruleHistory = await store.downloadsForRule(ruleName)
      } catch {
        ruleHistory = []
      }
    }
    const byHash = new Map()
    for (const row of [...history, ...ruleHistory]) {
      const hash = String(row.torrent_hash ?? '').toLowerCase()
      if (hash === '') continue
      byHash.set(hash, row)
    }
    for (const torrent of ownedLive) {
      const hash = String(torrent.hash ?? torrent.infohash_v1 ?? '').toLowerCase()
      if (hash === '') continue
      const previous = byHash.get(hash) ?? {}
      byHash.set(hash, {
        ...previous,
        torrent_hash: hash,
        name: torrent.name ?? previous.name ?? '',
        magnet_uri: torrent.magnet_uri ?? previous.magnet_uri ?? '',
        info_hash: torrent.infohash_v1 ?? previous.info_hash ?? '',
        episode: previous.episode ?? episodeOf(torrent.name) ?? null,
        save_path: torrent.save_path ?? previous.save_path ?? '',
        category: torrent.category ?? previous.category ?? '',
        tags: torrent.tags ?? previous.tags ?? '',
        state: torrent.state ?? previous.state ?? '',
        added_on: torrent.added_on ?? previous.added_on ?? null,
        completion_on: torrent.completion_on ?? previous.completion_on ?? null,
        progress: typeof torrent.progress === 'number' ? torrent.progress : null,
        dlspeed: typeof torrent.dlspeed === 'number' ? torrent.dlspeed : null,
        upspeed: typeof torrent.upspeed === 'number' ? torrent.upspeed : null,
        eta: typeof torrent.eta === 'number' ? torrent.eta : null,
        ratio: typeof torrent.ratio === 'number' ? torrent.ratio : null,
        size: typeof torrent.size === 'number' ? torrent.size : null,
        present: true,
      })
    }
    const downloads = [...byHash.values()].map((row) => {
      const label = row.episode ?? episodeOf(row.name) ?? null
      const episode = findSonarrEpisode(label, sonarrInfo.episodes)
      return {
        hash: String(row.torrent_hash ?? '').toLowerCase(),
        name: row.name ?? '',
        episode: label,
        sonarrEpisode: episode === null ? null : { seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber },
        imported: episode?.hasFile === true,
        state: row.state ?? '',
        progress: typeof row.progress === 'number' ? row.progress : null,
        dlspeed: typeof row.dlspeed === 'number' ? row.dlspeed : null,
        upspeed: typeof row.upspeed === 'number' ? row.upspeed : null,
        eta: typeof row.eta === 'number' ? row.eta : null,
        ratio: typeof row.ratio === 'number' ? row.ratio : null,
        size: typeof row.size === 'number' ? row.size : null,
        savePath: row.save_path ?? '',
        category: row.category ?? '',
        tags: row.tags ?? '',
        addedOn: row.added_on ?? null,
        completionOn: row.completion_on ?? null,
        magnetUri: row.magnet_uri ?? '',
        present: row.present === true,
      }
    }).sort((left, right) => {
      const leftLabel = typeof left.episode === 'string' && left.episode !== ''
      const rightLabel = typeof right.episode === 'string' && right.episode !== ''
      if (leftLabel !== rightLabel) return leftLabel ? -1 : 1
      if (leftLabel) {
        const byEpisode = compareEpisodeDesc(left.episode, right.episode)
        if (byEpisode !== 0) return byEpisode
      }
      return (Number(right.addedOn) || 0) - (Number(left.addedOn) || 0)
        || String(left.name ?? '').localeCompare(String(right.name ?? ''))
    })

    return {
      anime: {
        ...anime,
        ruleName,
        sonarrTitle: series?.title ?? '',
        sonarrStatistics: series?.statistics ?? null,
      },
      sonarr: sonarrInfo,
      rss: {
        ruleName,
        subscribed: rule !== null,
        rule: ruleSummary,
        inventory,
      },
      qbittorrent: {
        downloads,
        liveCount: ownedLive.length,
        historyCount: downloads.length,
      },
    }
  }

  /** Background sync: season rows, link archive and downloaded links. */
  if (mysqlUrl !== '') {
    ctx.effect(() => {
      let stopped = false
      const tick = async () => {
        if (stopped) return
        try {
          await ensureSeasons(false)
          await runSync()
        } catch {
          // A background sync must never crash the plugin.
        }
      }
      void tick()
      const timer = setInterval(() => { void tick() }, 15 * 60 * 1000)
      return () => {
        stopped = true
        clearInterval(timer)
      }
    }, 'qbittorrent-rss: anime background sync')
  }

  if (sonarr.configured) {
    ctx.effect(() => {
      let stopped = false
      const tick = () => {
        if (!stopped) void repairBlockedImports()
      }
      void tick()
      const timer = setInterval(tick, 5 * 60 * 1000)
      return () => {
        stopped = true
        clearInterval(timer)
      }
    }, 'qbittorrent-rss: Sonarr blocked import repair')
  }

  /** The page API: state, then one action per request. */
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_ROOT,
    handler: async (request, response) => {
      try {
        await handlePageRequest(ctx, request, response)
      } catch (error) {
        sendJson(response, 500, { ok: false, code: 'request/internal', message: error?.message ?? String(error) })
      }
    },
  }), 'qbittorrent-rss: page api')

  /**
   * Answer one page request behind the connection trust fence.
   * @param context - the plugin context, read for the connection service.
   * @param request - the incoming HTTP request.
   * @param response - the response this handler owns.
   */
  async function handlePageRequest(context, request, response) {
      const connection = context.get('connection')
      const rejection = typeof connection?.requestRejection === 'function' ? connection.requestRejection(request) : undefined
      if (rejection !== undefined) {
        sendJson(response, rejection, { ok: false, code: 'request/unauthorized', message: 'the page is not authorized on this connection' })
        return
      }
      const pathname = new URL(String(request.url), 'http://localhost').pathname
      if (pathname === `${API_ROOT}/state`) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.setHeader('allow', 'GET, HEAD')
          sendJson(response, 405, { ok: false, code: 'request/method', message: 'use GET' })
          return
        }
        try {
          sendJson(response, 200, { ok: true, state: await connector.state() })
        } catch (error) {
          sendJson(response, 200, asFailure(error))
        }
        return
      }
      if (pathname === `${API_ROOT}/action`) {
        if (request.method !== 'POST') {
          response.setHeader('allow', 'POST')
          sendJson(response, 405, { ok: false, code: 'request/method', message: 'use POST' })
          return
        }
        let text
        try {
          text = await readBoundedBody(request)
        } catch {
          sendJson(response, 400, { ok: false, code: 'request/body', message: 'the request body could not be read' })
          return
        }
        if (text === null) {
          sendJson(response, 413, { ok: false, code: 'request/body', message: 'the request body is too large' })
          return
        }
        let payload
        try {
          payload = JSON.parse(text)
        } catch {
          sendJson(response, 400, { ok: false, code: 'request/body', message: 'the request body must be JSON' })
          return
        }
        if (payload?.action === 'connectionSettings') {
          try {
            const login = await connector.credentials()
            sendJson(response, 200, {
              ok: true,
              settings: {
                baseUrl: await connector.currentBaseUrl(),
                username: login.username,
                credentialsConfigured: login.configured,
              },
            })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (payload?.action === 'animeSeasons') {
          try {
            sendJson(response, 200, { ok: true, seasons: await animeSeasons() })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (payload?.action === 'animeList') {
          try {
            sendJson(response, 200, { ok: true, items: await animeList(String(payload.season ?? ''), payload.refresh === true) })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (payload?.action === 'animeDetail') {
          try {
            sendJson(response, 200, { ok: true, detail: await animeDetail(payload.animeId) })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (payload?.action === 'syncAnime') {
          try {
            const season = typeof payload.season === 'string' ? payload.season : ''
            if (season !== '') await ensureSeason(season, payload.refresh === true)
            const summary = await runSync()
            sendJson(response, 200, { ok: true, sync: summary })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (payload?.action === 'ruleEpisodes') {
          try {
            sendJson(response, 200, { ok: true, inventory: await connector.ruleEpisodes(payload.name) })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (payload?.action === 'previewRule') {
          try {
            sendJson(response, 200, { ok: true, suggestion: await connector.suggest(payload.query) })
          } catch (error) {
            sendJson(response, 200, asFailure(error))
          }
          return
        }
        if (typeof mutations[payload?.action] !== 'function') {
          sendJson(response, 400, { ok: false, code: 'request/action', message: `unknown action: ${String(payload?.action)}` })
          return
        }
        let outcome
        try {
          outcome = await runMutation(payload)
        } catch (error) {
          sendJson(response, 200, asFailure(error))
          return
        }
        sendJson(response, 200, outcome.stateError === null
          ? { ok: true, state: outcome.state, result: outcome.result }
          : { ok: true, state: null, stateError: outcome.stateError, result: outcome.result })
        return
      }
      sendJson(response, 404, { ok: false, code: 'request/route', message: `no route: ${pathname}` })
  }

  /** The same operations, exposed to the model as one tool. */
  ctx.effect(() => ctx.tools.register({
    name: 'qbittorrent_rss',
    description: [
      'Manage the qBittorrent RSS subscriptions of the configured server.',
      'Actions: list reads every feed and auto-download rule; addFeed subscribes a URL at a display path;',
      'removeFeed deletes a feed or a folder (a folder removes its children); refreshFeed re-downloads one feed now;',
      'moveFeed renames or moves a feed; saveRule creates or updates a rule, and refuses a new rule that duplicates an existing show (a trailing season marker does not make a different show); setRuleEnabled toggles one rule;',
      'removeRule deletes a rule; saveCredentials stores an optional Web UI login.',
      'Read before you write: list first, then change exactly one item and report what changed.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'addFeed', 'removeFeed', 'refreshFeed', 'moveFeed', 'saveRule', 'setRuleEnabled', 'removeRule', 'saveCredentials'],
          description: 'The operation to perform.',
        },
        url: { type: 'string', description: 'addFeed: absolute http(s) URL of the RSS feed.' },
        path: { type: 'string', description: 'addFeed: display path such as "Anime/Team A"; removeFeed: the feed or folder path.' },
        itemPath: { type: 'string', description: 'refreshFeed and moveFeed: the current path of the feed or folder.' },
        destPath: { type: 'string', description: 'moveFeed: the new path.' },
        name: { type: 'string', description: 'Rule name, for saveRule, setRuleEnabled and removeRule.' },
        enabled: { type: 'boolean', description: 'setRuleEnabled: whether the rule may download.' },
        createOnly: { type: 'boolean', description: 'saveRule: refuse instead of overwriting a rule that already has this name.' },
        patch: {
          type: 'object',
          additionalProperties: false,
          description: 'saveRule: the fields to change; omitted fields keep their stored value.',
          properties: {
            mustContain: { type: 'string' },
            mustNotContain: { type: 'string' },
            useRegex: { type: 'boolean' },
            episodeFilter: { type: 'string' },
            smartFilter: { type: 'boolean' },
            savePath: { type: 'string' },
            assignedCategory: { type: 'string' },
            ignoreDays: { type: 'integer' },
            addPaused: { type: 'boolean' },
            affectedFeeds: { type: 'array', items: { type: 'string' } },
          },
        },
        username: { type: 'string', description: 'saveCredentials: Web UI user name; empty clears the stored login.' },
        password: { type: 'string', description: 'saveCredentials: Web UI password.' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: describeToolValue(value) }],
    },
    async execute(args) {
      const request = args !== null && typeof args === 'object' ? args : {}
      if (request.action === 'list') return await connector.state()
      const outcome = await runMutation(request)
      if (outcome.state !== null) return outcome.state
      return { saved: true, warning: outcome.stateError.message }
    },
  }), 'qbittorrent-rss: agent tool')
}

/** One-line summary of a tool result, kept short so a listing stays cheap. */
function describeToolValue(value) {
  if (value === null || typeof value !== 'object') return String(value)
  if (value.saved === true && typeof value.warning === 'string') {
    return `Saved, but reading the list failed: ${value.warning}`
  }
  const feeds = Array.isArray(value.feeds) ? value.feeds : []
  const rules = Array.isArray(value.rules) ? value.rules : []
  const feedRows = feeds.filter(row => row?.kind === 'feed')
  const enabled = rules.filter(rule => rule?.enabled === true).length
  const feedText = feedRows.length === 0
    ? 'no feeds'
    : `${feedRows.length} feeds: ${feedRows.slice(0, 12).map(row => row.path).join(', ')}${feedRows.length > 12 ? ', …' : ''}`
  const ruleText = rules.length === 0 ? 'no rules' : `${rules.length} rules (${enabled} enabled)`
  return `${value.baseUrl ?? 'qBittorrent'} ${value.version ?? ''} — ${feedText}; ${ruleText}`.trim()
}
