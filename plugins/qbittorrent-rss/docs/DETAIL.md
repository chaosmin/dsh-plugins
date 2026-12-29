# qBittorrent RSS

A left-sidebar page that reads and changes the RSS subscriptions of the qBittorrent
instance this profile points at: feed list, adding and removing feeds, a manual
refresh, renaming or moving a feed into a folder, and the auto-download rules that
turn a matching article into a torrent.

## Where it is

- **Left sidebar** → the RSS glyph beside **Plugins**. The panel replaces the
  conversation column; the Conversation stays reachable from the sidebar.
- **Agent tool** `qbittorrent_rss` — the same operations, callable from Chat.

Both entry points call one implementation in the Host half, so the page and the
tool change the same server state the same way.

## What the page does

| Tab | Operations |
|---|---|
| Seasonal anime (first, default tab) | choose a season from 202610 onward, see poster, Chinese title, original title, new/sequel, air slot and genre tags, filter by subscription/Sonarr status, search titles, aliases and genres, create an RSS subscription with one click, and open a detail view for Sonarr, qBittorrent and RSS |
| Feeds | refresh one feed, rename or move it (a `folder/name` path moves it into that folder), delete it, add a new one |
| Auto-download rules | enable or disable, edit, delete, see the episodes it already downloaded, re-download episodes, create a rule from just a show name (or fill it in by hand); hide disabled rules |

Rules name their feeds by RSS URL, which is what qBittorrent stores, so the page
resolves those URLs back to feed names for display; the rules tab searches those
names as well as the rule's own fields.

### Creating a rule from a show name

**新建规则** opens with one field: the show name. **查找并填充** scans every
subscribed feed and fills the rest of the form:

1. It fetches every subscribed feed's XML directly (a minute's cache); a feed that
   cannot be fetched falls back to qBittorrent's cached articles when it has them.
2. A title matches when it contains the typed name, or every word of it.
3. Feeds are ranked by the latest episode they carry (the most complete), then
   by how many episodes they cover, then by the earliest release of that latest
   episode (the team that had it out first). One feed wins; the rule watches only
   that source.
4. `mustContain` becomes the show name as that feed writes it (taken from the
   title, so a partial query does not become an over-broad filter) plus the
   resolution and the bracketed language group. Simplified releases are chosen
   first, dual-sub (simplified+traditional) next, and traditional only when no
   simplified release of the show exists. qBittorrent matches every space-separated
   token independently, so the order is only for reading.
5. `mustNotContain` becomes the batch markers (合集, Fin, 全集, 全话, Batch) that
   actually appear among the matched titles, and stays empty when none do.

The dialog shows which feed was chosen, when it released the current episode, how
many articles matched, and one sample title; every filled field stays editable,
and **保存** still runs the duplicate and match-everything guards.

### Episodes, and re-downloading one

Each rule row shows **已下载 02–09**, counted from the torrents qBittorrent holds
right now: a torrent belongs to the rule when it carries one of the rule's tags,
or when its name carries every token of the rule's `mustContain`. That is what
qBittorrent has, not a complete history — with `removeCompletedDownloads` enabled
the completed torrents are deleted after seeding, so an episode that was imported
and cleaned up no longer appears.

**重新下载** opens the rule's episode list. Every row is an article the rule's
feeds still carry, tagged **缺失** (not in qBittorrent), **已有** (already held) or
**无链接** (the article carries no magnet). The missing ones are pre-selected.

- Adding goes through `torrents/add` with the rule's own destination: the
  category, the save path its existing torrents use, its tags, and its paused
  flag. That way the download lands where the rule's other downloads landed and
  Sonarr still picks it up.
- An episode qBittorrent already holds is skipped, not added twice; enable
  **先删除已有的种子和文件** to delete that torrent and its data first
  (irreversible), which is the only way a held episode downloads again.
- The result line reports how many were added and how many were skipped.

The inventory also includes links the plugin archived in MySQL (see below), so an
episode the feed has since dropped can still be re-added. Without a database only
the feed's current articles are available.

### Seasonal anime and MySQL

The **新番表** tab reads ACG Secrets.HK season pages from `202610` onward; older
seasons are never fetched. A season page carries one JSON-LD list (names,
alternate names, genres, staff, start date) and one HTML card per show (poster,
new/sequel mark, broadcast slot); the parser joins them by anime id and fetches a
detail page for the few cross-season cards that lack an original title. Rows live
in `anime` / `anime_seasons`; a season older than 12 hours is refreshed on the next
read, and **同步新番** forces it.

**创建RSS订阅** matches the anime's names (season/cour suffixes stripped) against
every subscribed feed's current articles, then:

- when Sonarr already has imported episode files, reads their release group and
  gives feeds carrying that group top priority (so a new season stays with the
  team used by earlier seasons); only when no matching feed carries the group
  does the normal ranking apply;
- ranks the remaining feeds by latest episode, episode coverage, and earliest
  release of the latest episode, and picks one source;
- creates one rule watching only that feed;
- if Sonarr already imported episodes of any season (including long-running
  absolute numbering such as a second season whose releases start at 15),
  excludes those exact matching feed titles (in regex mode) so qBittorrent only
  adds the missing episodes; the release-group priority still applies at the
  same time;
- sets `mustContain` to the matched title variants (OR) narrowed by the chosen
  source's usual resolution and preferred language group (simplified first,
  dual-sub next, traditional last), and `mustNotContain` to batch markers found
  in its matches;
- takes save path from the most common value in use and, when Sonarr is
  configured, the category from Sonarr's qBittorrent download client (usually
  `sonarr`);
- adds the Sonarr series title as the rule tag when Sonarr is configured;
- archives the chosen source's matching article links in `anime_links`.

If a rule already exists for the anime (stored subscription, Sonarr tag, or the
same show key), it is adopted instead of creating a second rule, and its tag is
added when Sonarr knows the series.

### Seasonal filters and search

Above the season list are status filters: all, subscribed, missing episodes,
no RSS rule, not in Sonarr, and fully imported. The search box matches the
Chinese title, original title, aliases, genre labels and English genre keys; it
also understands common simplified/traditional and English genre aliases (for
example 机甲 / 機甲 / mecha). A subscribed row shows the chosen feed name as a
blue tag after the green subscribed badge.

### Anime detail

Clicking a show's title (or double-clicking its row, or pressing **详情**) opens a
detail view for that anime. The icon next to the title opens its ACG Secrets page
in a new window. Going back restores the list's scroll position, and switching
tabs keeps the season, filters, search and an open detail. The view shows:

- **Sonarr**: the matched series, its path, imported release groups, imported/total
  episode counts and the regular-season episodes with air date and status
  (imported, missing, unaired, unmonitored), plus the quality of an imported file.
  Statuses are colour-coded
  (imported green, missing red, unmonitored amber); an incomplete Sonarr count is
  red in both the list and the detail header. An anime that is subscribed
  goes through the same lookup-and-add path as subscription creation; an
  unsubscribed one only shows what the existing Sonarr catalog already matches.
- **qBittorrent**: live torrents (progress, state, category, tags, save path) and
  historical rows from the plugin's `downloads` table, sorted by descending
  episode number first (including manually added magnets); within the same
  episode, newest added first, and unlabelled rows last. Each labelled
  episode is mapped to its Sonarr episode so the view also says whether that
  episode is already imported (imported status green, not imported red). For a
  subscribed anime, a magnet input below the list adds a missed episode: it uses
  the rule's Sonarr tag, save path and category, and the magnet is stored in both
  `anime_links` and `downloads` immediately.

The detail header, after **Re-download**, also offers **Manual import** and
**Clear records** for a subscribed, Sonarr-matched anime. Manual import scans
the download folders with Sonarr's manual-import candidates, keeps files that
map to this series and to episodes without a file, and starts ManualImport with
explicit series and episode ids. Clear records deletes qBittorrent tasks and
their downloaded files when the torrent ratio is at least 1 and its Sonarr
episode already has a file; the plugin `downloads` rows are kept and tagged
`[已结束]` so they stay visible in the detail history. Sonarr library files are
not deleted.

Manual import repair and unrelated queue cleanup are described under Sonarr
blocked imports.
- **RSS**: the rule's watched feeds, must/must-not filters, tags and how many
  archived links / qBittorrent episodes exist.

The **重新下载** button opens the same episode picker as the rules tab. Its
inventory now merges the current feed articles, the plugin archive and recorded
qBittorrent downloads. A re-download is added with the rule's Sonarr tag, save
path and category, so the existing NAS rename hook resolves the episode and
Sonarr imports it after completion.

### Link archive, downloads and re-download

`anime_links` keeps every feed article matched by a rule: title, link, magnet,
infohash, episode, feed, publication time and a downloaded flag. `downloads` keeps
what qBittorrent currently holds or has held: name, magnet, hashes, episode, save
path, category, tags, state and times. Rows outlive the torrent, so deleting a
completed torrent does not erase the link. A torrent belongs to a rule by tag or
`mustContain`; it belongs to an anime through the subscription mapping or its
title. When a torrent's infohash matches an archived link, the link is marked
downloaded.

A background sync runs every 15 minutes while `QBT_RSS_MYSQL_URL` is set, and
**同步新番** runs it on demand. The account needs permission to create those
tables in its database.

### Sonarr automatic import

Sonarr can only import a file when it can map it to a series and an episode.
Downloads whose release names are Chinese (for example `[ANi] 某番剧 - 02 ...`)
are rejected as an unknown series unless Sonarr has a matching alias or the file
has been renamed. The existing qBittorrent `On Torrent Added` hook on the NAS
renames a release when its rule tag is the Sonarr series title; rules created here
carry exactly that tag. When a rule is adopted and its tags lack the series title,
the Host adds it.

If Sonarr does not have the anime at all, the Host searches Sonarr's catalog
(lookup) and, only after a confident title match, adds the series using the
installation's defaults: the anime root folder when one exists, the first quality
profile, the first language profile, the `anime` tag, monitoring enabled and no
automatic missing-episode search. A series is never created without a confident
match. Without the Sonarr environment variables, rules still work but carry no
tag, and import depends on Sonarr recognizing the release name itself.

Sonarr sometimes refuses an otherwise correct release because TheXEM has an
unverified scene mapping for that episode (`importBlocked`). Untracked
qBittorrent downloads can also be blocked with `Unable to parse download` when
Sonarr's release parser cannot map the title, even though Manual Import resolves
the series and episode correctly. Every five minutes the Host checks Sonarr's
queue; for a single-episode blocked item whose filename already says `SxxEyy`
and whose Sonarr-resolved series/season/episode agree, it issues a ManualImport
command with an explicit episode id. For parse failures it resolves the target
through Sonarr's manual-import candidates when the queue record has no series
or episode id. It then removes the stuck queue record; the qBittorrent torrent
is normally kept, and is removed from the client only if Sonarr's normal ignore
path fails on the malformed queue record. If the numbering does not agree, it
leaves the item for manual review.

**Hide disabled** sits beside the rules search field: one click drops every paused
rule from the list, and the choice is remembered in this browser. When the filter
hides the whole list the page says so, instead of claiming there are no rules.

Two guards protect the destructive and the over-broad cases:

- Deleting a feed or folder states how many auto-download rules use it, because
  those rules keep existing and simply stop matching.
- A rule whose **must contain** and **must not contain** are both empty matches
  every new article. Saving such a rule requires ticking an explicit
  acknowledgement, and a rule must watch at least one feed. Creating a rule never
  overwrites an existing rule of the same name; use **Edit** for that.
- A stored rule in that match-everything state carries a visible
  **Matches every new article** tag in the list, so the state stays obvious long
  after it was created.
- **One show, one subscription.** Creating a rule is refused when another rule
  already subscribes to the same show: names are compared case- and
  width-insensitively with trailing season markers dropped (`S01`, `第二季`,
  `Season 2`, `Part 2`), and an identical **must contain** filter also counts as
  the same subscription. The refusal names the rule that already exists, so the
  fix is to edit that rule. Editing an existing rule is never blocked, so a rule
  set that already contained duplicates stays editable.
- Rules that already share a show (or a filter) with another rule carry a
  **Duplicate** tag whose tooltip names the other rules; remove or rename the
  redundant one.

## Configuration

The bundle ships its row in this directory's `cordis.patch.yml` with a placeholder
address. Set it from the plugin page's **Connection settings** dialog; it is
kept in the DSH credential store as the plugin setting `qbittorrent-rss/settings`
and is read before the profile/env fallback at startup. The username and password
are optional; both may stay empty when qBittorrent has no Web UI authentication. The profile's patch
layer (`~/.dsh/profiles/<profile>/cordis.patch.yml`) is only a first-run
fallback, and is migrated into plugin settings on the first qBittorrent request:

```yaml
- id: qbittorrent-rss
  name: '@local/qbittorrent-rss'
  config:
    requestTimeoutMs: 12000   # optional; baseUrl can still be used as a fallback
```

- `baseUrl` — Web UI root of the qBittorrent instance, without a trailing slash.
  The plugin page setting wins; the first-run fallback order is this row, the
  `QBT_BASE_URL` environment variable, then `http://localhost:8080`, and that
  fallback is saved into plugin settings once.
- `requestTimeoutMs` — one round trip's budget, default 12000.

Two more settings are read from the environment (or a repo-root / plugin `.env`,
never committed; see `.env.example`):
`QBT_RSS_MYSQL_URL` for the anime/anime_links/downloads store and
`QBT_RSS_SONARR_URL` + `QBT_RSS_SONARR_API_KEY` for tags and lookup. Optional
`mysqlUrl`, `sonarrUrl` and `sonarrApiKey` fields in the row override them.

Changing the address from the plugin page takes effect immediately; no profile
edit or plugin restart is needed.

## Sign-in

If qBittorrent whitelists your LAN for the Web UI (`AuthSubnetWhitelist`), the page
works with no login. Otherwise, open the status
chip and save a user name and password: the Host stores that pair as a credential
record (`qbittorrent-rss/webui`) in the DSH credential store, never in
configuration, and logs in on the first refused call.

## Limitations

- One qBittorrent instance per installed bundle; a second instance needs a second
  copy of the package with its own row id.
- The page does not stream per-torrent progress or article lists — it manages the
  subscription tree and its rules, not the download queue.
- Deleting a feed folder removes every feed inside it. The confirmation names the
  folder rather than each child.
- Rule editing covers the fields the rule list shows (filters, save path,
  category, watched feeds, enabled); torrent-level parameters that a rule already
  stores are preserved as they are but cannot be edited here.
- The show lookup is a heuristic over titles, not a catalogue: it cannot tell two
  shows apart when their names overlap inside one title. The preview names its
  choice so a wrong one is visible before you save.
- The seasonal table depends on ACG Secrets.HK's page structure; a site redesign
  breaks the fetch, and the stored rows stay readable until then.
- Sonarr series matching (including the auto-add fallback) is name-based; a
  confident match requires a normalized title or alias match, and a failed match
  creates no series.
- Duplicate detection runs when a rule is created, not on every read: rules that
  already existed before this guard stay until you delete one, and are only
  tagged.
- qBittorrent's own RSS article cache is separate from this plugin's link archive:
  its `rss_max_articles_per_feed` setting must be greater than 0 (500 or more is
  sensible) or its rules stop seeing new articles. The plugin reads feeds directly,
  so its own archive works regardless, but qBittorrent still has to match them.
- The page calls qBittorrent directly on every change; there is no live push, so
  changes made elsewhere appear after **Reload list**. **Refresh** on a feed row
  asks qBittorrent to re-download that feed, which is a different action.
- qBittorrent 5.x reads POST parameters from the request body; this bundle always
  sends form-encoded bodies, so it does not work against a pre-5.0 server that
  expects query parameters.
