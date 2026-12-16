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
| Feeds | refresh one feed, rename or move it (a `folder/name` path moves it into that folder), delete it, add a new one |
| Auto-download rules | enable or disable, edit, delete, see the episodes it already downloaded, re-download episodes, create a rule from just a show name (or fill it in by hand); hide disabled rules |

Rules name their feeds by RSS URL, which is what qBittorrent stores, so the page
resolves those URLs back to feed names for display; the rules tab searches those
names as well as the rule's own fields.

### Creating a rule from a show name

**新建规则** opens with one field: the show name. **查找并填充** scans every
subscribed feed and fills the rest of the form:

1. It reads the articles qBittorrent already downloaded for each feed
   (`rss/items?withData=true`, cached for 30 seconds; no extra network from this
   machine). A feed that has never been refreshed shows nothing.
2. A title matches when it contains the typed name, or every word of it.
3. Feeds that stopped carrying the show fall outside a 7-day window behind the
   newest release; among the rest it picks the feed whose newest matching article
   is **earliest**, i.e. the team that had the current episode out first.
4. `mustContain` becomes the show name as that feed writes it (taken from the
   title, so a partial query does not become an over-broad filter) plus the
   resolution and the bracketed language group most of that feed's releases
   share. qBittorrent matches every space-separated token independently, so the
   order is only for reading.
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

Only articles qBittorrent still keeps can be re-added: the feed holds the latest
200 articles per source, so a much older episode has nothing left to add from.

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
address. Do not edit it; override the address in your profile's own patch layer
(`~/.dsh/profiles/<profile>/cordis.patch.yml`), which never enters this repository:

```yaml
- id: qbittorrent-rss
  name: '@local/qbittorrent-rss'
  config:
    baseUrl: 'http://<qbittorrent-host>:<port>'
    requestTimeoutMs: 12000
```

- `baseUrl` — Web UI root of the qBittorrent instance, without a trailing slash.
  Fallback order: this row, the `QBT_BASE_URL` environment variable, then
  `http://localhost:8080`.
- `requestTimeoutMs` — one round trip's budget, default 12000.

After editing, turn the plugin off and on in **Settings → Plugins**, or restart
DSH: the connector reads its address when the row starts.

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
  shows apart when their names overlap inside one title, and it only picks among
  feeds qBittorrent has already fetched. The preview names its choice so a wrong
  one is visible before you save.
- Duplicate detection runs when a rule is created, not on every read: rules that
  already existed before this guard stay until you delete one, and are only
  tagged.
- The page calls qBittorrent directly on every change; there is no live push, so
  changes made elsewhere appear after **Reload list**. **Refresh** on a feed row
  asks qBittorrent to re-download that feed, which is a different action.
- qBittorrent 5.x reads POST parameters from the request body; this bundle always
  sends form-encoded bodies, so it does not work against a pre-5.0 server that
  expects query parameters.
