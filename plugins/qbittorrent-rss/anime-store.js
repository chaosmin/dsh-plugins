/**
 * MySQL store for the anime table, the link history and the downloaded links.
 *
 * The data is owned by this plugin; the schema is created on first connect.
 * Nothing here is needed for the qBittorrent RSS features, so the rest of the
 * plugin keeps working when no database URL is configured or MySQL is down.
 */

import { createHash } from 'node:crypto'

/** Environment variable holding the MySQL connection string. */
export const MYSQL_URL_ENV = 'QBT_RSS_MYSQL_URL'

/**
 * Parse `mysql://user:password@host[:port][/database]`. A non-numeric tail
 * after the host (`@host:rss`) is read as the database name, because that is
 * how the connection string is commonly written without a port.
 * @param raw - connection URL.
 * @returns connection fields, or null when the string is not a MySQL URL.
 */
export function parseMysqlUrl(raw) {
  const text = String(raw ?? '').trim()
  if (!/^mysql:\/\//i.test(text)) return null
  const rest = text.replace(/^mysql:\/\//i, '')
  const at = rest.lastIndexOf('@')
  const userinfo = at >= 0 ? rest.slice(0, at) : ''
  let hostpart = at >= 0 ? rest.slice(at + 1) : rest
  const user = decodeURIComponent(userinfo.split(':')[0] ?? '')
  const password = decodeURIComponent(userinfo.split(':').slice(1).join(':') ?? '')
  let database = ''
  const slash = hostpart.indexOf('/')
  if (slash >= 0) {
    database = decodeURIComponent(hostpart.slice(slash + 1))
    hostpart = hostpart.slice(0, slash)
  }
  const question = hostpart.indexOf('?')
  if (question >= 0) hostpart = hostpart.slice(0, question)
  let port = 3306
  const colon = hostpart.lastIndexOf(':')
  if (colon >= 0 && !hostpart.endsWith(']')) {
    const tail = hostpart.slice(colon + 1)
    hostpart = hostpart.slice(0, colon)
    if (/^\d+$/.test(tail)) port = Number(tail)
    else if (tail !== '') database = database || decodeURIComponent(tail)
  }
  if (hostpart === '') return null
  return { host: hostpart.replace(/^\[|\]$/g, ''), port, user, password, database: database || undefined }
}

/** Stable identity of one article link, for the unique key. */
export function linkHash(link, magnet, title) {
  return createHash('sha1').update(String(link || magnet || title || '')).digest('hex')
}

/** Normalize a magnet's btih (hex or base32) to the lowercase hex qBittorrent uses. */
export function infoHashOf(magnet) {
  const match = /[?&]xt=urn:btih:([^&]+)/i.exec(String(magnet ?? ''))
  if (match === null) return ''
  const value = match[1]
  if (/^[0-9a-f]{40}$/i.test(value)) return value.toLowerCase()
  if (/^[a-z2-7]{32}$/i.test(value)) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    const bytes = []
    let bits = 0
    let buffer = 0
    for (const char of value.toUpperCase()) {
      buffer = (buffer << 5) | alphabet.indexOf(char)
      bits += 5
      if (bits >= 8) {
        bits -= 8
        bytes.push((buffer >> bits) & 0xff)
      }
    }
    return Buffer.from(bytes).toString('hex')
  }
  return ''
}

/** MySQL DATETIME text for an epoch-millisecond value, in UTC. */
function sqlDateTime(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return null
  return new Date(Number(ms)).toISOString().slice(0, 19).replace('T', ' ')
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS anime_seasons (
    season CHAR(6) NOT NULL PRIMARY KEY,
    title VARCHAR(255) NULL,
    item_count INT NOT NULL DEFAULT 0,
    fetched_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS anime (
    anime_id VARCHAR(32) NOT NULL PRIMARY KEY,
    season CHAR(6) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    title_zh VARCHAR(512) NOT NULL,
    title_original VARCHAR(512) NULL,
    alternate_names JSON NULL,
    image_url VARCHAR(2048) NULL,
    kind VARCHAR(16) NULL,
    air_date_text VARCHAR(128) NULL,
    air_timestamp BIGINT NULL,
    air_day VARCHAR(16) NULL,
    air_time VARCHAR(16) NULL,
    start_date VARCHAR(32) NULL,
    genres JSON NULL,
    genre_keys JSON NULL,
    site_url VARCHAR(1024) NULL,
    extra JSON NULL,
    fetched_at DATETIME NOT NULL,
    KEY idx_anime_season (season)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS anime_links (
    link_hash CHAR(40) NOT NULL PRIMARY KEY,
    anime_id VARCHAR(32) NULL,
    rule_name VARCHAR(255) NULL,
    feed_path VARCHAR(512) NULL,
    feed_url VARCHAR(1024) NULL,
    title VARCHAR(1024) NOT NULL,
    link VARCHAR(2048) NULL,
    magnet TEXT NULL,
    info_hash VARCHAR(64) NULL,
    episode VARCHAR(32) NULL,
    published_at DATETIME NULL,
    downloaded TINYINT(1) NOT NULL DEFAULT 0,
    downloaded_at DATETIME NULL,
    first_seen DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_anime_links_anime (anime_id),
    KEY idx_anime_links_rule (rule_name),
    KEY idx_anime_links_hash (info_hash)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS downloads (
    torrent_hash VARCHAR(64) NOT NULL PRIMARY KEY,
    anime_id VARCHAR(32) NULL,
    rule_name VARCHAR(255) NULL,
    name VARCHAR(1024) NOT NULL,
    magnet_uri TEXT NULL,
    info_hash VARCHAR(64) NULL,
    episode VARCHAR(32) NULL,
    save_path VARCHAR(1024) NULL,
    category VARCHAR(128) NULL,
    tags VARCHAR(1024) NULL,
    state VARCHAR(32) NULL,
    added_on BIGINT NULL,
    completion_on BIGINT NULL,
    first_seen DATETIME NOT NULL,
    last_seen DATETIME NOT NULL,
    KEY idx_downloads_anime (anime_id),
    KEY idx_downloads_rule (rule_name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS anime_subscriptions (
    anime_id VARCHAR(32) NOT NULL PRIMARY KEY,
    rule_name VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uniq_anime_subscription_rule (rule_name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
]

/**
 * Open the store lazily and create the schema.
 * @param url - MySQL connection string.
 * @returns the store API.
 */
export async function createAnimeStore(url) {
  const config = parseMysqlUrl(url)
  if (config === null) throw new Error('QBT_RSS_MYSQL_URL is not a mysql:// URL')
  const mysql = (await import('mysql2/promise')).default
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    waitForConnections: true,
    connectionLimit: 6,
    charset: 'utf8mb4',
    dateStrings: true,
    // MySQL 8 caching_sha2_password needs the server key when the LAN link has no TLS.
    allowPublicKeyRetrieval: true,
  })
  for (const statement of SCHEMA) await pool.query(statement)

  const parseJson = (value, fallback) => {
    if (value === null || value === undefined) return fallback
    if (typeof value !== 'string') return value
    try {
      return JSON.parse(value)
    } catch {
      return fallback
    }
  }
  const mapAnime = (row) => ({
    animeId: row.anime_id,
    season: row.season,
    sortOrder: Number(row.sort_order),
    titleZh: row.title_zh,
    titleOriginal: row.title_original ?? '',
    alternateNames: parseJson(row.alternate_names, []),
    imageUrl: row.image_url ?? '',
    kind: row.kind ?? '',
    airDateText: row.air_date_text ?? '',
    airTimestamp: row.air_timestamp === null ? null : Number(row.air_timestamp),
    airDay: row.air_day ?? '',
    airTime: row.air_time ?? '',
    startDate: row.start_date ?? '',
    genres: parseJson(row.genres, []),
    genreKeys: parseJson(row.genre_keys, []),
    siteUrl: row.site_url ?? '',
    extra: parseJson(row.extra, {}),
    fetchedAt: row.fetched_at ?? null,
  })
  const mapLink = (row) => ({
    linkHash: row.link_hash,
    animeId: row.anime_id ?? '',
    ruleName: row.rule_name ?? '',
    feedPath: row.feed_path ?? '',
    feedUrl: row.feed_url ?? '',
    title: row.title,
    link: row.link ?? '',
    magnet: row.magnet ?? '',
    infoHash: row.info_hash ?? '',
    episode: row.episode ?? '',
    publishedAt: row.published_at ?? null,
    downloaded: row.downloaded === 1 || row.downloaded === true,
    downloadedAt: row.downloaded_at ?? null,
  })

  return {
    /** Stored season metadata, or undefined. */
    async season(season) {
      const [rows] = await pool.query('SELECT season, title, item_count, fetched_at FROM anime_seasons WHERE season = ?', [season])
      return rows[0]
    },

    /** Every stored season, newest first. */
    async seasons() {
      const [rows] = await pool.query('SELECT season, title, item_count, fetched_at FROM anime_seasons ORDER BY season DESC')
      return rows
    },

    /** Replace one season's anime rows (stale unsubscribed rows are removed). */
    async upsertSeason(season, title, items) {
      const connection = await pool.getConnection()
      try {
        await connection.beginTransaction()
        for (const item of items) {
          await connection.query(
            `INSERT INTO anime (anime_id, season, sort_order, title_zh, title_original, alternate_names, image_url, kind,
               air_date_text, air_timestamp, air_day, air_time, start_date, genres, genre_keys, site_url, extra, fetched_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())
             ON DUPLICATE KEY UPDATE season=VALUES(season), sort_order=VALUES(sort_order), title_zh=VALUES(title_zh),
               title_original=VALUES(title_original), alternate_names=VALUES(alternate_names), image_url=VALUES(image_url),
               kind=VALUES(kind), air_date_text=VALUES(air_date_text), air_timestamp=VALUES(air_timestamp),
               air_day=VALUES(air_day), air_time=VALUES(air_time), start_date=VALUES(start_date), genres=VALUES(genres),
               genre_keys=VALUES(genre_keys), site_url=VALUES(site_url), extra=VALUES(extra), fetched_at=NOW()`,
            [
              item.animeId, season, item.sortOrder ?? 0, item.titleZh, item.titleOriginal ?? '',
              JSON.stringify(item.alternateNames ?? []), item.imageUrl ?? '', item.kind ?? '',
              item.airDateText ?? '', item.airTimestamp ?? null, item.airDay ?? '', item.airTime ?? '',
              item.startDate ?? '', JSON.stringify(item.genres ?? []), JSON.stringify(item.genreKeys ?? []),
              item.siteUrl ?? '', JSON.stringify(item.extra ?? {}),
            ],
          )
        }
        if (items.length > 0) {
          const ids = items.map(item => item.animeId)
          const placeholders = ids.map(() => '?').join(',')
          await connection.query(
            `DELETE FROM anime WHERE season = ? AND anime_id NOT IN (${placeholders})
               AND anime_id NOT IN (SELECT anime_id FROM anime_subscriptions)`,
            [season, ...ids],
          )
        }
        await connection.query(
          `INSERT INTO anime_seasons (season, title, item_count, fetched_at) VALUES (?,?,?,NOW())
           ON DUPLICATE KEY UPDATE title=VALUES(title), item_count=VALUES(item_count), fetched_at=NOW()`,
          [season, title ?? '', items.length],
        )
        await connection.commit()
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    /** Anime rows of one season in the page's own order. */
    async animeList(season) {
      const [rows] = await pool.query('SELECT * FROM anime WHERE season = ? ORDER BY sort_order ASC, anime_id ASC', [season])
      return rows.map(mapAnime)
    },

    /** One anime by ACG id. */
    async animeById(animeId) {
      const [rows] = await pool.query('SELECT * FROM anime WHERE anime_id = ? LIMIT 1', [animeId])
      return rows[0] === undefined ? undefined : mapAnime(rows[0])
    },

    /** All stored anime, for name matching. */
    async allAnime() {
      const [rows] = await pool.query('SELECT * FROM anime ORDER BY season DESC, sort_order ASC')
      return rows.map(mapAnime)
    },

    /** Insert or refresh article links; download flags are kept. */
    async upsertLinks(rows) {
      if (rows.length === 0) return 0
      let written = 0
      for (let start = 0; start < rows.length; start += 100) {
        const batch = rows.slice(start, start + 100)
        const values = []
        for (const row of batch) {
          values.push(
            row.linkHash, row.animeId ?? null, row.ruleName ?? null, row.feedPath ?? null, row.feedUrl ?? null,
            row.title, row.link ?? null, row.magnet ?? null, row.infoHash ?? null, row.episode ?? null,
            sqlDateTime(row.publishedAt),
          )
        }
        const sql = `INSERT INTO anime_links
          (link_hash, anime_id, rule_name, feed_path, feed_url, title, link, magnet, info_hash, episode, published_at, downloaded, first_seen, updated_at)
          VALUES ${batch.map(() => '(?,?,?,?,?,?,?,?,?,?,?,0,NOW(),NOW())').join(',')}
          ON DUPLICATE KEY UPDATE anime_id=COALESCE(VALUES(anime_id), anime_id),
            rule_name=COALESCE(VALUES(rule_name), rule_name), feed_path=COALESCE(VALUES(feed_path), feed_path),
            feed_url=COALESCE(VALUES(feed_url), feed_url), title=VALUES(title), link=VALUES(link),
            magnet=IF(VALUES(magnet) IS NULL OR VALUES(magnet) = '', magnet, VALUES(magnet)),
            info_hash=COALESCE(VALUES(info_hash), info_hash), episode=COALESCE(VALUES(episode), episode),
            published_at=COALESCE(VALUES(published_at), published_at), updated_at=NOW()`
        await pool.query(sql, values)
        written += batch.length
      }
      return written
    },

    /** Stored links of one anime, newest first. */
    async linksForAnime(animeId) {
      const [rows] = await pool.query('SELECT * FROM anime_links WHERE anime_id = ? ORDER BY published_at DESC, title ASC', [animeId])
      return rows.map(mapLink)
    },

    /** Stored links of one rule, newest first. */
    async linksForRule(ruleName) {
      const [rows] = await pool.query('SELECT * FROM anime_links WHERE rule_name = ? ORDER BY published_at DESC, title ASC', [ruleName])
      return rows.map(mapLink)
    },

    /** Mark every stored link with this infohash as downloaded. */
    async markDownloaded(infoHash) {
      if (!infoHash) return
      await pool.query('UPDATE anime_links SET downloaded = 1, downloaded_at = NOW() WHERE info_hash = ?', [infoHash])
    },

    /** Mark a batch of infohashes as downloaded. */
    async markDownloadedMany(hashes) {
      const unique = [...new Set(hashes.filter(hash => typeof hash === 'string' && hash !== ''))]
      for (let start = 0; start < unique.length; start += 500) {
        const batch = unique.slice(start, start + 500)
        await pool.query(
          `UPDATE anime_links SET downloaded = 1, downloaded_at = NOW() WHERE info_hash IN (${batch.map(() => '?').join(',')})`,
          batch,
        )
      }
    },

    /** Record what qBittorrent currently holds; the row outlives the torrent. */
    async upsertDownloads(rows) {
      for (let start = 0; start < rows.length; start += 100) {
        const batch = rows.slice(start, start + 100)
        const values = []
        for (const row of batch) {
          values.push(
            row.torrentHash, row.animeId ?? null, row.ruleName ?? null, row.name, row.magnetUri ?? null,
            row.infoHash ?? null, row.episode ?? null, row.savePath ?? null, row.category ?? null,
            row.tags ?? null, row.state ?? null, row.addedOn ?? null, row.completionOn ?? null,
          )
        }
        await pool.query(
          `INSERT INTO downloads (torrent_hash, anime_id, rule_name, name, magnet_uri, info_hash, episode, save_path,
             category, tags, state, added_on, completion_on, first_seen, last_seen)
           VALUES ${batch.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(),NOW())').join(',')}
           ON DUPLICATE KEY UPDATE anime_id=COALESCE(VALUES(anime_id), anime_id),
             rule_name=COALESCE(VALUES(rule_name), rule_name), name=VALUES(name),
             magnet_uri=IF(VALUES(magnet_uri) IS NULL OR VALUES(magnet_uri) = '', magnet_uri, VALUES(magnet_uri)),
             info_hash=COALESCE(VALUES(info_hash), info_hash), episode=COALESCE(VALUES(episode), episode),
             save_path=VALUES(save_path), category=VALUES(category), tags=VALUES(tags), state=VALUES(state),
             added_on=COALESCE(VALUES(added_on), added_on), completion_on=COALESCE(VALUES(completion_on), completion_on),
             last_seen=NOW()`,
          values,
        )
      }
    },

    /** Append one tag to stored download history without touching other fields. */
    async addDownloadTag(hashes, tag) {
      const list = Array.isArray(hashes)
        ? [...new Set(hashes.map(hash => String(hash ?? '').toLowerCase()).filter(hash => hash !== ''))]
        : []
      const value = typeof tag === 'string' ? tag.trim() : ''
      if (list.length === 0 || value === '') return
      const placeholders = list.map(() => '?').join(',')
      const [rows] = await pool.query(
        `SELECT torrent_hash, tags FROM downloads WHERE torrent_hash IN (${placeholders})`,
        list,
      )
      for (const row of rows) {
        const tags = String(row.tags ?? '').split(',').map(entry => entry.trim()).filter(Boolean)
        if (tags.includes(value)) continue
        tags.push(value)
        await pool.query('UPDATE downloads SET tags = ? WHERE torrent_hash = ?', [tags.join(','), row.torrent_hash])
      }
    },

    /** Downloads of one rule, newest first. */
    async downloadsForRule(ruleName) {
      const [rows] = await pool.query('SELECT * FROM downloads WHERE rule_name = ? ORDER BY added_on DESC', [ruleName])
      return rows
    },

    /** Release-group / feed-path pairs learned from stored torrents and links. */
    async releaseGroupFeeds() {
      const [rows] = await pool.query(
        `SELECT DISTINCT d.name AS name, l.feed_path AS feed_path
         FROM downloads d
         JOIN anime_links l ON l.info_hash = d.info_hash
         WHERE d.info_hash IS NOT NULL AND d.info_hash <> ''
           AND l.feed_path IS NOT NULL AND l.feed_path <> ''`,
      )
      return rows.map(row => ({ name: row.name, feedPath: row.feed_path }))
    },

    /** Downloads of one anime, newest first. */
    async downloadsForAnime(animeId) {
      const [rows] = await pool.query('SELECT * FROM downloads WHERE anime_id = ? ORDER BY added_on DESC', [animeId])
      return rows
    },

    /** Remember which rule implements one anime's subscription. */
    async saveSubscription(animeId, ruleName) {
      await pool.query('DELETE FROM anime_subscriptions WHERE rule_name = ? AND anime_id <> ?', [ruleName, animeId])
      await pool.query(
        `INSERT INTO anime_subscriptions (anime_id, rule_name, created_at) VALUES (?,?,NOW())
         ON DUPLICATE KEY UPDATE rule_name=VALUES(rule_name)`,
        [animeId, ruleName],
      )
    },

    /** Remove the subscription mapping of one rule. */
    async deleteSubscriptionByRule(ruleName) {
      await pool.query('DELETE FROM anime_subscriptions WHERE rule_name = ?', [ruleName])
    },

    /** All anime ↔ rule mappings. */
    async subscriptions() {
      const [rows] = await pool.query('SELECT anime_id, rule_name, created_at FROM anime_subscriptions')
      return rows
    },

    /** Close the pool on plugin unload. */
    async close() {
      await pool.end()
    },
  }
}
