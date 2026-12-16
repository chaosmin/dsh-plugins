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

/**
 * Fallback when the row sets no baseUrl: the `QBT_BASE_URL` environment variable,
 * then a local qBittorrent. Put the real address in your profile's cordis.patch.yml.
 */
const DEFAULT_BASE_URL = process.env.QBT_BASE_URL?.trim() || 'http://localhost:8080'

/** Upper bound for one qBittorrent round trip. */
const DEFAULT_TIMEOUT_MS = 12_000

/** Route namespace owned by this bundle; nothing else may register under it. */
const ROUTE_ROOT = '/qbittorrent-rss'

/** The browser-facing JSON API under {@link ROUTE_ROOT}. */
const API_ROOT = `${ROUTE_ROOT}/api`

/** Credential record holding the optional Web UI login (`<scope>/<id>`). */
const CREDENTIAL_KEY = 'qbittorrent-rss/webui'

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
  const tags = Array.isArray(rule?.torrentParams?.tags)
    ? rule.torrentParams.tags.filter(tag => typeof tag === 'string' && tag !== '')
    : []
  const tokens = foldText(rule?.mustContain).split(/\s+/).filter(Boolean)
  return (Array.isArray(torrents) ? torrents : []).filter((torrent) => {
    const torrentTags = typeof torrent?.tags === 'string'
      ? torrent.tags.split(',').map(tag => tag.trim()).filter(Boolean)
      : []
    if (tags.length > 0 && torrentTags.some(tag => tags.includes(tag))) return true
    if (tokens.length === 0) return false
    const name = foldText(torrent?.name)
    return tokens.every(token => name.includes(token))
  })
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

/**
 * The bracketed language/subtitle group most of these titles share, such as
 * `简日双语` or `简繁内封字幕`. Codec and container groups are ignored.
 */
function favouriteLanguageGroup(titles) {
  const counts = new Map()
  for (const title of titles) {
    for (const group of title.match(/\[[^\]]{1,16}\]/g) ?? []) {
      const text = group.slice(1, -1).trim()
      if (text === '') continue
      if (!/[\u4e00-\u9fff]|chs|cht/i.test(text)) continue
      if (/2160p|1080p|720p|480p|4k|hevc|avc|x26[45]|aac|flac|web|bdrip|bluray|mp4|mkv/i.test(text)) continue
      counts.set(text, (counts.get(text) ?? 0) + 1)
    }
  }
  return favourite(counts, titles.length)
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

/** The qBittorrent Web API client: cookie handling, optional login, one error vocabulary. */
function createConnector(options) {
  const baseUrl = normalizeBaseUrl(options.baseUrl)
  const timeoutMs = timeoutOf(options.timeoutMs)
  /** The Web UI session cookie, refreshed from every response. */
  let cookie = null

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

  /** Every subscribed feed with its articles, at most half a minute stale. */
  async function scanFeeds() {
    if (scan !== null && Date.now() - scannedAt < 30_000) return scan
    const items = await json('/api/v2/rss/items?withData=true')
    scan = collectFeeds(items, '', [])
    scannedAt = Date.now()
    return scan
  }

  return {
    baseUrl,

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
      const must = foldText(rule.mustContain).split(/\s+/).filter(Boolean)
      const mustNot = foldText(rule.mustNotContain).split(/\s+/).filter(Boolean)
      const matches = []
      for (const feed of feeds) {
        if (!urls.has(feed.url)) continue
        for (const article of feed.articles) {
          const title = foldText(article.title)
          if (!must.every(token => title.includes(token))) continue
          if (mustNot.some(token => title.includes(token))) continue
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
      const newestOverall = matched.reduce((latest, feed) => Math.max(latest, feed.newest), 0)
      // A feed that stopped carrying the show is older than this window.
      const candidates = matched.filter(feed => feed.newest >= newestOverall - CURRENT_WINDOW_MS)
      candidates.sort((left, right) =>
        (left.newest - right.newest)
        || (right.hits.length - left.hits.length)
        || left.path.localeCompare(right.path))
      const chosen = candidates[0]
      const newestHit = [...chosen.hits].sort((left, right) => right.time - left.time)[0]
      const showName = canonicalName(newestHit.title, text)
      // Compose from the releases of the show itself, not of a partial match.
      const titles = chosen.hits
        .filter(article => foldText(article.title).includes(foldText(showName)))
        .sort((left, right) => right.time - left.time)
        .map(article => article.title)
      return {
        query: text,
        name: showName,
        mustContain: composeContain(showName, favouriteResolution(titles), favouriteLanguageGroup(titles)),
        mustNotContain: batchMarkers(matched),
        feedPath: chosen.path,
        feedUrl: chosen.url,
        affectedFeeds: [chosen.url],
        newest: new Date(chosen.newest).toISOString(),
        matchCount: chosen.hits.length,
        samples: titles.slice(0, 3),
        candidates: candidates.map(feed => ({
          feedPath: feed.path,
          feedUrl: feed.url,
          matchCount: feed.hits.length,
          newest: new Date(feed.newest).toISOString(),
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

  const connector = createConnector({
    baseUrl: config?.baseUrl,
    timeoutMs: config?.requestTimeoutMs,
    readCredential,
    writeCredential,
    clearCredential,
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
