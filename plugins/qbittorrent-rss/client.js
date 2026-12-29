/**
 * Browser half of the qBittorrent RSS bundle: the left-sidebar entry and the
 * management page it opens in the main column.
 *
 * The page talks to its own host half through `qbittorrent-rss/api` on the same
 * origin: one GET for the whole state, one POST per action. Nothing here reads
 * another plugin's DOM, imports a Harness client package, or writes outside its
 * own React tree; every surface color comes from `--dsw-alias-*` tokens.
 */
window.__ModuleLoader__.load({
  id: '@local/qbittorrent-rss',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    /** Sidebar list id and main-panel key: one id addresses both. */
    const PANEL_ID = 'qbittorrent-rss'
    /** Dictionary namespace owned by this bundle. */
    const NS = 'qbittorrent-rss'
    /** Same-origin JSON API registered by the host half. */
    const API = 'qbittorrent-rss/api'
    /** Browser key remembering the rules filter; the preference is cosmetic. */
    const HIDE_DISABLED_KEY = 'dsh.qbittorrent-rss.hideDisabled'

    const zh = {
      'panel': 'qBittorrent RSS',
      'page.title': 'qBittorrent RSS 订阅',
      'tabs.feeds': '订阅源',
      'tabs.rules': '自动下载规则',
      'tabs.anime': '新番表',
      'action.refresh': '刷新',
      'action.reload': '刷新列表',
      'action.addFeed': '添加订阅',
      'action.addRule': '新建规则',
      'action.cancel': '取消',
      'action.close': '关闭',
      'action.save': '保存',
      'action.delete': '删除',
      'action.rename': '重命名',
      'action.edit': '编辑',
      'action.retry': '重试',
      'action.connection': '连接设置',
      'action.clearLogin': '清除登录',
      'action.saveAddress': '保存地址',
      'action.dismiss': '忽略',
      'search.feeds': '搜索订阅源',
      'search.rules': '搜索规则名称、关键词或订阅源',
      'field.url': 'RSS 地址',
      'field.urlHint': '以 http:// 或 https:// 开头的完整地址',
      'field.path': '显示名称或路径',
      'field.pathHint': '例如 「动画/字幕组」；留空则由 qBittorrent 自动命名',
      'field.ruleName': '规则名称',
      'rule.query': '番剧名称',
      'rule.queryHint': '只填番剧名即可：按更新最全、再按更新最早的顺序选一个源，并自动填好包含/不包含和监视的源',
      'rule.find': '查找并填充',
      'rule.searching': '查找中…',
      'placeholder.query': '例如 某暗部的少女共栖',
      'rule.found': '已选源「{feed}」：{count} 条匹配（最新 {time}）',
      'rule.moreCandidates': '另有 {count} 个源也有这部番',
      'field.mustContain': '必须包含',
      'field.mustNotContain': '不能包含',
      'field.savePath': '保存路径',
      'field.category': '分类',
      'field.baseUrl': 'qBittorrent 地址',
      'field.baseUrlHint': '例如 http://qbittorrent:8080（末尾不带 /）',
      'field.username': '用户名',
      'field.password': '密码',
      'field.enabled': '启用这条规则',
      'field.feeds': '监视的订阅源',
      'placeholder.url': 'https://example.com/feed.xml',
      'placeholder.path': '动画/字幕组',
      'placeholder.ruleName': '例如 某部新番',
      'placeholder.mustContain': '例如 1080p',
      'placeholder.mustNotContain': '例如 合集',
      'placeholder.category': '例如 sonarr',
      'placeholder.savePath': '例如 /Downloads',
      'state.loading': '正在读取 qBittorrent…',
      'state.emptyFeeds': '还没有订阅源',
      'state.emptyRules': '还没有自动下载规则',
      'state.emptyFiltered': '没有匹配的内容',
      'conn.ok': '已连接',
      'conn.error': '连接异常',
      'conn.idle': '未连接',
      'conn.version': 'qBittorrent {version}',
      'conn.loginConfigured': '已保存登录',
      'conn.loginMissing': '未保存登录',
      'rules.enabled': '已启用',
      'rules.disabled': '已停用',
      'rules.lastMatch': '最近匹配：{time}',
      'rules.neverMatched': '尚未匹配到内容',
      'rules.feedCount': '{count} 个订阅源',
      'rules.noFeeds': '未关联订阅源',
      'rules.unresolvedFeeds': '{count} 个已失效的订阅地址',
      'rules.moreFeeds': '等 {count} 个',
      'rules.matchAll': '匹配所有新文章',
      'rules.hideDisabled': '隐藏已停用',
      'rule.episodes': '已下载 {episodes}',
      'rule.noEpisodes': '未下载任何集',
      'rule.episodesTitle': '按 qBittorrent 中现有的种子统计',
      'action.redownload': '重新下载',
      'action.manualImport': '手动导入',
      'action.clearRecords': '清除记录',
      'anime.manualImporting': '导入中…',
      'clear.title': '清除已结束的种子',
      'clear.body': '将删除「{name}」中分享率 ≥ 1 且已成功导入 Sonarr 的 qBittorrent 任务和下载文件；插件数据库里的下载记录会保留，并给这些记录加上「[已结束]」标签。Sonarr 媒体库文件不会删除。',
      'clear.confirm': '清除记录',
      'clear.result': '已清除 {removed} 个种子，下载记录保留并标记 [已结束]',
      'clear.none': '没有分享率 ≥ 1 且已导入 Sonarr 的种子。',
      'toast.manualImported': '已手动导入 {count} 集',
      'toast.manualImportStarted': '已开始手动导入 {count} 集，稍后刷新查看结果',
      'anime.detailDownloadEnded': '[已结束]',
      'redownload.title': '重新下载剧集',
      'redownload.loading': '正在读取订阅源…',
      'redownload.empty': '订阅源和插件存档里都没有这部剧的可下载链接了。',
      'redownload.present': '已有',
      'redownload.missing': '缺失',
      'redownload.noMagnet': '无链接',
      'redownload.replace': '先删除已有的种子和文件（不可恢复），再重新下载',
      'redownload.confirm': '重新下载 {count} 集',
      'redownload.result': '已加入 {added} 集，跳过 {skipped} 集',
      'redownload.hint': '列出订阅源当前文章和插件存档的历史链接；已存在的集要勾选“先删除”才会重新下载。下载会带上规则的 Sonarr tag，完成后自动导入 Sonarr。',
      'error.no-episodes': '这条规则在订阅源里没有可下载的剧集。',
      'rules.hiddenCount': '已停用 {count} 条',
      'rules.allHidden': '{count} 条规则都已停用，已按「隐藏已停用」隐藏。',
      'rules.duplicate': '重复订阅',
      'rules.duplicateWith': '与这些规则是同一部番剧：{names}',
      'feeds.folder': '文件夹',
      'delete.feed.title': '删除订阅源',
      'delete.feed.body': '将从 qBittorrent 中删除「{name}」。已下载的文件不受影响。',
      'delete.feed.rules': '有 {count} 条自动下载规则正在使用它；删除后这些规则不会再匹配到它。',
      'delete.folder.body': '「{name}」是文件夹，删除会连同其中的所有订阅源一起移除。',
      'delete.folder.rules': '该文件夹含 {feeds} 个订阅，其中 {rules} 条规则正在使用它们；删除后这些规则不会再匹配到。',
      'delete.rule.title': '删除规则',
      'delete.rule.body': '将删除规则「{name}」。订阅源会保留。',
      'rename.title': '重命名或移动',
      'addFeed.title': '添加订阅',
      'addRule.title': '新建自动下载规则',
      'editRule.title': '编辑自动下载规则',
      'rule.guard.title': '这条规则会匹配所有新文章',
      'rule.guard.body': '「必须包含」和「不能包含」都为空时，qBittorrent 会把所选订阅源的每一篇新文章都加入下载。',
      'rule.guard.confirm': '我明白，仍要这样保存',
      'login.title': 'qBittorrent 连接设置',
      'login.hint': 'qBittorrent 地址保存在插件设置里，不需要修改 DSH profile；Web UI 登录信息保存在 DSH 凭据库。',
      'toast.added': '已添加订阅',
      'toast.removed': '已删除',
      'toast.refreshed': '已开始刷新订阅',
      'toast.renamed': '已更新名称',
      'toast.ruleSaved': '规则已保存',
      'toast.ruleEnabled': '规则已启用',
      'toast.ruleDisabled': '规则已停用',
      'toast.ruleRemoved': '规则已删除',
      'toast.loginSaved': '登录信息已保存',
      'toast.loginCleared': '登录信息已清除',
      'toast.baseUrlSaved': 'qBittorrent 地址已保存',
      'error.unreachable': '无法连接 qBittorrent，请确认地址和服务状态。',
      'error.timeout': 'qBittorrent 没有在规定时间内响应。',
      'error.unauthorized': 'qBittorrent 需要登录，请打开「连接设置」填写用户名和密码。',
      'error.duplicate-feed': '这个 RSS 地址已经订阅过了。',
      'error.rule-exists': '已经有同名的规则，请换一个名称，或直接编辑那条规则。',
      'error.duplicate-rule': '「{rule}」已经订阅了同一部番剧。请直接编辑那一条，或换一部番剧再新建。',
      'error.no-match': '所有订阅源里都没有找到包含「{query}」的文章。请检查番剧名，或先在 qBittorrent 里刷新订阅源。',
      'error.not-found': '这条订阅或规则已经不存在，请刷新列表。',
      'error.invalid': '输入的内容不符合要求。',
      'error.invalidBaseUrl': 'qBittorrent 地址格式不对，请填写 http:// 或 https:// 开头的完整地址。',
      'error.settingsUnavailable': '当前环境没有可用的凭据存储，无法保存插件设置。',
      'error.transport': '与 DSH 的连接中断，请重试。',
      'error.generic': '操作失败。',
      'error.detail': '详情：{message}',
      'error.partial': '改动已保存，但读取最新状态失败。',
      'anime.season': '季度',
      'anime.sync': '同步新番',
      'anime.syncing': '同步中…',
      'anime.synced': '已同步：{links} 条链接 · {torrents} 个种子',
      'anime.loading': '正在读取新番表…',
      'anime.empty': '这个季度还没有数据',
      'anime.subscribe': '创建RSS订阅',
      'anime.subscribing': '创建中…',
      'anime.subscribed': '已订阅',
      'anime.new': '新作',
      'anime.continue': '续作',
      'anime.air': '播出：{time}',
      'anime.sonarr': 'Sonarr 已匹配',
      'anime.noSonarr': 'Sonarr 未找到',
      'anime.sonarrCount': 'Sonarr 已导入 {files}/{aired} 集',
      'anime.searchPlaceholder': '搜索番剧名、原名、别名或题材，例如 机甲',
      'anime.filterAll': '全部',
      'anime.filterSubscribed': '已订阅',
      'anime.filterMissing': '缺失集',
      'anime.filterUnsubscribed': 'RSS未配置',
      'anime.filterNotInSonarr': 'Sonarr未找到',
      'anime.filterComplete': '已导入完',
      'anime.filterEmpty': '没有符合搜索或过滤条件的番剧',
      'anime.showingCount': '显示 {shown} / {total}',
      'anime.source': '订阅组：{source}',
      'anime.detail': '详情',
      'anime.back': '返回新番表',
      'anime.openSite': '在 ACG Secrets 打开「{title}」（新窗口）',
      'anime.refreshing': '更新中…',
      'action.clearSearch': '清除搜索',
      'action.clearFilters': '清除搜索和筛选',
      'action.showDisabled': '显示已停用',
      'discard.body': '有未保存的改动，关闭后会丢失。',
      'discard.keep': '继续编辑',
      'discard.confirm': '放弃改动',
      'redownload.replaceWarn': '将从 qBittorrent 永久删除所选中已有的 {count} 集的种子和文件，无法恢复。',
      'redownload.replaceNone': '所选剧集都还没有下载，不会删除任何文件。',
      'redownload.replaceConfirm': '删除已有并重新下载 {count} 集',
      'torrent.error': '出错',
      'torrent.missingFiles': '文件丢失',
      'torrent.seeding': '做种中',
      'torrent.completed': '已完成',
      'torrent.queued': '排队中',
      'torrent.stalledDownload': '等待连接',
      'torrent.checking': '校验中',
      'torrent.allocating': '分配空间中',
      'torrent.downloading': '下载中',
      'torrent.metadata': '获取元数据中',
      'torrent.stopped': '已暂停',
      'torrent.moving': '移动中',
      'torrent.added': '已添加',
      'anime.detailLoading': '正在读取详情…',
      'anime.detailSonarr': 'Sonarr 情况',
      'anime.detailSonarrNotConfigured': '还没有配置 Sonarr（环境变量 QBT_RSS_SONARR_URL / QBT_RSS_SONARR_API_KEY）。',
      'anime.detailSonarrUnmatched': 'Sonarr 里还没有这部剧；创建 RSS 订阅时会尝试按标题查询并自动添加。',
      'anime.detailSeriesPath': '路径：{path}',
      'anime.detailSonarrStats': '已导入 {files} / {aired} 集（共 {total} 集）',
      'anime.detailReleaseGroups': '已导入发布组：{groups}',
      'anime.detailEpisodesEmpty': 'Sonarr 里还没有剧集数据。',
      'anime.episodeHasFile': '已导入',
      'anime.episodeMissing': '缺失',
      'anime.episodeUnaired': '未播出',
      'anime.episodeUnmonitored': '未监控',
      'anime.episodeAirs': '播出：{time}',
      'anime.detailRss': 'RSS 订阅情况',
      'anime.detailRssNone': '还没有 RSS 订阅。创建后会拉取所有匹配源的全部链接并归档。',
      'anime.detailRssFeeds': '监视源：{feeds}',
      'anime.detailRssFilters': '包含：{must} ／ 排除：{mustNot}',
      'anime.detailRssRegex': '包含 / 排除：使用正则表达式过滤（长表达式已隐藏）',
      'anime.detailRssTags': '规则标签：{tags}',
      'anime.detailRssArchive': '存档：{links} 条可用链接，qBittorrent 中 {present} 集',
      'anime.detailRedownloadHint': '重新下载会带上规则的 Sonarr tag，下载完成后由现有重命名钩子自动导入 Sonarr。',
      'anime.detailDownloads': 'qBittorrent 下载情况',
      'anime.detailDownloadsNone': 'qBittorrent 里没有这部剧的种子或历史记录。',
      'anime.detailDownloadsCount': 'qBittorrent 中 {live} 个，历史记录共 {total} 个',
      'anime.detailDownloadLive': 'qB 中',
      'anime.detailDownloadHistory': '历史记录',
      'anime.detailDownloadImported': 'Sonarr 已导入',
      'anime.detailDownloadNotImported': 'Sonarr 未导入',
      'anime.detailMagnetTitle': '手动添加磁力链',
      'anime.detailMagnetHint': '用于补下 RSS 错过的集数；会带上本规则的 Sonarr tag、保存路径和分类，下载完成后由现有重命名钩子自动导入 Sonarr。',
      'anime.detailMagnetPlaceholder': '粘贴磁力链，例如 magnet:?xt=urn:btih:...',
      'anime.detailMagnetAdd': '添加磁力链',
      'anime.detailMagnetAdding': '添加中…',
      'anime.detailMagnetNoRule': '这条番还没有 RSS 订阅；先创建订阅，再手动补磁力链。',
      'anime.detailDownloadState': '状态：{state}',
      'anime.detailDownloadProgress': '进度：{percent}%',
      'anime.detailDownloadSavePath': '保存到：{path}',
      'toast.animeSubscribed': '已创建 RSS 订阅「{rule}」',
      'toast.animeSubscribedNoSonarr': '已创建 RSS 订阅「{rule}」，但 Sonarr 里没找到对应剧集，自动导入需要先在 Sonarr 添加这部剧',
      'toast.animeSubscribedSource': '已创建 RSS 订阅「{rule}」（源：{source}）',
      'toast.magnetAdded': '磁力链已添加，下载后会按规则 tag 自动导入 Sonarr',
      'toast.animeSubscribedSourceNoSonarr': '已创建 RSS 订阅「{rule}」（源：{source}），但 Sonarr 里没找到对应剧集，自动导入需要先在 Sonarr 添加这部剧',
      'error.dbNotConfigured': '还没有配置 MySQL 连接（环境变量 QBT_RSS_MYSQL_URL）',
      'error.badSeason': '季度参数不合法。',
      'error.notSubscribed': '这个番剧还没有 RSS 订阅规则。',
      'error.duplicateTorrent': 'qBittorrent 里已经有这个磁力链对应的种子了。',
      'error.sonarrNotConfigured': '还没有配置 Sonarr。',
      'error.sonarrNotFound': 'Sonarr 里还没有这部剧。',
      'error.noImportCandidates': '没有找到可以手动导入的文件，可能已经全部导入。',
      'error.manualImportFailed': 'Sonarr 手动导入失败，请稍后重试。',
      'count.feeds': '{count} 个订阅源',
      'count.rules': '{count} 条规则',
    }

    const en = {
      'panel': 'qBittorrent RSS',
      'page.title': 'qBittorrent RSS',
      'tabs.feeds': 'Feeds',
      'tabs.rules': 'Auto-download rules',
      'tabs.anime': 'Seasonal anime',
      'action.refresh': 'Refresh',
      'action.reload': 'Reload list',
      'action.addFeed': 'Add feed',
      'action.addRule': 'New rule',
      'action.cancel': 'Cancel',
      'action.close': 'Close',
      'action.save': 'Save',
      'action.delete': 'Delete',
      'action.rename': 'Rename',
      'action.edit': 'Edit',
      'action.retry': 'Retry',
      'action.connection': 'Connection',
      'action.clearLogin': 'Clear sign-in',
      'action.saveAddress': 'Save address',
      'action.dismiss': 'Dismiss',
      'search.feeds': 'Search feeds',
      'search.rules': 'Search rule names, filters, or feeds',
      'field.url': 'RSS URL',
      'field.urlHint': 'Full address starting with http:// or https://',
      'field.path': 'Display name or path',
      'field.pathHint': 'For example “Anime/Sub group”; leave empty to let qBittorrent name it',
      'field.ruleName': 'Rule name',
      'rule.query': 'Show name',
      'rule.queryHint': 'Just the show name: the plugin ranks feeds by the latest episode and earliest release, picks one source, and fills in the filters and watched feed',
      'rule.find': 'Find and fill',
      'rule.searching': 'Searching…',
      'placeholder.query': 'For example, a show title',
      'rule.found': 'Using “{feed}”: {count} matches (newest {time})',
      'rule.moreCandidates': '{count} other feeds also carry it',
      'field.mustContain': 'Must contain',
      'field.mustNotContain': 'Must not contain',
      'field.savePath': 'Save path',
      'field.category': 'Category',
      'field.baseUrl': 'qBittorrent address',
      'field.baseUrlHint': 'For example http://qbittorrent:8080 (no trailing slash)',
      'field.username': 'User name',
      'field.password': 'Password',
      'field.enabled': 'Enable this rule',
      'field.feeds': 'Feeds it watches',
      'placeholder.url': 'https://example.com/feed.xml',
      'placeholder.path': 'Anime/Sub group',
      'placeholder.ruleName': 'For example, a show title',
      'placeholder.mustContain': 'For example, 1080p',
      'placeholder.mustNotContain': 'For example, batch',
      'placeholder.category': 'For example, sonarr',
      'placeholder.savePath': 'For example, /Downloads',
      'state.loading': 'Reading qBittorrent…',
      'state.emptyFeeds': 'No feeds yet',
      'state.emptyRules': 'No auto-download rules yet',
      'state.emptyFiltered': 'Nothing matches',
      'conn.ok': 'Connected',
      'conn.error': 'Connection problem',
      'conn.idle': 'Not connected',
      'conn.version': 'qBittorrent {version}',
      'conn.loginConfigured': 'Sign-in saved',
      'conn.loginMissing': 'No sign-in saved',
      'rules.enabled': 'Enabled',
      'rules.disabled': 'Disabled',
      'rules.lastMatch': 'Last match: {time}',
      'rules.neverMatched': 'No match yet',
      'rules.feedCount': '{count} feeds',
      'rules.noFeeds': 'No feeds attached',
      'rules.unresolvedFeeds': '{count} stale feed URLs',
      'rules.moreFeeds': 'and {count} more',
      'rules.matchAll': 'Matches every new article',
      'rules.hideDisabled': 'Hide disabled',
      'rule.episodes': 'Downloaded {episodes}',
      'rule.noEpisodes': 'Nothing downloaded',
      'rule.episodesTitle': 'Counted from the torrents qBittorrent currently holds',
      'action.redownload': 'Re-download',
      'action.manualImport': 'Manual import',
      'action.clearRecords': 'Clear records',
      'anime.manualImporting': 'Importing…',
      'clear.title': 'Clear finished torrents',
      'clear.body': 'Deletes qBittorrent tasks and downloaded files for “{name}” whose ratio is at least 1 and whose Sonarr episode is imported. The plugin database history is kept and tagged [已结束]. Sonarr library files are not deleted.',
      'clear.confirm': 'Clear records',
      'clear.result': 'Removed {removed} torrents; history kept and marked [已结束]',
      'clear.none': 'No torrent has ratio ≥ 1 with an imported Sonarr episode.',
      'toast.manualImported': 'Manually imported {count} episode(s)',
      'toast.manualImportStarted': 'Manual import started for {count} episode(s); refresh shortly',
      'anime.detailDownloadEnded': 'Finished',
      'redownload.title': 'Re-download episodes',
      'redownload.loading': 'Reading the feeds…',
      'redownload.empty': 'Neither the feeds nor the plugin archive has a downloadable link for this show.',
      'redownload.present': 'Have it',
      'redownload.missing': 'Missing',
      'redownload.noMagnet': 'No link',
      'redownload.replace': 'Delete the held torrent and its files first (irreversible), then download again',
      'redownload.confirm': 'Re-download {count}',
      'redownload.result': 'Added {added}, skipped {skipped}',
      'redownload.hint': 'Listed here are the current feed articles and links kept by the plugin archive. A held episode is re-downloaded only with “delete first”. The rule’s Sonarr tag is attached, so the download is imported into Sonarr after completion.',
      'error.no-episodes': 'This rule has no downloadable episode in the feeds.',
      'rules.hiddenCount': '{count} disabled',
      'rules.allHidden': 'All {count} rules are disabled and hidden by “Hide disabled”.',
      'rules.duplicate': 'Duplicate',
      'rules.duplicateWith': 'Same show as: {names}',
      'feeds.folder': 'Folder',
      'delete.feed.title': 'Delete feed',
      'delete.feed.body': 'Removes “{name}” from qBittorrent. Downloaded files are kept.',
      'delete.feed.rules': '{count} auto-download rules use it; they will stop matching it.',
      'delete.folder.body': '“{name}” is a folder; deleting it also removes every feed inside.',
      'delete.folder.rules': 'The folder holds {feeds} feeds, {rules} rules use them, and those rules will stop matching.',
      'delete.rule.title': 'Delete rule',
      'delete.rule.body': 'Deletes the rule “{name}”. Its feeds stay subscribed.',
      'rename.title': 'Rename or move',
      'addFeed.title': 'Add a feed',
      'addRule.title': 'New auto-download rule',
      'editRule.title': 'Edit auto-download rule',
      'rule.guard.title': 'This rule would match every new article',
      'rule.guard.body': 'With both filters empty, qBittorrent downloads every new article of the selected feeds.',
      'rule.guard.confirm': 'I understand, save it anyway',
      'login.title': 'qBittorrent connection settings',
      'login.hint': 'The qBittorrent address is stored in plugin settings, not the DSH profile; Web UI sign-in is stored in the DSH credential store.',
      'toast.added': 'Feed added',
      'toast.removed': 'Deleted',
      'toast.refreshed': 'Feed refresh started',
      'toast.renamed': 'Renamed',
      'toast.ruleSaved': 'Rule saved',
      'toast.ruleEnabled': 'Rule enabled',
      'toast.ruleDisabled': 'Rule disabled',
      'toast.ruleRemoved': 'Rule deleted',
      'toast.loginSaved': 'Sign-in saved',
      'toast.loginCleared': 'Sign-in cleared',
      'toast.baseUrlSaved': 'qBittorrent address saved',
      'error.unreachable': 'Cannot reach qBittorrent. Check the address and that it is running.',
      'error.timeout': 'qBittorrent did not answer in time.',
      'error.unauthorized': 'qBittorrent requires a sign-in. Open Connection to add a user name and password.',
      'error.duplicate-feed': 'That RSS URL is already subscribed.',
      'error.rule-exists': 'A rule with that name already exists. Pick another name, or edit that rule.',
      'error.duplicate-rule': '"{rule}" already subscribes to the same show. Edit that rule instead, or pick a different show.',
      'error.no-match': 'No subscribed feed has an article for "{query}". Check the name, or refresh the feeds in qBittorrent first.',
      'error.not-found': 'This feed or rule no longer exists. Reload the list.',
      'error.invalid': 'The input is not valid.',
      'error.invalidBaseUrl': 'The qBittorrent address is not a valid http:// or https:// URL.',
      'error.settingsUnavailable': 'No credential store is available to save plugin settings.',
      'error.transport': 'Lost the connection to DSH. Try again.',
      'error.generic': 'The operation failed.',
      'error.detail': 'Details: {message}',
      'error.partial': 'The change was saved, but reading the latest state failed.',
      'anime.season': 'Season',
      'anime.sync': 'Sync anime',
      'anime.syncing': 'Syncing…',
      'anime.synced': 'Synced: {links} links, {torrents} torrents',
      'anime.loading': 'Reading the season table…',
      'anime.empty': 'No data for this season yet',
      'anime.subscribe': 'Create RSS subscription',
      'anime.subscribing': 'Creating…',
      'anime.subscribed': 'Subscribed',
      'anime.new': 'New',
      'anime.continue': 'Sequel',
      'anime.air': 'Airs: {time}',
      'anime.sonarr': 'Matched in Sonarr',
      'anime.noSonarr': 'Not in Sonarr',
      'anime.sonarrCount': 'Sonarr {files}/{aired} episodes imported',
      'anime.searchPlaceholder': 'Search titles, aliases, or genres, e.g. mecha',
      'anime.filterAll': 'All',
      'anime.filterSubscribed': 'Subscribed',
      'anime.filterMissing': 'Missing episodes',
      'anime.filterUnsubscribed': 'No RSS rule',
      'anime.filterNotInSonarr': 'Not in Sonarr',
      'anime.filterComplete': 'Fully imported',
      'anime.filterEmpty': 'No anime matches the search or filters',
      'anime.showingCount': 'Showing {shown} / {total}',
      'anime.source': 'Subscription group: {source}',
      'anime.detail': 'Details',
      'anime.back': 'Back to season',
      'anime.openSite': 'Open “{title}” on ACG Secrets (new window)',
      'anime.refreshing': 'Updating…',
      'action.clearSearch': 'Clear search',
      'action.clearFilters': 'Clear search and filters',
      'action.showDisabled': 'Show disabled',
      'discard.body': 'You have unsaved changes. Closing discards them.',
      'discard.keep': 'Keep editing',
      'discard.confirm': 'Discard changes',
      'redownload.replaceWarn': 'Permanently deletes the torrents and files of the {count} selected episode(s) you already have. This cannot be undone.',
      'redownload.replaceNone': 'None of the selected episodes is downloaded yet, so no file is deleted.',
      'redownload.replaceConfirm': 'Delete held and re-download {count}',
      'torrent.error': 'Error',
      'torrent.missingFiles': 'Files missing',
      'torrent.seeding': 'Seeding',
      'torrent.completed': 'Completed',
      'torrent.queued': 'Queued',
      'torrent.stalledDownload': 'Waiting for peers',
      'torrent.checking': 'Checking',
      'torrent.allocating': 'Allocating space',
      'torrent.downloading': 'Downloading',
      'torrent.metadata': 'Fetching metadata',
      'torrent.stopped': 'Paused',
      'torrent.moving': 'Moving',
      'torrent.added': 'Added',
      'anime.detailLoading': 'Reading details…',
      'anime.detailSonarr': 'Sonarr',
      'anime.detailSonarrNotConfigured': 'Sonarr is not configured (QBT_RSS_SONARR_URL / QBT_RSS_SONARR_API_KEY).',
      'anime.detailSonarrUnmatched': 'Sonarr does not have this series yet; creating the RSS subscription will try a title lookup and add it.',
      'anime.detailSeriesPath': 'Path: {path}',
      'anime.detailSonarrStats': 'Imported {files} / {aired} episodes ({total} total)',
      'anime.detailReleaseGroups': 'Imported release groups: {groups}',
      'anime.detailEpisodesEmpty': 'Sonarr has no episode data yet.',
      'anime.episodeHasFile': 'Imported',
      'anime.episodeMissing': 'Missing',
      'anime.episodeUnaired': 'Unaired',
      'anime.episodeUnmonitored': 'Unmonitored',
      'anime.episodeAirs': 'Airs: {time}',
      'anime.detailRss': 'RSS subscription',
      'anime.detailRssNone': 'No RSS subscription yet. Creating one pulls every matching link from every feed and archives it.',
      'anime.detailRssFeeds': 'Watches: {feeds}',
      'anime.detailRssFilters': 'Must contain: {must} / Must not contain: {mustNot}',
      'anime.detailRssRegex': 'Must contain / must not contain: regex filter (long expressions hidden)',
      'anime.detailRssTags': 'Rule tags: {tags}',
      'anime.detailRssArchive': 'Archive: {links} usable links, {present} episodes in qBittorrent',
      'anime.detailRedownloadHint': 'Re-downloads carry the rule’s Sonarr tag, so the existing rename hook imports them into Sonarr after completion.',
      'anime.detailDownloads': 'qBittorrent downloads',
      'anime.detailDownloadsNone': 'qBittorrent has no torrents or history for this show.',
      'anime.detailDownloadsCount': '{live} live in qBittorrent, {total} in history',
      'anime.detailDownloadLive': 'Live',
      'anime.detailDownloadHistory': 'History',
      'anime.detailDownloadImported': 'In Sonarr',
      'anime.detailDownloadNotImported': 'Not in Sonarr',
      'anime.detailMagnetTitle': 'Add a magnet link manually',
      'anime.detailMagnetHint': 'Use this to fill an episode RSS missed. The rule’s Sonarr tag, save path and category are attached, so the rename hook imports it after download.',
      'anime.detailMagnetPlaceholder': 'Paste a magnet link, e.g. magnet:?xt=urn:btih:...',
      'anime.detailMagnetAdd': 'Add magnet',
      'anime.detailMagnetAdding': 'Adding…',
      'anime.detailMagnetNoRule': 'This anime has no RSS subscription yet; create one before adding a magnet manually.',
      'anime.detailDownloadState': 'State: {state}',
      'anime.detailDownloadProgress': 'Progress: {percent}%',
      'anime.detailDownloadSavePath': 'Saved to: {path}',
      'toast.animeSubscribed': 'Created RSS subscription “{rule}”',
      'toast.animeSubscribedNoSonarr': 'Created RSS subscription “{rule}”, but Sonarr has no matching series yet; add the series in Sonarr for automatic import',
      'toast.animeSubscribedSource': 'Created RSS subscription “{rule}” (source: {source})',
      'toast.magnetAdded': 'Magnet added; it will import into Sonarr after download',
      'toast.animeSubscribedSourceNoSonarr': 'Created RSS subscription “{rule}” (source: {source}), but Sonarr has no matching series yet; add the series in Sonarr for automatic import',
      'error.dbNotConfigured': 'MySQL is not configured yet (environment variable QBT_RSS_MYSQL_URL)',
      'error.badSeason': 'The season value is not valid.',
      'error.notSubscribed': 'This anime has no RSS subscription rule yet.',
      'error.duplicateTorrent': 'qBittorrent already has the torrent for that magnet link.',
      'error.sonarrNotConfigured': 'Sonarr is not configured.',
      'error.sonarrNotFound': 'Sonarr does not have a matching series yet.',
      'error.noImportCandidates': 'No matching files are waiting for manual import; they may already be imported.',
      'error.manualImportFailed': 'Sonarr ManualImport failed; try again shortly.',
      'count.feeds': '{count} feeds',
      'count.rules': '{count} rules',
    }

    /** Failure code to localized line; an unmapped code keeps its technical detail. */
    const ERROR_KEYS = {
      'qb/unreachable': 'error.unreachable',
      'qb/timeout': 'error.timeout',
      'qb/unauthorized': 'error.unauthorized',
      'qb/duplicate-feed': 'error.duplicate-feed',
      'qb/rule-exists': 'error.rule-exists',
      'qb/duplicate-rule': 'error.duplicate-rule',
      'qb/no-match': 'error.no-match',
      'qb/no-episodes': 'error.no-episodes',
      'anime/db-not-configured': 'error.dbNotConfigured',
      'anime/bad-season': 'error.badSeason',
      'anime/not-found': 'error.not-found',
      'anime/not-subscribed': 'error.notSubscribed',
      'qb/duplicate-torrent': 'error.duplicateTorrent',
      'qb/invalid-base-url': 'error.invalidBaseUrl',
      'qb/settings-unavailable': 'error.settingsUnavailable',
      'sonarr/not-configured': 'error.sonarrNotConfigured',
      'sonarr/not-found': 'error.sonarrNotFound',
      'sonarr/no-import-candidates': 'error.noImportCandidates',
      'sonarr/manual-import-failed': 'error.manualImportFailed',
      'qb/not-found': 'error.not-found',
      'qb/invalid-argument': 'error.invalid',
      'qb/credentials-unavailable': 'error.generic',
      'request/internal': 'error.generic',
      'error.partial': 'error.partial',
      'transport': 'error.transport',
    }

    /** Failures the connection dialog can fix; their notices link straight to it. */
    const CONNECTION_CODES = new Set(['qb/unreachable', 'qb/timeout', 'qb/unauthorized', 'qb/invalid-base-url'])

    /** qBittorrent torrent state to label key; 4.x `paused*` and 5.x `stopped*` both occur. */
    const TORRENT_STATE_KEYS = {
      error: 'torrent.error',
      missingFiles: 'torrent.missingFiles',
      uploading: 'torrent.seeding',
      stalledUP: 'torrent.seeding',
      forcedUP: 'torrent.seeding',
      stoppedUP: 'torrent.completed',
      pausedUP: 'torrent.completed',
      queuedUP: 'torrent.queued',
      queuedDL: 'torrent.queued',
      checkingUP: 'torrent.checking',
      checkingDL: 'torrent.checking',
      checkingResumeData: 'torrent.checking',
      allocating: 'torrent.allocating',
      downloading: 'torrent.downloading',
      forcedDL: 'torrent.downloading',
      stalledDL: 'torrent.stalledDownload',
      metaDL: 'torrent.metadata',
      forcedMetaDL: 'torrent.metadata',
      stoppedDL: 'torrent.stopped',
      pausedDL: 'torrent.stopped',
      moving: 'torrent.moving',
      added: 'torrent.added',
    }

    /** The page's own stylesheet; rendered as an element so unmounting removes it. */
    const STYLES = `
.qb-page{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}
.qb-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.qb-content{max-width:960px;margin:0 auto;padding:0 clamp(16px,4vw,48px) 72px;container-type:inline-size}
.qb-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;padding-top:28px;margin-bottom:16px}
[data-platform='darwin'] .qb-head{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.qb-head h1{margin:0;font-size:20px;line-height:28px;font-weight:500}
.qb-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;white-space:nowrap}
.qb-chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:14px;font-size:12px;line-height:1;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l1)}
.qb-chip[data-tone='ok']{color:var(--dsw-alias-state-success-primary)}
.qb-chip[data-tone='error']{color:var(--dsw-alias-state-error-primary)}
.qb-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.qb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:16px;border:0.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:20px;white-space:nowrap;cursor:pointer}
.qb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.qb-btn[data-variant='primary']{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base))}
.qb-btn[data-variant='primary']:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.qb-btn[data-variant='ghost']{border-color:transparent;color:var(--dsw-alias-label-secondary);padding:0 8px;height:28px;border-radius:14px}
.qb-btn[data-variant='ghost']:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.qb-btn[data-variant='danger']{border-color:transparent;color:var(--dsw-alias-state-error-primary)}
.qb-btn[data-variant='danger']:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}
.qb-btn[data-variant='danger-solid']{background:var(--dsw-alias-state-error-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base))}
.qb-btn[data-variant='danger-solid']:hover:not(:disabled){background:var(--dsw-alias-state-error-primary);filter:brightness(1.06)}
.qb-btn:disabled{opacity:.45;cursor:default}
.qb-btn:focus-visible,.qb-chip:focus-visible,.qb-tab:focus-visible,.qb-switch:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}
.qb-tabs{display:flex;gap:4px;margin-bottom:16px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}
.qb-tab{position:relative;min-height:34px;padding:0 12px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font-family:inherit;font-size:14px;cursor:pointer}
.qb-tab:hover{color:var(--dsw-alias-label-primary)}
.qb-tab[aria-selected='true']{color:var(--dsw-alias-label-primary)}
.qb-tab[aria-selected='true']::after{content:'';position:absolute;left:8px;right:8px;bottom:-0.5px;height:2px;border-radius:1px;background:var(--dsw-alias-brand-primary)}
.qb-count{margin-left:6px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.qb-toolbar{display:flex;align-items:center;gap:8px;margin-bottom:12px}
.qb-filter{display:inline-flex;flex:none;align-items:center;gap:6px;height:36px;padding:0 12px;border-radius:12px;border:0.5px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;white-space:nowrap;cursor:pointer;transition:border-color .15s,color .15s}
.qb-filter:hover{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.qb-filter[aria-pressed='true']{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.qb-filter:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}
.qb-search{display:flex;align-items:center;gap:8px;flex:1;min-width:0;height:36px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:12px;color:var(--dsw-alias-label-tertiary);transition:border-color .15s}
.qb-search:hover{border-color:var(--dsw-alias-border-l2)}
.qb-search:focus-within{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.qb-search input{flex:1;min-width:0;height:100%;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px}
.qb-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
.qb-list{display:flex;flex-direction:column;border:0.5px solid var(--dsw-alias-border-l1);border-radius:14px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}
.qb-row{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border-top:0.5px solid var(--dsw-alias-border-l1)}
.qb-row:first-child{border-top:0}
.qb-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.qb-row[data-pending='true']{opacity:.6}
.qb-row-main{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px}
.qb-row-title{display:flex;align-items:center;gap:8px;min-width:0;font-weight:500}
.qb-row-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qb-row-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.qb-row-actions{display:flex;flex:none;align-items:center;gap:4px}
.qb-row-actions .qb-btn[data-variant='danger']:not(:hover){color:var(--dsw-alias-label-secondary)}
.qb-badge{flex:none;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px;font-weight:400}
.qb-empty{padding:44px 0;text-align:center;color:var(--dsw-alias-label-tertiary)}
.qb-notice{display:flex;align-items:center;gap:10px;padding:10px 12px;margin-bottom:12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l1);font-size:13px;color:var(--dsw-alias-label-secondary)}
.qb-notice[data-tone='error']{color:var(--dsw-alias-label-primary);box-shadow:inset 3px 0 0 var(--dsw-alias-state-error-primary)}
.qb-notice[data-tone='warn']{color:var(--dsw-alias-label-primary);box-shadow:inset 3px 0 0 var(--dsw-alias-state-warn-primary)}
.qb-notice[data-tone='success']{color:var(--dsw-alias-label-primary);box-shadow:inset 3px 0 0 var(--dsw-alias-state-success-primary)}
.qb-notice-text{flex:1;min-width:0}
.qb-backdrop{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.32))}
.qb-modal{display:flex;flex-direction:column;gap:16px;width:min(520px,100%);max-height:calc(100vh - 96px);overflow:auto;padding:20px;border-radius:18px;border:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-shadow-lv2,0 12px 32px rgba(0,0,0,.24));color:var(--dsw-alias-label-primary)}
.qb-modal-head{display:flex;align-items:flex-start;gap:12px}
.qb-modal-head h2{flex:1;min-width:0;margin:0;font-size:16px;line-height:24px;font-weight:500}
.qb-field{display:flex;flex-direction:column;gap:6px;font-size:13px;min-width:0}
.qb-field-label{color:var(--dsw-alias-label-secondary)}
.qb-query-row{display:flex;align-items:center;gap:8px}
.qb-query-row input{flex:1;min-width:0}
.qb-field input{height:36px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none;transition:border-color .15s}
.qb-field input:hover{border-color:var(--dsw-alias-border-l2)}
.qb-field input:focus{border-color:var(--dsw-alias-brand-primary)}
.qb-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.qb-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.qb-feedpick{display:flex;flex-direction:column;max-height:168px;overflow:auto;padding:4px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:10px}
.qb-check{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;font-size:13px;cursor:pointer}
.qb-check:hover{background:var(--dsw-alias-interactive-bg-hover)}
.qb-check input{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-brand-primary)}
.qb-check span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qb-warn{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-state-warn-primary);font-size:13px}
.qb-warn strong{font-weight:500}
.qb-episodes{max-height:260px}
.qb-ep-label{flex:none;min-width:46px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.qb-ep-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.qb-select{height:36px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;outline:none}
.qb-select:focus{border-color:var(--dsw-alias-brand-primary)}
.qb-anime-list{display:flex;flex-direction:column;border:0.5px solid var(--dsw-alias-border-l1);border-radius:14px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}
.qb-anime-row{display:flex;align-items:flex-start;gap:14px;padding:12px 14px;border-top:0.5px solid var(--dsw-alias-border-l1)}
.qb-anime-row:first-child{border-top:0}
.qb-anime-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.qb-anime-poster{flex:none;width:64px;height:90px;border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary)}
.qb-anime-poster img{display:block;width:100%;height:100%;object-fit:cover}
.qb-anime-noimg{font-size:20px}
.qb-anime-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.qb-anime-title{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;font-weight:500}
.qb-anime-open{min-width:0;max-width:100%;padding:0;border:0;border-radius:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.qb-anime-open:hover{text-decoration:underline}
.qb-anime-site{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;color:var(--dsw-alias-label-tertiary)}
.qb-anime-site:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.qb-anime-open:focus-visible,.qb-anime-site:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}
.qb-anime-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.qb-anime-meta{display:flex;flex-wrap:wrap;gap:2px 12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.qb-anime-genres{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}
.qb-tag{display:inline-block;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px}
.qb-anime-action{flex:none;display:flex;align-items:center;padding-top:2px}
.qb-badge[data-tone='ok']{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}
.qb-badge[data-tone='error']{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary);font-weight:500}
.qb-badge[data-tone='warn']{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary);font-weight:500}
.qb-badge[data-tone='info']{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}
.qb-badge-ok{color:var(--dsw-alias-state-success-primary)}
.qb-anime-row{cursor:default}
.qb-anime-action{gap:6px}
.qb-anime-toolbar{flex-wrap:wrap}
.qb-anime-search{flex:1 1 180px;min-width:160px;max-width:340px}
.qb-filterbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:12px}
.qb-filterbar .qb-filter{height:30px;padding:0 10px;border-radius:10px;font-size:12px}
.qb-filterbar .qb-hint{margin-left:auto}
.qb-anime-detail{display:flex;flex-direction:column;gap:14px}
.qb-anime-detail-head{display:flex;align-items:flex-start;gap:14px}
.qb-anime-detail-poster{width:92px;height:130px}
.qb-anime-detail-head .qb-anime-main{gap:5px}
.qb-anime-detail-title h2{margin:0;font:inherit}
.qb-anime-detail-title{font-size:16px;font-weight:600;line-height:22px}
.qb-section{border:0.5px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px}
.qb-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}
.qb-section-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.qb-section-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.qb-episode-list{display:flex;flex-direction:column;margin-top:6px}
.qb-episode-row{display:flex;align-items:center;gap:10px;padding:6px 0;border-top:0.5px solid var(--dsw-alias-border-l1);min-width:0}
.qb-episode-row:first-child{border-top:0}
.qb-episode-row[data-tone='error']{padding-left:8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,transparent);box-shadow:inset 2px 0 0 var(--dsw-alias-state-error-primary)}
.qb-episode-row[data-tone='warn']{padding-left:8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 6%,transparent);box-shadow:inset 2px 0 0 var(--dsw-alias-state-warn-primary)}
.qb-episode-label{flex:none;min-width:56px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.qb-episode-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-primary)}
.qb-episode-inline{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.qb-download-list{display:flex;flex-direction:column;margin-top:4px}
.qb-download-row{display:flex;flex-direction:column;gap:2px;padding:8px 0;border-top:0.5px solid var(--dsw-alias-border-l1);min-width:0}
.qb-download-row:first-child{border-top:0}
.qb-download-head{display:flex;align-items:center;gap:8px;min-width:0}
.qb-download-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-primary)}
.qb-progress{height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin-top:2px}
.qb-progress > span{display:block;height:100%;background:var(--dsw-alias-brand-primary)}
.qb-kv{font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);word-break:break-word}
.qb-anime-detail-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.qb-manual-magnet{display:flex;flex-direction:column;gap:6px;margin-top:10px;padding-top:10px;border-top:0.5px solid var(--dsw-alias-border-l1)}
.qb-manual-magnet-row{display:flex;gap:8px;align-items:center}
.qb-manual-magnet-row input{flex:1;min-width:0;height:34px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}
.qb-manual-magnet-row input:focus{border-color:var(--dsw-alias-brand-primary)}
.qb-switch{position:relative;flex:none;width:34px;height:20px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer;transition:background .15s}
.qb-switch::after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-switch-thumb,#fff);transition:transform .15s}
.qb-switch[aria-checked='true']{background:var(--dsw-alias-brand-primary)}
.qb-switch[aria-checked='true']::after{background:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base));transform:translateX(14px)}
.qb-switch:disabled{opacity:.45;cursor:default}
.qb-empty .qb-btn{margin-top:12px}
.qb-toasts{position:absolute;left:16px;right:16px;bottom:16px;z-index:50;display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none}
.qb-toasts .qb-notice[data-tone]{max-width:min(640px,100%);margin:0;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-shadow-lv2,0 12px 32px rgba(0,0,0,.24));pointer-events:auto;animation:qb-toast-in .18s ease-out}
.qb-toasts .qb-notice[data-tone='error']{border-left:3px solid var(--dsw-alias-state-error-primary)}
.qb-toasts .qb-notice[data-tone='warn']{border-left:3px solid var(--dsw-alias-state-warn-primary)}
.qb-toasts .qb-notice[data-tone='success']{border-left:3px solid var(--dsw-alias-state-success-primary)}
@keyframes qb-toast-in{from{opacity:0;transform:translateY(8px)}}
.qb-discard{position:sticky;bottom:-20px;z-index:1;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 -20px -20px;padding:12px 20px;border-top:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:13px}
.qb-discard span{flex:1;min-width:160px;color:var(--dsw-alias-label-primary)}
.qb-field input:focus-visible,.qb-manual-magnet-row input:focus-visible,.qb-select:focus-visible,.qb-search:focus-within{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}
@container (max-width:640px){
.qb-row,.qb-anime-row,.qb-toolbar,.qb-section-head{flex-wrap:wrap}
.qb-row-actions,.qb-anime-action{width:100%;justify-content:flex-end}
.qb-anime-search{max-width:none}
.qb-download-head{flex-wrap:wrap}
.qb-download-name{flex:1 0 100%}
.qb-manual-magnet-row{flex-wrap:wrap}
.qb-manual-magnet-row input{flex-basis:100%}
}
@media (pointer:coarse){
.qb-btn,.qb-tab,.qb-filterbar .qb-filter,.qb-filter,.qb-select,.qb-search,.qb-check{min-height:44px}
.qb-anime-site{width:44px;height:44px}
.qb-anime-open{min-height:44px}
.qb-switch::before{content:'';position:absolute;inset:-12px -5px}
}
@media (prefers-reduced-motion:reduce){
.qb-page *,.qb-page *::before,.qb-page *::after{animation:none!important;transition:none!important}
}
`

    /** One stroke glyph from a small local set. */
    function Glyph(props) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: props.size ?? 14,
        height: props.size ?? 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      }, props.children)
    }

    const RefreshGlyph = () => h(Glyph, null,
      h('path', { d: 'M13.2 7.2a5.2 5.2 0 1 0-.35 3.2' }),
      h('path', { d: 'M13.6 3.2v4h-4' }))
    const PlusGlyph = () => h(Glyph, null, h('path', { d: 'M8 3.4v9.2M3.4 8h9.2' }))
    const TrashGlyph = () => h(Glyph, null,
      h('path', { d: 'M2.9 4.5h10.2M6.4 4.5V3.2h3.2v1.3M4.2 4.5l.6 8.1h6.4l.6-8.1' }))
    const DownloadGlyph = () => h(Glyph, null,
      h('path', { d: 'M8 2.6v7.4M4.9 7.2L8 10.3l3.1-3.1' }),
      h('path', { d: 'M2.9 12.1v1.3h10.2v-1.3' }))
    const PencilGlyph = () => h(Glyph, null,
      h('path', { d: 'M11.1 2.7l2.2 2.2-7.4 7.4-2.9.7.7-2.9z' }))
    const CheckGlyph = () => h(Glyph, null, h('path', { d: 'M3.2 8.4l3 3 6.6-6.8' }))
    const SearchGlyph = () => h(Glyph, null,
      h('circle', { cx: 7.1, cy: 7.1, r: 4.2 }),
      h('path', { d: 'M10.3 10.3l3 3' }))
    const ExternalGlyph = () => h(Glyph, null,
      h('path', { d: 'M9.2 3h3.8v3.8M13 3L7.6 8.4M11.4 9.4v3.4H3.2V4.6h3.4' }))
    const KeyGlyph = () => h(Glyph, null,
      h('circle', { cx: 5.6, cy: 10.2, r: 2.6 }),
      h('path', { d: 'M7.5 8.4l5.4-5.4M11 3.9l1.6 1.6M9.6 5.3l1.4 1.4' }))

    /**
     * The state read and every mutation. Connection failures (the whole list is
     * unreadable) stay separate from action failures (one operation was refused),
     * so a refused write never makes the page claim the server is unreachable.
     */
    function useFeeds() {
      const [state, setState] = useState(null)
      const [connectionError, setConnectionError] = useState(null)
      const [actionError, setActionError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [pending, setPending] = useState(null)
      /** Latest request wins: an older response never overwrites newer state. */
      const sequence = useRef(0)
      /** The mutation that currently owns the busy flag, cleared by its own run. */
      const pendingId = useRef(0)

      const readState = useCallback(async () => {
        const seq = ++sequence.current
        setLoading(true)
        try {
          const response = await fetch(`${API}/state`, { headers: { accept: 'application/json' } })
          const payload = await response.json().catch(() => null)
          if (seq !== sequence.current) return
          if (!response.ok || payload === null) {
            setConnectionError({ code: 'transport', message: `HTTP ${response.status}` })
            return
          }
          if (payload.ok !== true) {
            setConnectionError({ code: payload.code, message: payload.message })
            setState(null)
            return
          }
          setConnectionError(null)
          setActionError(null)
          setState(payload.state)
        } catch (cause) {
          if (seq === sequence.current) setConnectionError({ code: 'transport', message: String(cause) })
        } finally {
          if (seq === sequence.current) setLoading(false)
        }
      }, [])

      useEffect(() => { void readState() }, [readState])

      /**
       * Run one mutation. `pendingKey` names the row or dialog that owns it, so
       * only that surface looks busy.
       * @param action - action name understood by the host half.
       * @param arguments_ - the action's own fields.
       * @param pendingKey - stable key of the acting row.
       * @returns the outcome; `warning` is set when only the follow-up read failed.
       */
      const run = useCallback(async (action, arguments_, pendingKey) => {
        const seq = ++sequence.current
        const id = ++pendingId.current
        setPending({ key: pendingKey ?? action, kind: action })
        setActionError(null)
        try {
          const response = await fetch(`${API}/action`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action, ...arguments_ }),
          })
          const payload = await response.json().catch(() => null)
          const current = seq === sequence.current
          if (!response.ok || payload === null) {
            const failure = { code: 'transport', message: `HTTP ${response.status}` }
            if (current) setActionError(failure)
            return { ok: false, ...failure }
          }
          if (payload.ok !== true) {
            // Keep extra fields such as {query}; error localization interpolates them.
            const failure = { ...payload, ok: false }
            if (current) setActionError(failure)
            return failure
          }
          if (current) {
            // The Host answered, so a transient read failure is over.
            setConnectionError(null)
            if (payload.state !== null && payload.state !== undefined) setState(payload.state)
            if (payload.stateError !== null && payload.stateError !== undefined) {
              setActionError({ code: 'error.partial', message: payload.stateError.message })
            }
          }
          return payload.stateError === null || payload.stateError === undefined
            ? { ok: true, result: payload.result ?? null }
            : { ok: true, warning: payload.stateError, result: payload.result ?? null }
        } catch (cause) {
          const failure = { code: 'transport', message: String(cause) }
          if (seq === sequence.current) setActionError(failure)
          return { ok: false, ...failure }
        } finally {
          if (pendingId.current === id) setPending(null)
        }
      }, [])

      /**
       * Ask the host which feed carries a show and how it would compose the rule.
       * @param query - the show name the user typed.
       * @returns the suggestion, or a failure the dialog renders inline.
       */
      const lookup = async (query) => {
        try {
          const response = await fetch(`${API}/action`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action: 'previewRule', query }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || payload === null) {
            return { ok: false, code: 'transport', message: `HTTP ${response.status}` }
          }
          if (payload.ok !== true) return { ...payload, ok: false }
          return { ok: true, suggestion: payload.suggestion }
        } catch (cause) {
          return { ok: false, code: 'transport', message: String(cause) }
        }
      }

      /**
       * Read one rule's downloadable episodes and what qBittorrent already holds.
       * @param name - the rule name.
       * @returns the inventory, or a failure the dialog renders inline.
       */
      const lookupEpisodes = async (name) => {
        try {
          const response = await fetch(`${API}/action`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action: 'ruleEpisodes', name }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || payload === null) {
            return { ok: false, code: 'transport', message: `HTTP ${response.status}` }
          }
          if (payload.ok !== true) return { ...payload, ok: false }
          return { ok: true, inventory: payload.inventory }
        } catch (cause) {
          return { ok: false, code: 'transport', message: String(cause) }
        }
      }

      const dismissActionError = useCallback(() => { setActionError(null) }, [])

      return {
        state, connectionError, actionError, loading, pending, readState, run, lookup, lookupEpisodes,
        dismissActionError,
      }
    }

    /** Read the remembered rules filter; a missing or blocked store reads as off. */
    function readHideDisabled() {
      try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(HIDE_DISABLED_KEY) === '1'
      } catch {
        return false
      }
    }

    /** Remember the rules filter; a blocked store only loses the preference. */
    function writeHideDisabled(value) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(HIDE_DISABLED_KEY, value ? '1' : '0')
      } catch {
        // The preference is cosmetic; a blocked store changes nothing else.
      }
    }

    /** POST one page-API action and return its JSON payload or a transport failure. */
    async function postAction(payload) {
      try {
        const response = await fetch(`${API}/action`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(payload),
        })
        const body = await response.json().catch(() => null)
        if (!response.ok || body === null) return { ok: false, code: 'transport', message: `HTTP ${response.status}` }
        return body
      } catch (cause) {
        return { ok: false, code: 'transport', message: String(cause) }
      }
    }

    /** A short-lived confirmation line, floating so it shows at any scroll position. */
    function useToast() {
      const [toast, setToast] = useState(null)
      useEffect(() => {
        if (toast === null) return undefined
        const timer = setTimeout(() => { setToast(null) }, 4000)
        return () => { clearTimeout(timer) }
      }, [toast])
      return [toast, (key, params) => { setToast({ key, params, at: Date.now() }) }]
    }

    /** One labelled text field; `type` lets the password field mask its value. */
    function Field(props) {
      return h('div', { className: 'qb-field' },
        h('label', { className: 'qb-field-label', htmlFor: props.id }, props.label),
        h('input', {
          id: props.id,
          type: props.type ?? 'text',
          value: props.value,
          placeholder: props.placeholder,
          autoComplete: props.autoComplete ?? 'off',
          spellCheck: false,
          list: props.list,
          disabled: props.disabled === true,
          onChange: event => { props.onChange(event.target.value) },
          onKeyDown: event => { if (event.key === 'Enter') props.onSubmit?.() },
        }),
        props.hint === undefined ? null : h('span', { className: 'qb-hint' }, props.hint))
    }

    /**
     * One modal: Escape closes it, a backdrop click closes it, Tab cycles inside
     * it, and focus returns to whatever opened it. While `dirty` is set, those two
     * easily accidental ways out ask first; the explicit buttons still close it.
     */
    function Modal(props) {
      const panel = useRef(null)
      const opener = useRef(null)
      const [confirming, setConfirming] = useState(false)
      const editedControl = useRef(null)
      const keepEditing = () => {
        setConfirming(false)
        editedControl.current?.focus?.()
      }
      const requestClose = () => {
        if (confirming) {
          keepEditing()
        } else if (props.dirty === true) {
          editedControl.current = document.activeElement
          setConfirming(true)
        } else {
          props.onClose()
        }
      }
      // The key listener lives as long as the modal, so it reads the latest closure.
      const latestRequestClose = useRef(requestClose)
      latestRequestClose.current = requestClose
      useEffect(() => {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        const node = panel.current
        const target = node?.querySelector('[data-autofocus]')
          ?? node?.querySelector('input:not([disabled])')
          ?? node?.querySelector('[data-variant="primary"]')
          ?? node?.querySelector('button')
        if (target instanceof HTMLElement) target.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            event.preventDefault()
            latestRequestClose.current()
            return
          }
          if (event.key !== 'Tab' || node === null) return
          const focusable = [...node.querySelectorAll('input, button, select, textarea, [href]')]
            .filter(element => element instanceof HTMLElement && !element.disabled)
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          opener.current?.focus?.()
        }
      }, [])
      return h('div', {
        className: 'qb-backdrop',
        onMouseDown: (event) => {
          if (event.target !== event.currentTarget) return
          // Keep focus inside the dialog instead of letting the backdrop take it.
          event.preventDefault()
          requestClose()
        },
      }, h('div', {
        ref: panel,
        className: 'qb-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'qb-modal-title',
      },
      h('div', { className: 'qb-modal-head' },
        h('h2', { id: 'qb-modal-title' }, props.title),
        h('button', {
          type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
          'aria-label': props.closeLabel,
          onClick: props.onClose,
        }, '✕')),
      props.children,
      confirming
        ? h('div', { className: 'qb-discard', role: 'alertdialog', 'aria-label': props.discard.body },
          h('span', null, props.discard.body),
          h('button', {
            type: 'button', className: 'qb-btn', autoFocus: true,
            onClick: keepEditing,
          }, props.discard.keep),
          h('button', {
            type: 'button', className: 'qb-btn', 'data-variant': 'danger',
            onClick: props.onClose,
          }, props.discard.confirm))
        : null))
    }

    /** The sidebar glyph: three RSS arcs, inheriting the row's color. */
    function SidebarIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size,
        fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round',
        'aria-hidden': true, focusable: 'false', style: { display: 'block' },
      },
      h('circle', { cx: 6.6, cy: 17.4, r: 1.9, fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M6.6 10.6a6.8 6.8 0 0 1 6.8 6.8' }),
      h('path', { d: 'M6.6 4.4a13 13 0 0 1 13 13' }))
    }

    /**
     * Register the sidebar entry and the page it opens.
     * @param ctx - browser services this bundle declared in `inject`.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'qbittorrent-rss: dictionaries')
      const t = ctx.locale.bind(NS)

      /** Localized line for one failure; an unmapped code keeps its own detail. */
      const describeError = (error) => {
        if (error === null || error === undefined) return ''
        const key = ERROR_KEYS[error.code]
        if (key === undefined) {
          return `${t('error.generic')} ${t('error.detail', { message: error.message })}`.trim()
        }
        // The failure object itself supplies placeholders such as `{rule}`.
        return t(key, error)
      }

      /** Simplified/traditional genre aliases used by the seasonal search box. */
      const ANIME_SEARCH_ALIASES = {
        '机甲': ['機甲', 'mecha'],
        '機甲': ['机甲', 'mecha'],
        '恋爱': ['戀愛', 'romance'],
        '戀愛': ['恋爱', 'romance'],
        '冒险': ['冒險', 'adventure'],
        '冒險': ['冒险', 'adventure'],
        '校园': ['校園', 'school'],
        '校園': ['校园', 'school'],
        '奇幻': ['fantasy'],
        '战斗': ['戰鬥', 'action'],
        '戰鬥': ['战斗', 'action'],
        '日常': ['slice of life'],
        '搞笑': ['comedy'],
        '悬疑': ['懸疑', 'mystery'],
        '懸疑': ['悬疑', 'mystery'],
        '热血': ['熱血', 'action'],
        '熱血': ['热血', 'action'],
        '异世界': ['異世界', 'isekai'],
        '異世界': ['异世界', 'isekai'],
        '音乐': ['音樂', 'music'],
        '音樂': ['音乐', 'music'],
        '运动': ['運動', 'sports'],
        '運動': ['运动', 'sports'],
        '后宫': ['後宮', 'harem'],
        '後宮': ['后宫', 'harem'],
      }

      /** Search titles, aliases and genre names (with simplified/traditional aliases). */
      const matchesAnimeQuery = (item, rawQuery) => {
        const query = String(rawQuery ?? '').trim().normalize('NFKC').toLowerCase()
        if (query === '') return true
        const text = [
          item.titleZh, item.titleOriginal,
          ...(Array.isArray(item.alternateNames) ? item.alternateNames : []),
          ...(Array.isArray(item.genres) ? item.genres : []),
          ...(Array.isArray(item.genreKeys) ? item.genreKeys : []),
        ].filter(value => typeof value === 'string' && value !== '').join(' ').normalize('NFKC').toLowerCase()
        return query.split(/\s+/).filter(Boolean).every((token) => {
          const alternatives = [token, ...(ANIME_SEARCH_ALIASES[token] ?? [])]
          return alternatives.some(alternative => text.includes(alternative))
        })
      }

      /** The seasonal-list filter choices. */
      const matchesAnimeFilter = (item, key) => {
        const stats = item.sonarrStatistics
        const aired = Number(stats?.episodeCount ?? 0)
        const files = Number(stats?.episodeFileCount ?? 0)
        const missing = item.sonarrTitle !== '' && stats !== null && stats !== undefined && files < aired
        if (key === 'subscribed') return item.ruleName !== ''
        if (key === 'unsubscribed') return item.ruleName === ''
        if (key === 'missing') return missing
        if (key === 'notInSonarr') return item.sonarrTitle === ''
        if (key === 'complete') return item.sonarrTitle !== '' && stats !== null && stats !== undefined && aired > 0 && files >= aired
        return true
      }

      /** Display text for an anime's broadcast slot. */
      const formatAnimeAir = (item) => {
        const parts = []
        if (typeof item.airDateText === 'string' && item.airDateText !== '') parts.push(item.airDateText)
        if (typeof item.airTime === 'string' && /^\d{1,2}:\d{2}$/.test(item.airTime)) {
          parts.push(`${item.airDay ?? ''} ${item.airTime}`.trim())
        } else if ((item.airDay ?? '') !== '' || (item.airTime ?? '') !== '') {
          parts.push(`${item.airDay ?? ''} ${item.airTime ?? ''}`.trim())
        }
        if (parts.length === 0 && typeof item.startDate === 'string' && item.startDate !== '') {
          parts.push(item.startDate.slice(0, 10))
        }
        return parts.join(' · ')
      }

      /** Absolute time for a rule's last match. */
      const formatTime = (text) => {
        if (typeof text !== 'string' || text === '') return ''
        const parsed = Date.parse(text)
        if (Number.isNaN(parsed)) return text
        const date = new Date(parsed)
        const pad = (value) => String(value).padStart(2, '0')
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
      }

      /** Most frequent non-empty value, or undefined when every value is empty. */
      const mostCommon = (values) => {
        const counts = new Map()
        for (const value of values) {
          if (typeof value !== 'string' || value === '') continue
          counts.set(value, (counts.get(value) ?? 0) + 1)
        }
        let winner
        let best = 0
        for (const [value, count] of counts) {
          if (count > best) { winner = value; best = count }
        }
        return winner
      }

      /** Sorted unique non-empty values, for the rule form's suggestions. */
      const distinct = (values) => [...new Set(values.filter(value => typeof value === 'string' && value !== ''))].sort()

      /** Localized text for the modal's unsaved-changes prompt. */
      const discardText = (translate) => ({
        body: translate('discard.body'),
        keep: translate('discard.keep'),
        confirm: translate('discard.confirm'),
      })

      /** Readable torrent state; an unknown one stays as qBittorrent reports it. */
      const describeTorrentState = (translate, value) => {
        const key = Object.hasOwn(TORRENT_STATE_KEYS, value) ? TORRENT_STATE_KEYS[value] : undefined
        return key === undefined ? value : translate(key)
      }

      /** An empty list: what is going on, plus the one action that moves on from it. */
      function EmptyState(props) {
        return h('div', { className: 'qb-empty' },
          h('div', null, props.text),
          props.action === undefined
            ? null
            : h('button', {
              type: 'button', className: 'qb-btn',
              disabled: props.disabled === true, onClick: props.onAction,
            }, props.action))
      }

      /** Inline failure line shared by every dialog, so a refusal stays visible. */
      function FormFailure(props) {
        if (props.failure === null) return null
        return h('div', { className: 'qb-notice', 'data-tone': 'error', role: 'alert' }, describeError(props.failure))
      }

      /** One feed or folder. */
      function FeedRow(props) {
        const { row, t: translate, pending } = props
        const busy = pending !== null && pending.key === row.path
        return h('div', { className: 'qb-row', role: 'listitem', 'data-pending': busy ? 'true' : undefined },
          h('div', { className: 'qb-row-main' },
            h('div', { className: 'qb-row-title' },
              h('span', { className: 'qb-row-name', title: row.path }, row.name),
              row.kind === 'folder' ? h('span', { className: 'qb-badge' }, translate('feeds.folder')) : null,
              row.folder !== '' ? h('span', { className: 'qb-badge', title: row.folder }, row.folder) : null),
            h('div', { className: 'qb-row-sub', title: row.kind === 'folder' ? row.path : (row.url ?? '') },
              row.kind === 'folder' ? row.path : (row.url ?? ''))),
          h('div', { className: 'qb-row-actions' },
            row.kind === 'feed'
              ? h('button', {
                type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
                disabled: busy, title: translate('action.refresh'),
                onClick: props.onRefresh,
              }, h(RefreshGlyph), translate('action.refresh'))
              : null,
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
              disabled: busy, title: translate('action.rename'),
              onClick: props.onRename,
            }, h(PencilGlyph), translate('action.rename')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'danger',
              disabled: busy, title: translate('action.delete'),
              onClick: props.onDelete,
            }, h(TrashGlyph), translate('action.delete'))))
      }

      /** One auto-download rule. */
      function RuleRow(props) {
        const { rule, t: translate, pending } = props
        const busy = pending !== null && pending.key === rule.name
        const enabled = rule.enabled === true
        const matchAll = rule.mustContain === '' && rule.mustNotContain === ''
        const duplicates = Array.isArray(rule.duplicateNames) ? rule.duplicateNames : []
        const feedNames = Array.isArray(rule.feedNames) ? rule.feedNames : []
        const rawFeeds = Array.isArray(rule.affectedFeeds) ? rule.affectedFeeds : []
        const parts = []
        if (rule.mustContain !== '') parts.push(`${translate('field.mustContain')}: ${rule.mustContain}`)
        if (rule.mustNotContain !== '') parts.push(`${translate('field.mustNotContain')}: ${rule.mustNotContain}`)
        if (rule.savePath !== '') parts.push(`${translate('field.savePath')}: ${rule.savePath}`)
        if (rule.assignedCategory !== '') parts.push(`${translate('field.category')}: ${rule.assignedCategory}`)
        const lastMatch = formatTime(rule.lastMatch)
        const episodes = Array.isArray(rule.episodes) ? rule.episodes : []
        const feedText = feedNames.length === 0
          ? (rawFeeds.length === 0 ? translate('rules.noFeeds') : translate('rules.unresolvedFeeds', { count: rawFeeds.length }))
          : feedNames.length <= 2
            ? feedNames.join('、')
            : `${feedNames.slice(0, 2).join('、')} ${translate('rules.moreFeeds', { count: feedNames.length - 2 })}`
        return h('div', { className: 'qb-row', role: 'listitem', 'data-pending': busy ? 'true' : undefined },
          h('div', { style: { display: 'flex', alignItems: 'center', paddingTop: '2px' } },
            h('button', {
              type: 'button', className: 'qb-switch', role: 'switch',
              'aria-checked': enabled,
              'aria-label': `${rule.name} — ${enabled ? translate('rules.enabled') : translate('rules.disabled')}`,
              disabled: busy,
              onClick: props.onToggle,
            })),
          h('div', { className: 'qb-row-main' },
            h('div', { className: 'qb-row-title' },
              h('span', { className: 'qb-row-name', title: rule.name }, rule.name),
              enabled ? null : h('span', { className: 'qb-badge' }, translate('rules.disabled')),
              matchAll ? h('span', { className: 'qb-badge' }, translate('rules.matchAll')) : null,
              duplicates.length === 0
                ? null
                : h('span', {
                  className: 'qb-badge',
                  title: translate('rules.duplicateWith', { names: duplicates.join('、') }),
                }, translate('rules.duplicate'))),
            parts.length === 0 ? null : h('div', { className: 'qb-row-sub', title: parts.join(' · ') }, parts.join(' · ')),
            h('div', { className: 'qb-row-sub', title: translate('rule.episodesTitle') },
              episodes.length === 0
                ? translate('rule.noEpisodes')
                : translate('rule.episodes', { episodes: rule.episodeText ?? '' })),
            h('div', { className: 'qb-row-sub' },
              lastMatch === '' ? translate('rules.neverMatched') : translate('rules.lastMatch', { time: lastMatch }),
              ' · ',
              feedText)),
          h('div', { className: 'qb-row-actions' },
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
              disabled: busy, title: translate('action.redownload'),
              onClick: props.onRedownload,
            }, h(DownloadGlyph), translate('action.redownload')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
              disabled: busy, title: translate('action.edit'),
              onClick: props.onEdit,
            }, h(PencilGlyph), translate('action.edit')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'danger',
              disabled: busy, title: translate('action.delete'),
              onClick: props.onDelete,
            }, h(TrashGlyph), translate('action.delete'))))
      }

      /** Subscribe one URL at an optional display path. */
      function AddFeedModal(props) {
        const { t: translate } = props
        const [url, setUrl] = useState('')
        const [path, setPath] = useState('')
        const [pending, setPending] = useState(false)
        const [failure, setFailure] = useState(null)
        const submit = async () => {
          if (url.trim() === '' || pending || props.busy) return
          setPending(true)
          const outcome = await props.onSubmit(url.trim(), path.trim())
          setFailure(outcome.ok === true ? null : outcome)
          setPending(false)
        }
        return h(Modal, {
          title: translate('addFeed.title'), closeLabel: translate('action.close'),
          dirty: url !== '' || path !== '', discard: discardText(translate),
          onClose: props.onClose,
        },
          h(Field, {
            id: 'qb-add-url', label: translate('field.url'), value: url,
            placeholder: translate('placeholder.url'), hint: translate('field.urlHint'),
            onChange: setUrl, onSubmit: () => { void submit() },
          }),
          h(Field, {
            id: 'qb-add-path', label: translate('field.path'), value: path,
            placeholder: translate('placeholder.path'), hint: translate('field.pathHint'),
            onChange: setPath, onSubmit: () => { void submit() },
          }),
          h(FormFailure, { failure }),
          h('div', { className: 'qb-modal-actions' },
            h('button', { type: 'button', className: 'qb-btn', onClick: props.onClose }, translate('action.cancel')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: url.trim() === '' || pending || props.busy,
              onClick: () => { void submit() },
            }, translate('action.save'))))
      }

      /** Rename or move one feed or folder. */
      function RenameModal(props) {
        const { t: translate, row } = props
        const [destPath, setDestPath] = useState(row.path)
        const [pending, setPending] = useState(false)
        const [failure, setFailure] = useState(null)
        const submit = async () => {
          const next = destPath.trim()
          if (next === '' || next === row.path || pending || props.busy) return
          setPending(true)
          const outcome = await props.onSubmit(next)
          setFailure(outcome.ok === true ? null : outcome)
          setPending(false)
        }
        return h(Modal, {
          title: translate('rename.title'), closeLabel: translate('action.close'),
          dirty: destPath !== row.path, discard: discardText(translate),
          onClose: props.onClose,
        },
          h(Field, {
            id: 'qb-rename', label: translate('field.path'), value: destPath,
            placeholder: translate('placeholder.path'), hint: translate('field.pathHint'),
            onChange: setDestPath, onSubmit: () => { void submit() },
          }),
          h(FormFailure, { failure }),
          h('div', { className: 'qb-modal-actions' },
            h('button', { type: 'button', className: 'qb-btn', onClick: props.onClose }, translate('action.cancel')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: destPath.trim() === '' || destPath.trim() === row.path || pending || props.busy,
              onClick: () => { void submit() },
            }, translate('action.save'))))
      }

      /** Confirm one destructive action; `detail` names what else depends on it. */
      function ConfirmModal(props) {
        const { t: translate } = props
        const [pending, setPending] = useState(false)
        const [failure, setFailure] = useState(null)
        return h(Modal, { title: props.title, closeLabel: translate('action.close'), onClose: props.onClose },
          h('p', { style: { margin: 0, color: 'var(--dsw-alias-label-secondary)' } }, props.body),
          props.detail === undefined
            ? null
            : h('p', { className: 'qb-hint', style: { margin: 0 } }, props.detail),
          h(FormFailure, { failure }),
          h('div', { className: 'qb-modal-actions' },
            h('button', {
              type: 'button', className: 'qb-btn', 'data-autofocus': true,
              onClick: props.onClose,
            }, translate('action.cancel')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'danger-solid',
              disabled: pending || props.busy,
              onClick: async () => {
                setPending(true)
                const outcome = await props.onSubmit()
                setFailure(outcome.ok === true ? null : outcome)
                setPending(false)
              },
            }, h(TrashGlyph), props.confirmLabel ?? translate('action.delete'))))
      }

      /**
       * Create or edit one auto-download rule. Save stays refused until the rule
       * can actually do what the user means: at least one feed, and either a
       * filter or an explicit acknowledgement that it matches every article.
       */
      function RuleModal(props) {
        const { t: translate, feeds, rule, defaults } = props
        const editing = rule !== undefined && rule !== null
        const [name, setName] = useState(editing ? rule.name : '')
        const [mustContain, setMustContain] = useState(editing ? (rule.mustContain ?? '') : '')
        const [mustNotContain, setMustNotContain] = useState(editing ? (rule.mustNotContain ?? '') : '')
        const [savePath, setSavePath] = useState(editing ? (rule.savePath ?? '') : defaults.savePath)
        const [category, setCategory] = useState(editing ? (rule.assignedCategory ?? '') : defaults.category)
        const [selected, setSelected] = useState(() => {
          const attached = editing && Array.isArray(rule.affectedFeeds) ? rule.affectedFeeds : []
          return feeds.filter(feed => attached.includes(feed.url)).map(feed => feed.url)
        })
        const [enabled, setEnabled] = useState(editing ? rule.enabled === true : true)
        const [acknowledged, setAcknowledged] = useState(false)
        const [pending, setPending] = useState(false)
        const [failure, setFailure] = useState(null)
        const [query, setQuery] = useState('')
        const [searching, setSearching] = useState(false)
        const [suggestion, setSuggestion] = useState(null)
        const snapshot = JSON.stringify([
          name, mustContain, mustNotContain, savePath, category, [...selected].sort(), enabled, query,
        ])
        const initialSnapshot = useRef(snapshot)
        const hasFilter = mustContain.trim() !== '' || mustNotContain.trim() !== ''
        const ready = name.trim() !== '' && selected.length > 0 && (hasFilter || acknowledged) && !pending && !props.busy
        /** Ask the host for the best feed and filters, then fill the form with them. */
        const find = async () => {
          const text = query.trim()
          if (text === '' || searching || props.busy) return
          setSearching(true)
          setFailure(null)
          const outcome = await props.onLookup(text)
          setSearching(false)
          if (outcome.ok !== true) {
            setSuggestion(null)
            setFailure(outcome)
            return
          }
          const found = outcome.suggestion
          setSuggestion(found)
          setName(found.name)
          setMustContain(found.mustContain)
          setMustNotContain(found.mustNotContain)
          setSelected(found.affectedFeeds)
          setAcknowledged(false)
        }
        const toggleFeed = (url) => {
          setSelected(previous => previous.includes(url) ? previous.filter(entry => entry !== url) : [...previous, url])
        }
        const submit = async () => {
          if (!ready) return
          setPending(true)
          const patch = {
            mustContain,
            mustNotContain,
            savePath,
            assignedCategory: category,
            affectedFeeds: selected,
            enabled,
          }
          const outcome = await props.onSubmit(name.trim(), patch, editing !== true)
          setFailure(outcome.ok === true ? null : outcome)
          setPending(false)
        }
        return h(Modal, {
          title: editing ? translate('editRule.title') : translate('addRule.title'),
          closeLabel: translate('action.close'),
          dirty: snapshot !== initialSnapshot.current,
          discard: discardText(translate),
          onClose: props.onClose,
        },
        editing ? null : h('div', { className: 'qb-field' },
          h('label', { className: 'qb-field-label', htmlFor: 'qb-rule-query' }, translate('rule.query')),
          h('div', { className: 'qb-query-row' },
            h('input', {
              id: 'qb-rule-query',
              type: 'text',
              value: query,
              placeholder: translate('placeholder.query'),
              autoComplete: 'off',
              spellCheck: false,
              onChange: event => { setQuery(event.target.value) },
              onKeyDown: (event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                void find()
              },
            }),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: query.trim() === '' || searching || props.busy,
              onClick: () => { void find() },
            }, searching ? translate('rule.searching') : translate('rule.find'))),
          h('span', { className: 'qb-hint' }, translate('rule.queryHint'))),
        suggestion === null
          ? null
          : h('div', { className: 'qb-notice' },
            h('span', { className: 'qb-notice-text' },
              translate('rule.found', {
                feed: suggestion.feedPath ?? suggestion.feed ?? '',
                time: formatTime(suggestion.newest),
                count: suggestion.matchCount,
              }),
              suggestion.samples.length === 0
                ? null
                : h('span', {
                  className: 'qb-hint',
                  style: { display: 'block' },
                  title: suggestion.samples.join('\n'),
                }, suggestion.samples[0]))),
        h(Field, {
          id: 'qb-rule-name', label: translate('field.ruleName'), value: name,
          placeholder: translate('placeholder.ruleName'),
          disabled: editing,
          onChange: setName, onSubmit: () => { void submit() },
        }),
        h(Field, {
          id: 'qb-rule-contain', label: translate('field.mustContain'), value: mustContain,
          placeholder: translate('placeholder.mustContain'),
          onChange: setMustContain, onSubmit: () => { void submit() },
        }),
        h(Field, {
          id: 'qb-rule-not', label: translate('field.mustNotContain'), value: mustNotContain,
          placeholder: translate('placeholder.mustNotContain'),
          onChange: setMustNotContain, onSubmit: () => { void submit() },
        }),
        h(Field, {
          id: 'qb-rule-path', label: translate('field.savePath'), value: savePath,
          placeholder: translate('placeholder.savePath'),
          list: 'qb-rule-paths',
          onChange: setSavePath, onSubmit: () => { void submit() },
        }),
        h(Field, {
          id: 'qb-rule-category', label: translate('field.category'), value: category,
          placeholder: translate('placeholder.category'),
          list: 'qb-rule-categories',
          onChange: setCategory, onSubmit: () => { void submit() },
        }),
        h('datalist', { id: 'qb-rule-paths' }, (props.savePaths ?? []).map(value => h('option', { key: value, value }))),
        h('datalist', { id: 'qb-rule-categories' }, (props.categories ?? []).map(value => h('option', { key: value, value }))),
        h('div', { className: 'qb-field' },
          h('span', { className: 'qb-field-label' }, translate('field.feeds')),
          feeds.length === 0
            ? h('span', { className: 'qb-hint' }, translate('state.emptyFeeds'))
            : h('div', { className: 'qb-feedpick' },
              feeds.map(feed => h('label', { key: feed.url, className: 'qb-check' },
                h('input', {
                  type: 'checkbox',
                  checked: selected.includes(feed.url),
                  onChange: () => { toggleFeed(feed.url) },
                }),
                h('span', { title: feed.path }, feed.path))))),
        h('label', { className: 'qb-check' },
          h('input', {
            type: 'checkbox',
            checked: enabled,
            onChange: () => { setEnabled(value => !value) },
          }),
          h('span', null, translate('field.enabled'))),
        hasFilter ? null : h('div', { className: 'qb-warn' },
          h('strong', null, translate('rule.guard.title')),
          h('span', null, translate('rule.guard.body')),
          h('label', { className: 'qb-check' },
            h('input', {
              type: 'checkbox',
              checked: acknowledged,
              onChange: () => { setAcknowledged(value => !value) },
            }),
            h('span', null, translate('rule.guard.confirm')))),
        h(FormFailure, { failure }),
        h('div', { className: 'qb-modal-actions' },
          h('button', { type: 'button', className: 'qb-btn', onClick: props.onClose }, translate('action.cancel')),
          h('button', {
            type: 'button', className: 'qb-btn', 'data-variant': 'primary',
            disabled: !ready,
            onClick: () => { void submit() },
          }, translate('action.save'))))
      }

      /**
       * Pick episodes of one rule and re-add them from the feed's magnet links.
       * The dialog loads its own inventory, so it also shows what qBittorrent
       * already holds next to what the feeds still offer.
       */
      function RedownloadModal(props) {
        const { t: translate, rule } = props
        const [inventory, setInventory] = useState(null)
        const [loading, setLoading] = useState(true)
        const [failure, setFailure] = useState(null)
        const [selected, setSelected] = useState([])
        const [replace, setReplace] = useState(false)
        const [pending, setPending] = useState(false)

        useEffect(() => {
          let cancelled = false
          void (async () => {
            const outcome = await props.onLookup(rule.name)
            if (cancelled) return
            setLoading(false)
            if (outcome.ok !== true) {
              setFailure(outcome)
              return
            }
            setInventory(outcome.inventory)
            setSelected(outcome.inventory.episodes
              .filter(row => row.magnet !== '' && row.present !== true)
              .map(row => row.label))
          })()
          return () => { cancelled = true }
        }, [rule.name])

        const rows = inventory?.episodes ?? []
        const hasHeld = rows.some(row => row.present === true)
        const deleteCount = replace
          ? rows.filter(row => row.present === true && selected.includes(row.label)).length
          : 0
        const toggle = (label) => {
          setSelected(previous => previous.includes(label)
            ? previous.filter(entry => entry !== label)
            : [...previous, label])
        }
        const submit = async () => {
          if (selected.length === 0 || pending) return
          setPending(true)
          const outcome = await props.onSubmit(rule.name, selected, replace ? 'files' : 'none')
          setPending(false)
          if (outcome.ok !== true) setFailure(outcome)
        }

        const body = loading
          ? h('div', { className: 'qb-empty' }, translate('redownload.loading'))
          : inventory === null
            ? null
            : rows.length === 0
            ? h('div', { className: 'qb-hint' }, translate('redownload.empty'))
            : h('div', { className: 'qb-feedpick qb-episodes' },
              rows.map(row => h('label', { key: row.label, className: 'qb-check' },
                h('input', {
                  type: 'checkbox',
                  checked: selected.includes(row.label),
                  disabled: row.magnet === '',
                  onChange: () => { toggle(row.label) },
                }),
                h('span', { className: 'qb-ep-label' }, row.label),
                h('span', { className: 'qb-badge' },
                  row.magnet === ''
                    ? translate('redownload.noMagnet')
                    : row.present === true ? translate('redownload.present') : translate('redownload.missing')),
                h('span', { className: 'qb-ep-title', title: row.title }, row.title))))

        return h(Modal, { title: translate('redownload.title'), closeLabel: translate('action.close'), onClose: props.onClose },
          h('div', { className: 'qb-hint' }, `${rule.name}${inventory === null ? '' : ` · ${inventory.category || '—'} · ${inventory.savePath || '—'}`}`),
          body,
          loading || rows.length === 0 ? null : h('span', { className: 'qb-hint' }, translate('redownload.hint')),
          hasHeld
            ? h('label', { className: 'qb-check' },
              h('input', {
                type: 'checkbox',
                checked: replace,
                onChange: () => { setReplace(value => !value) },
              }),
              h('span', { style: { whiteSpace: 'normal' } }, translate('redownload.replace')))
            : null,
          replace
            ? h('div', { className: deleteCount > 0 ? 'qb-notice' : 'qb-hint', 'data-tone': deleteCount > 0 ? 'error' : undefined, role: 'status' },
              deleteCount > 0
                ? translate('redownload.replaceWarn', { count: deleteCount })
                : translate('redownload.replaceNone'))
            : null,
          h(FormFailure, { failure }),
          h('div', { className: 'qb-modal-actions' },
            h('button', { type: 'button', className: 'qb-btn', onClick: props.onClose }, translate('action.cancel')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': deleteCount > 0 ? 'danger-solid' : 'primary',
              disabled: selected.length === 0 || pending || props.busy,
              onClick: () => { void submit() },
            }, translate(deleteCount > 0 ? 'redownload.replaceConfirm' : 'redownload.confirm', { count: selected.length }))))
      }

      /** Store or clear the optional Web UI login. */
      function LoginModal(props) {
        const { t: translate, state, connection } = props
        const initialBaseUrl = connection?.baseUrl ?? state?.baseUrl ?? ''
        const [address, setAddress] = useState(initialBaseUrl)
        const initialUsername = connection?.username ?? state?.username ?? ''
        const [username, setUsername] = useState(initialUsername)
        const [password, setPassword] = useState('')
        const [pending, setPending] = useState(false)
        const [failure, setFailure] = useState(null)
        const credentialsConfigured = connection?.credentialsConfigured ?? state?.credentialsConfigured ?? false
        const saveAddress = async () => {
          if (pending || props.busy || address.trim() === '') return
          setPending(true)
          const outcome = await props.onSaveBaseUrl(address.trim())
          setPending(false)
          if (outcome.ok !== true) {
            setFailure(outcome)
            return
          }
          if (outcome.warning !== undefined && outcome.warning !== null) {
            setFailure(outcome.warning)
            return
          }
          setFailure(null)
          props.onClose()
        }
        const submit = async () => {
          if (pending || props.busy) return
          setPending(true)
          const outcome = await props.onSubmit(username.trim(), password)
          setFailure(outcome.ok === true ? null : outcome)
          setPending(false)
        }
        const clear = async () => {
          setPending(true)
          const outcome = await props.onSubmit('', '')
          setFailure(outcome.ok === true ? null : outcome)
          setPending(false)
        }
        return h(Modal, {
          title: translate('login.title'), closeLabel: translate('action.close'),
          dirty: address !== initialBaseUrl || username !== initialUsername || password !== '',
          discard: discardText(translate),
          onClose: props.onClose,
        },
          h('p', { className: 'qb-hint', style: { margin: 0 } }, translate('login.hint')),
          h('div', { className: 'qb-hint' },
            `${initialBaseUrl || translate('conn.idle')} · ${credentialsConfigured ? translate('conn.loginConfigured') : translate('conn.loginMissing')}`),
          h(Field, {
            id: 'qb-login-url', label: translate('field.baseUrl'), value: address,
            placeholder: 'http://qbittorrent:8080', autoComplete: 'url',
            hint: translate('field.baseUrlHint'),
            onChange: setAddress, onSubmit: () => { void saveAddress() },
          }),
          h('div', { className: 'qb-modal-actions' },
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: pending || props.busy || address.trim() === '' || address.trim() === initialBaseUrl,
              onClick: () => { void saveAddress() },
            }, translate('action.saveAddress'))),
          h(Field, {
            id: 'qb-login-user', label: translate('field.username'), value: username,
            autoComplete: 'username',
            onChange: setUsername, onSubmit: () => { void submit() },
          }),
          h(Field, {
            id: 'qb-login-pass', label: translate('field.password'), value: password,
            type: 'password', autoComplete: 'current-password',
            onChange: setPassword, onSubmit: () => { void submit() },
          }),
          h(FormFailure, { failure }),
          h('div', { className: 'qb-modal-actions' },
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'danger',
              disabled: pending || props.busy || !credentialsConfigured,
              onClick: () => { void clear() },
            }, translate('action.clearLogin')),
            h('button', { type: 'button', className: 'qb-btn', onClick: props.onClose }, translate('action.cancel')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: username.trim() === '' || pending || props.busy,
              onClick: () => { void submit() },
            }, translate('action.save'))))
      }

      /** The show's ACG Secrets page, kept apart from the title that opens the detail. */
      function SiteLink(props) {
        const { item, t: translate } = props
        if (typeof item.siteUrl !== 'string' || item.siteUrl === '') return null
        const label = translate('anime.openSite', { title: item.titleZh })
        return h('a', {
          className: 'qb-anime-site', href: item.siteUrl, target: '_blank', rel: 'noreferrer',
          title: label, 'aria-label': label,
        }, h(ExternalGlyph))
      }

      /** One anime row: poster, names, air slot, tags and the subscribe action. */
      function AnimeRow(props) {
        const { item, t: translate } = props
        const genres = Array.isArray(item.genres) ? item.genres : []
        const sonarrStats = item.sonarrStatistics
        const sonarrText = sonarrStats === null || sonarrStats === undefined
          ? translate('anime.sonarr')
          : translate('anime.sonarrCount', {
            files: sonarrStats.episodeFileCount ?? 0,
            aired: sonarrStats.episodeCount ?? 0,
          })
        const sonarrTone = sonarrStats === null || sonarrStats === undefined
          ? undefined
          : (sonarrStats.episodeCount ?? 0) > 0 && (sonarrStats.episodeFileCount ?? 0) < (sonarrStats.episodeCount ?? 0)
            ? 'error'
            : (sonarrStats.episodeFileCount ?? 0) > 0 ? 'ok' : undefined
        return h('div', {
          className: 'qb-anime-row',
          role: 'listitem',
          onDoubleClick: (event) => {
            if (typeof event?.target?.closest === 'function' && event.target.closest('button, a')) return
            props.onOpen()
          },
        },
          h('div', { className: 'qb-anime-poster' },
            typeof item.imageUrl === 'string' && item.imageUrl !== ''
              ? h('img', { src: item.imageUrl, alt: '', loading: 'lazy' })
              : h('span', { className: 'qb-anime-noimg' }, '?')),
          h('div', { className: 'qb-anime-main' },
            h('div', { className: 'qb-anime-title' },
              h('button', {
                type: 'button', className: 'qb-anime-open', title: item.titleZh,
                'data-anime-id': item.animeId,
                onClick: props.onOpen,
              }, item.titleZh),
              h(SiteLink, { item, t: translate }),
              item.kind === 'continue'
                ? h('span', { className: 'qb-badge' }, translate('anime.continue'))
                : item.kind === 'new' ? h('span', { className: 'qb-badge', 'data-tone': 'info' }, translate('anime.new')) : null,
              item.ruleName !== ''
                ? h('span', { className: 'qb-badge', 'data-tone': 'ok', title: item.ruleName }, translate('anime.subscribed'))
                : null,
              item.ruleName !== '' && typeof item.source === 'string' && item.source !== ''
                ? h('span', { className: 'qb-badge', 'data-tone': 'info', title: translate('anime.source', { source: item.source }) }, item.source)
                : null),
            typeof item.titleOriginal === 'string' && item.titleOriginal !== ''
              ? h('div', { className: 'qb-anime-sub', title: item.titleOriginal }, item.titleOriginal)
              : null,
            h('div', { className: 'qb-anime-meta' },
              h('span', null, translate('anime.air', { time: formatAnimeAir(item) })),
              item.sonarrTitle !== ''
                ? h('span', { className: 'qb-badge', 'data-tone': sonarrTone, title: item.sonarrTitle }, sonarrText)
                : h('span', { className: 'qb-badge', 'data-tone': 'warn' }, translate('anime.noSonarr'))),
            genres.length > 0
              ? h('div', { className: 'qb-anime-genres' },
                genres.map(genre => h('span', { key: genre, className: 'qb-tag' }, genre)))
              : null),
          h('div', { className: 'qb-anime-action' },
            item.ruleName !== ''
              ? null
              : h('button', {
                type: 'button', className: 'qb-btn', 'data-variant': 'primary',
                disabled: props.busy || props.disabled,
                onClick: props.onSubscribe,
              }, props.busy ? translate('anime.subscribing') : translate('anime.subscribe')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
              onClick: props.onOpen,
            }, translate('anime.detail'))))
      }

      /** Detail view for one anime: Sonarr episodes, qBittorrent downloads and RSS rule. */
      function AnimeDetail(props) {
        const { t: translate, animeId, revision } = props
        const [detail, setDetail] = useState(null)
        const [loading, setLoading] = useState(true)
        const [error, setError] = useState(null)
        const [busy, setBusy] = useState(false)
        const [magnet, setMagnet] = useState('')
        const [magnetBusy, setMagnetBusy] = useState(false)
        const [magnetFailure, setMagnetFailure] = useState(null)
        const [manualBusy, setManualBusy] = useState(false)
        const [manualFailure, setManualFailure] = useState(null)
        /** Latest detail request wins; actions and page refreshes can overlap. */
        const sequence = useRef(0)

        const load = async () => {
          const seq = ++sequence.current
          setLoading(true)
          setError(null)
          setManualFailure(null)
          const res = await postAction({ action: 'animeDetail', animeId })
          if (seq !== sequence.current) return
          setLoading(false)
          if (res.ok !== true) {
            setError(res)
            return
          }
          setDetail(res.detail)
        }

        useEffect(() => { void load() }, [animeId, revision])

        const subscribe = async () => {
          if (busy || detail === null) return
          setBusy(true)
          const outcome = await props.onSubscribe(detail.anime)
          setBusy(false)
          // The page's floating notice already reports a refusal.
          if (outcome.ok !== true) return
          await load()
        }

        const addMagnet = async () => {
          if (magnetBusy || detail === null || magnet.trim() === '') return
          setMagnetBusy(true)
          setMagnetFailure(null)
          const outcome = await props.onAddMagnet(detail.anime.animeId, magnet.trim())
          setMagnetBusy(false)
          if (outcome.ok !== true) {
            setMagnetFailure(outcome)
            return
          }
          setMagnet('')
          await load()
        }

        const runManualImport = async () => {
          if (manualBusy || detail === null) return
          setManualBusy(true)
          setManualFailure(null)
          const outcome = await props.onManualImport(detail.anime.animeId)
          setManualBusy(false)
          if (outcome.ok !== true) {
            setManualFailure(outcome)
            return
          }
          await load()
        }

        const back = h('button', { type: 'button', className: 'qb-btn', 'data-detail-back': true, onClick: props.onBack }, translate('anime.back'))
        const refresh = h('button', {
          type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
          disabled: loading,
          onClick: () => { void load() },
        }, h(RefreshGlyph), translate(loading ? 'anime.refreshing' : 'action.refresh'))

        if (detail === null) {
          return h('div', { className: 'qb-anime-detail' },
            h('div', { className: 'qb-anime-detail-top' }, back, refresh),
            error !== null
              ? h('div', { className: 'qb-notice', 'data-tone': 'error', role: 'alert' },
                h('span', { className: 'qb-notice-text' }, describeError(error)))
              : h('div', { className: 'qb-empty' }, translate('anime.detailLoading')))
        }

        const anime = detail.anime
        const sonarr = detail.sonarr
        const rss = detail.rss
        const rule = rss.rule
        const inventory = rss.inventory?.episodes ?? []
        const availableLinks = inventory.filter(episode => typeof episode.magnet === 'string' && episode.magnet !== '').length
        const presentEpisodes = inventory.filter(episode => episode.present === true).length
        const episodes = sonarr.episodes ?? []
        const stats = sonarr.series?.statistics ?? null
        const sonarrStatsText = stats === null
          ? ''
          : translate('anime.detailSonarrStats', {
            files: stats.episodeFileCount ?? 0,
            aired: stats.episodeCount ?? 0,
            total: stats.totalEpisodeCount ?? stats.episodeCount ?? 0,
          })
        const downloads = detail.qbittorrent?.downloads ?? []
        const now = Date.now()
        const airedMissing = episodes.filter(episode => episode.hasFile !== true
          && episode.monitored !== false
          && (episode.airDateUtc === null || Date.parse(episode.airDateUtc) <= now)).length
        const sonarrTone = stats === null
          ? undefined
          : airedMissing > 0 ? 'error' : (stats.episodeFileCount ?? 0) > 0 ? 'ok' : undefined

        const magnetForm = h('div', { className: 'qb-manual-magnet' },
          h('div', { className: 'qb-kv' }, translate('anime.detailMagnetTitle')),
          h('div', { className: 'qb-manual-magnet-row' },
            h('input', {
              type: 'text',
              value: magnet,
              placeholder: translate('anime.detailMagnetPlaceholder'),
              'aria-label': translate('anime.detailMagnetPlaceholder'),
              onChange: (event) => { setMagnet(event.target.value) },
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void addMagnet()
                }
              },
            }),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: magnetBusy || magnet.trim() === '',
              onClick: () => { void addMagnet() },
            }, magnetBusy ? translate('anime.detailMagnetAdding') : translate('anime.detailMagnetAdd'))),
          h('div', { className: 'qb-hint' }, translate('anime.detailMagnetHint')),
          magnetFailure === null ? null : h(FormFailure, { failure: magnetFailure }))

        const topActions = rss.subscribed
          ? [
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'primary',
              disabled: busy,
              onClick: () => props.onOpenRedownload(rss.ruleName),
            }, h(DownloadGlyph), translate('action.redownload')),
            sonarr.matched
              ? h('button', {
                type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
                disabled: busy || manualBusy,
                onClick: () => { void runManualImport() },
              }, manualBusy ? translate('anime.manualImporting') : translate('action.manualImport'))
              : null,
            sonarr.matched
              ? h('button', {
                type: 'button', className: 'qb-btn', 'data-variant': 'danger',
                disabled: busy || manualBusy,
                onClick: () => props.onOpenClearRecords(detail.anime.animeId, detail.anime.titleZh),
              }, h(TrashGlyph), translate('action.clearRecords'))
              : null,
          ].filter(Boolean)
          : [h('button', {
            type: 'button', className: 'qb-btn', 'data-variant': 'primary',
            disabled: busy,
            onClick: () => { void subscribe() },
          }, busy ? translate('anime.subscribing') : translate('anime.subscribe'))]
        const top = h('div', { className: 'qb-anime-detail-top' }, back, refresh, ...topActions)

        return h('div', { className: 'qb-anime-detail' },
          top,
          error !== null
            ? h('div', { className: 'qb-notice', 'data-tone': 'error', role: 'alert' },
              h('span', { className: 'qb-notice-text' }, describeError(error)))
            : null,
          manualFailure !== null
            ? h('div', { className: 'qb-notice', 'data-tone': 'error', role: 'alert' },
              h('span', { className: 'qb-notice-text' }, describeError(manualFailure)))
            : null,
          h('div', { className: 'qb-anime-detail-head' },
            h('div', { className: 'qb-anime-poster qb-anime-detail-poster' },
              typeof anime.imageUrl === 'string' && anime.imageUrl !== ''
                ? h('img', { src: anime.imageUrl, alt: '', loading: 'lazy' })
                : h('span', { className: 'qb-anime-noimg' }, '?')),
            h('div', { className: 'qb-anime-main' },
              h('div', { className: 'qb-anime-title qb-anime-detail-title' },
                h('h2', null, anime.titleZh),
                h(SiteLink, { item: anime, t: translate }),
                anime.kind === 'continue'
                  ? h('span', { className: 'qb-badge' }, translate('anime.continue'))
                  : anime.kind === 'new' ? h('span', { className: 'qb-badge', 'data-tone': 'info' }, translate('anime.new')) : null,
                rss.subscribed ? h('span', { className: 'qb-badge', 'data-tone': 'ok' }, translate('anime.subscribed')) : null),
              typeof anime.titleOriginal === 'string' && anime.titleOriginal !== ''
                ? h('div', { className: 'qb-anime-sub' }, anime.titleOriginal)
                : null,
              h('div', { className: 'qb-anime-meta' },
                h('span', null, translate('anime.air', { time: formatAnimeAir(anime) }))),
              Array.isArray(anime.genres) && anime.genres.length > 0
                ? h('div', { className: 'qb-anime-genres' },
                  anime.genres.map(genre => h('span', { key: genre, className: 'qb-tag' }, genre)))
                : null)),
          h('div', { className: 'qb-section' },
            h('div', { className: 'qb-section-head' },
              h('span', { className: 'qb-section-title' }, translate('anime.detailSonarr')),
              sonarrStatsText === '' ? null : h('span', { className: 'qb-badge', 'data-tone': sonarrTone }, sonarrStatsText)),
            !sonarr.configured
              ? h('div', { className: 'qb-hint' }, translate('anime.detailSonarrNotConfigured'))
              : !sonarr.matched
                ? h('div', { className: 'qb-hint' }, translate('anime.detailSonarrUnmatched'))
                : h('div', null,
                  h('div', { className: 'qb-kv' },
                    `${sonarr.series.title}${sonarr.series.year ? ` (${sonarr.series.year})` : ''}`),
                  typeof sonarr.series.path === 'string' && sonarr.series.path !== ''
                    ? h('div', { className: 'qb-kv' }, translate('anime.detailSeriesPath', { path: sonarr.series.path }))
                    : null,
                  Array.isArray(stats?.releaseGroups) && stats.releaseGroups.length > 0
                    ? h('div', { className: 'qb-kv' }, translate('anime.detailReleaseGroups', { groups: stats.releaseGroups.join('、') }))
                    : null,
                  episodes.length === 0
                    ? h('div', { className: 'qb-hint' }, translate('anime.detailEpisodesEmpty'))
                    : h('div', { className: 'qb-episode-list' },
                      episodes.map((episode) => {
                        const aired = episode.airDateUtc === null || Date.parse(episode.airDateUtc) <= now
                        const status = episode.hasFile
                          ? translate('anime.episodeHasFile')
                          : !aired
                            ? translate('anime.episodeUnaired')
                            : episode.monitored === false
                              ? translate('anime.episodeUnmonitored')
                              : translate('anime.episodeMissing')
                        const tone = episode.hasFile
                          ? 'ok'
                          : !aired
                            ? undefined
                            : episode.monitored === false ? 'warn' : 'error'
                        const label = `S${String(episode.seasonNumber).padStart(2, '0')}E${String(episode.episodeNumber).padStart(2, '0')}`
                        const quality = episode.file?.quality ?? ''
                        return h('div', { key: `episode-${episode.id}`, className: 'qb-episode-row', 'data-tone': tone },
                          h('span', { className: 'qb-episode-label' }, label),
                          h('span', {
                            className: 'qb-episode-title',
                            title: episode.file?.relativePath || episode.title,
                          }, episode.title || '—'),
                          h('span', { className: 'qb-episode-inline' },
                            episode.airDateUtc ? formatTime(episode.airDateUtc).slice(0, 10) : ''),
                          h('span', { className: 'qb-badge', 'data-tone': tone },
                            quality === '' ? status : `${status} · ${quality}`))
                      })))),
          h('div', { className: 'qb-section' },
            h('div', { className: 'qb-section-head' },
              h('span', { className: 'qb-section-title' }, translate('anime.detailRss')),
              rss.subscribed ? h('span', { className: 'qb-badge', 'data-tone': 'ok' }, translate('anime.subscribed')) : null),
            !rss.subscribed || rule === null
              ? h('div', { className: 'qb-hint' }, translate('anime.detailRssNone'))
              : h('div', null,
                h('div', { className: 'qb-kv' },
                  `${rule.name}${rule.enabled === false ? ` · ${translate('rules.disabled')}` : ''}`),
                h('div', { className: 'qb-kv' },
                  translate('anime.detailRssFeeds', {
                    feeds: Array.isArray(rule.feedNames) && rule.feedNames.length > 0
                      ? rule.feedNames.join('、')
                      : (Array.isArray(rule.affectedFeeds) && rule.affectedFeeds.length > 0 ? rule.affectedFeeds.join('、') : '—'),
                  })),
                rule.useRegex === true
                  ? h('div', { className: 'qb-kv' }, translate('anime.detailRssRegex'))
                  : h('div', { className: 'qb-kv' },
                    translate('anime.detailRssFilters', {
                      must: rule.mustContain || '—',
                      mustNot: rule.mustNotContain || '—',
                    })),
                Array.isArray(rule.tags) && rule.tags.length > 0
                  ? h('div', { className: 'qb-kv' }, translate('anime.detailRssTags', { tags: rule.tags.join('、') }))
                  : null,
                h('div', { className: 'qb-kv' },
                  translate('anime.detailRssArchive', { links: availableLinks, present: presentEpisodes })),
                h('div', { className: 'qb-hint' }, translate('anime.detailRedownloadHint')))),
          h('div', { className: 'qb-section' },
            h('div', { className: 'qb-section-head' },
              h('span', { className: 'qb-section-title' }, translate('anime.detailDownloads')),
              h('span', { className: 'qb-hint' },
                translate('anime.detailDownloadsCount', {
                  live: detail.qbittorrent?.liveCount ?? 0,
                  total: downloads.length,
                }))),
            downloads.length === 0
              ? h('div', { className: 'qb-hint' }, translate('anime.detailDownloadsNone'))
              : h('div', { className: 'qb-download-list' },
                downloads.map((row) => {
                  const percent = typeof row.progress === 'number' ? Math.round(row.progress * 100) : null
                  const ended = typeof row.tags === 'string'
                    && row.tags.split(',').map(tag => tag.trim()).includes('[已结束]')
                  return h('div', { key: row.hash || row.name, className: 'qb-download-row' },
                    h('div', { className: 'qb-download-head' },
                      h('span', { className: 'qb-badge', 'data-tone': row.present ? 'ok' : undefined },
                        row.present ? translate('anime.detailDownloadLive') : translate('anime.detailDownloadHistory')),
                      row.episode === null || row.episode === undefined
                        ? null
                        : h('span', { className: 'qb-episode-label' }, row.episode),
                      row.sonarrEpisode === null || row.sonarrEpisode === undefined
                        ? null
                        : h('span', { className: 'qb-badge', 'data-tone': row.imported ? 'ok' : 'error' },
                          row.imported ? translate('anime.detailDownloadImported') : translate('anime.detailDownloadNotImported')),
                      ended
                        ? h('span', { className: 'qb-badge', 'data-tone': 'info' },
                          translate('anime.detailDownloadEnded'))
                        : null,
                      h('span', { className: 'qb-download-name', title: row.name }, row.name)),
                    h('div', { className: 'qb-kv' },
                      [
                        row.state ? translate('anime.detailDownloadState', { state: describeTorrentState(translate, row.state) }) : '',
                        row.present && percent !== null ? translate('anime.detailDownloadProgress', { percent }) : '',
                        row.savePath ? translate('anime.detailDownloadSavePath', { path: row.savePath }) : '',
                      ].filter(text => text !== '').join(' · ')),
                    row.present && percent !== null
                      ? h('div', {
                        className: 'qb-progress', role: 'progressbar', 'aria-label': row.name,
                        'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent,
                      },
                        h('span', { style: { width: `${percent}%` } }))
                      : null)
                })),
            rss.subscribed
              ? magnetForm
              : h('div', { className: 'qb-hint' }, translate('anime.detailMagnetNoRule'))))
      }

      /** 新番 tab: season dropdown and anime rows from the MySQL store. */
      function AnimeTab(props) {
        const { t: translate } = props
        const [seasons, setSeasons] = useState([])
        const [season, setSeason] = useState('')
        const [items, setItems] = useState([])
        const [loading, setLoading] = useState(true)
        const [error, setError] = useState(null)
        const [syncing, setSyncing] = useState(false)
        const [synced, setSynced] = useState(null)
        const [busyId, setBusyId] = useState('')
        const [detailId, setDetailId] = useState('')
        const [filter, setFilter] = useState('all')
        const [searchText, setSearchText] = useState('')
        const seasonRef = useRef(season)
        seasonRef.current = season
        /** Latest list request wins, so a slow old season never replaces the chosen one. */
        const listSequence = useRef(0)
        /** Where the list was when a detail opened: scroll offset and the opened row. */
        const listPosition = useRef(null)
        /** Page state when this tab was left; a different one on return means stale rows. */
        const leftRevision = useRef(null)
        /** The detail does not refetch while another tab is showing. */
        const detailRevision = useRef(props.revision)
        if (props.active) detailRevision.current = props.revision

        const loadItems = async (code) => {
          if (code === '') return
          const seq = ++listSequence.current
          setLoading(true)
          setError(null)
          const res = await postAction({ action: 'animeList', season: code })
          if (seq !== listSequence.current) return
          setLoading(false)
          if (res.ok !== true) {
            setError(res)
            return
          }
          setItems(res.items ?? [])
        }

        const loadSeasons = async () => {
          setLoading(true)
          setError(null)
          const res = await postAction({ action: 'animeSeasons' })
          if (res.ok !== true) {
            setLoading(false)
            setError(res)
            return
          }
          const list = res.seasons ?? []
          setSeasons(list)
          const now = new Date()
          const quarter = `${now.getFullYear()}${String(Math.floor(now.getMonth() / 3) * 3 + 1).padStart(2, '0')}`
          const preferred = list.find(entry => entry.code === quarter)?.code ?? list[list.length - 1]?.code ?? ''
          setSeason(preferred)
          if (preferred === '') setLoading(false)
        }

        useEffect(() => { void loadSeasons() }, [])
        useEffect(() => {
          if (season !== '') void loadItems(season)
        }, [season])
        useEffect(() => {
          if (props.reloadToken === 0) return
          if (season === '') void loadSeasons()
          else if (detailId === '') void loadItems(season)
        }, [props.reloadToken])
        useEffect(() => {
          if (!props.active) {
            leftRevision.current = props.revision
            return
          }
          const stale = leftRevision.current !== null && leftRevision.current !== props.revision
          leftRevision.current = null
          if (stale && detailId === '') void loadItems(season)
        }, [props.active])
        useLayoutEffect(() => {
          const scroller = props.scroller.current
          if (scroller === null) return
          if (detailId !== '') {
            scroller.scrollTop = 0
            scroller.querySelector('[data-detail-back]')?.focus({ preventScroll: true })
            return
          }
          const position = listPosition.current
          if (position === null) return
          listPosition.current = null
          scroller.scrollTop = position.top
          const opened = [...scroller.querySelectorAll('[data-anime-id]')]
            .find(node => node.getAttribute('data-anime-id') === String(position.id))
          opened?.focus({ preventScroll: true })
        }, [detailId])

        const openDetail = (id) => {
          listPosition.current = { id, top: props.scroller.current?.scrollTop ?? 0 }
          setDetailId(id)
        }
        const clearFilters = () => {
          setFilter('all')
          setSearchText('')
        }

        const sync = async () => {
          if (syncing || season === '') return
          setSyncing(true)
          setError(null)
          const target = season
          const res = await postAction({ action: 'syncAnime', season: target, refresh: true })
          setSyncing(false)
          // Another season is on screen now; its rows are not the ones just synced.
          if (seasonRef.current !== target) return
          if (res.ok !== true) {
            setError(res)
            return
          }
          setSynced(res.sync ?? null)
          await loadItems(target)
          if (res.sync?.error && seasonRef.current === target) setError({ code: 'anime/sync', message: res.sync.error })
        }

        const subscribe = async (item) => {
          if (busyId !== '') return
          setBusyId(item.animeId)
          const outcome = await props.onSubscribe(item)
          setBusyId('')
          if (outcome.ok === true) await loadItems(seasonRef.current)
        }

        const closeDetail = () => {
          setDetailId('')
          void loadItems(season)
        }

        /** Rows matching the search; the filter counts are taken from these. */
        const matchedItems = useMemo(() => items.filter(item => matchesAnimeQuery(item, searchText)), [items, searchText])
        const visibleItems = useMemo(() => matchedItems.filter(item => matchesAnimeFilter(item, filter)), [matchedItems, filter])

        if (detailId !== '') {
          return h(AnimeDetail, {
            t: translate,
            animeId: detailId,
            revision: detailRevision.current,
            onBack: closeDetail,
            onSubscribe: props.onSubscribe,
            onAddMagnet: props.onAddMagnet,
            onManualImport: props.onManualImport,
            onOpenClearRecords: props.onOpenClearRecords,
            onOpenRedownload: props.onOpenRedownload,
          })
        }

        const toolbar = h('div', { className: 'qb-toolbar qb-anime-toolbar' },
          h('select', {
            className: 'qb-select',
            value: season,
            'aria-label': translate('anime.season'),
            onChange: (event) => {
              setSeason(event.target.value)
              setSynced(null)
              setItems([])
              setLoading(true)
            },
          }, seasons.map(entry => h('option', { key: entry.code, value: entry.code }, entry.label ?? entry.code))),
          h('div', { className: 'qb-search qb-anime-search' },
            h(SearchGlyph),
            h('input', {
              type: 'search',
              value: searchText,
              placeholder: translate('anime.searchPlaceholder'),
              'aria-label': translate('anime.searchPlaceholder'),
              onChange: (event) => { setSearchText(event.target.value) },
            })),
          h('button', {
            type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
            disabled: syncing || loading || season === '',
            onClick: () => { void sync() },
          }, h(RefreshGlyph), syncing ? translate('anime.syncing') : translate('anime.sync')),
          synced === null
            ? null
            : h('span', { className: 'qb-hint' },
              translate('anime.synced', { links: synced.links ?? 0, torrents: synced.torrents ?? 0 })))

        const filterChoices = [
          ['all', 'anime.filterAll'],
          ['subscribed', 'anime.filterSubscribed'],
          ['missing', 'anime.filterMissing'],
          ['unsubscribed', 'anime.filterUnsubscribed'],
          ['notInSonarr', 'anime.filterNotInSonarr'],
          ['complete', 'anime.filterComplete'],
        ]
        const filterbar = h('div', { className: 'qb-filterbar' },
          filterChoices.map(([value, label]) => h('button', {
            key: value, type: 'button', className: 'qb-filter',
            'aria-pressed': filter === value,
            onClick: () => { setFilter(value) },
          }, translate(label),
          h('span', { className: 'qb-count', style: { marginLeft: 0 } },
            String(matchedItems.filter(item => matchesAnimeFilter(item, value)).length)))),
          h('span', { className: 'qb-hint', role: 'status' },
            loading && items.length > 0 ? `${translate('anime.refreshing')} ` : '',
            translate('anime.showingCount', { shown: visibleItems.length, total: items.length })))

        return h('div', { className: 'qb-anime' },
          toolbar,
          filterbar,
          error !== null
            ? h('div', { className: 'qb-notice', 'data-tone': 'error', role: 'alert' },
              h('span', { className: 'qb-notice-text' }, describeError(error)),
              h('button', {
                type: 'button', className: 'qb-btn',
                onClick: () => { void (season === '' ? loadSeasons() : loadItems(season)) },
              }, translate('action.retry')))
            : null,
          loading && items.length === 0
            ? h('div', { className: 'qb-empty' }, translate('anime.loading'))
            : items.length === 0
              ? (error !== null ? null : h(EmptyState, {
                text: translate('anime.empty'),
                action: season === '' ? undefined : translate(syncing ? 'anime.syncing' : 'anime.sync'),
                disabled: syncing,
                onAction: () => { void sync() },
              }))
              : visibleItems.length === 0
                ? h(EmptyState, {
                  text: translate('anime.filterEmpty'),
                  action: translate('action.clearFilters'),
                  onAction: clearFilters,
                })
                : h('div', { className: 'qb-anime-list', role: 'list', 'aria-busy': loading },
                  visibleItems.map(item => h(AnimeRow, {
                  key: item.animeId,
                  item,
                  t: translate,
                  busy: busyId === item.animeId,
                  disabled: busyId !== '' && busyId !== item.animeId,
                  onSubscribe: () => { void subscribe(item) },
                  onOpen: () => { openDetail(item.animeId) },
                }))))
      }

      /** The page. */
      function RssPage(props) {
        const translate = typeof props.t === 'function' ? props.t : t
        const feedsState = useFeeds()
        const { state, connectionError, actionError, loading, pending, readState, run, lookup, lookupEpisodes, dismissActionError } = feedsState
        const [tab, setTab] = useState('anime')
        /** Each list keeps its own search, so switching tabs does not lose it. */
        const [searches, setSearches] = useState({ feeds: '', rules: '' })
        const search = searches[tab] ?? ''
        const setSearch = (value) => { setSearches(previous => ({ ...previous, [tab]: value })) }
        const [reloadToken, setReloadToken] = useState(0)
        const scroller = useRef(null)
        const tabScroll = useRef({})
        const switchTab = (next) => {
          if (next === tab) return
          tabScroll.current[tab] = scroller.current?.scrollTop ?? 0
          setTab(next)
        }
        useLayoutEffect(() => {
          if (scroller.current !== null) scroller.current.scrollTop = tabScroll.current[tab] ?? 0
        }, [tab])
        const [hideDisabled, setHideDisabled] = useState(readHideDisabled)
        useEffect(() => { writeHideDisabled(hideDisabled) }, [hideDisabled])
        const [dialog, setDialog] = useState(null)
        const [toast, notify] = useToast()
        const [connectionSettings, setConnectionSettings] = useState(null)
        const readConnectionSettings = useCallback(async () => {
          const res = await postAction({ action: 'connectionSettings' })
          if (res.ok !== true) return null
          setConnectionSettings(res.settings ?? null)
          return res.settings ?? null
        }, [])
        useEffect(() => { void readConnectionSettings() }, [readConnectionSettings])

        const feeds = state?.feeds ?? []
        const rules = state?.rules ?? []
        const feedRows = feeds.filter(row => row.kind === 'feed')
        const feedUrlOptions = feedRows.map(row => ({ path: row.path, url: row.url }))
        const busy = pending !== null
        const disabledCount = rules.filter(rule => rule.enabled !== true).length
        const query = search.trim().toLowerCase()

        const visibleFeeds = useMemo(() => {
          if (query === '') return feeds
          return feeds.filter(row => row.path.toLowerCase().includes(query) || (row.url ?? '').toLowerCase().includes(query))
        }, [feeds, query])
        const visibleRules = useMemo(() => {
          const shown = hideDisabled ? rules.filter(rule => rule.enabled === true) : rules
          if (query === '') return shown
          return shown.filter(rule => [
            rule.name, rule.mustContain, rule.mustNotContain, rule.savePath, rule.assignedCategory,
          ].concat(Array.isArray(rule.feedNames) ? rule.feedNames : [])
            .some(value => String(value ?? '').toLowerCase().includes(query)))
        }, [rules, query, hideDisabled])

        const closeDialog = useCallback(() => {
          setDialog(null)
          // The dialog showed its own failure; do not repeat it on the page.
          dismissActionError()
        }, [dismissActionError])

        /** Run one mutation, close the dialog on success, and announce it. */
        const submit = useCallback(async (action, arguments_, toastKey, pendingKey) => {
          const outcome = await run(action, arguments_, pendingKey)
          if (outcome.ok === true) {
            setDialog(null)
            notify(toastKey)
          }
          return outcome
        }, [run, notify])

        /** Save the qBittorrent address from the plugin connection dialog. */
        const saveBaseUrl = useCallback(async (baseUrl) => {
          const outcome = await run('saveBaseUrl', { baseUrl }, 'baseUrl')
          if (outcome.ok === true) {
            const next = outcome.result?.baseUrl ?? baseUrl
            setConnectionSettings(previous => ({ ...(previous ?? {}), baseUrl: next }))
            if (outcome.warning === undefined || outcome.warning === null) notify('toast.baseUrlSaved')
          }
          return outcome
        }, [run, notify])

        /** Refresh plugin-owned connection facts, then open the dialog. */
        const openConnection = useCallback(async () => {
          await readConnectionSettings()
          setDialog({ kind: 'login' })
        }, [readConnectionSettings])

        /** Create or adopt the RSS rule for one anime, then announce the result. */
        const subscribeAnime = useCallback(async (anime) => {
          const outcome = await run('subscribeAnime', { animeId: anime.animeId }, `anime:${anime.animeId}`)
          if (outcome.ok === true) {
            const result = outcome.result ?? {}
            const params = {
              rule: result.ruleName ?? anime.titleZh,
              source: result.source ?? '',
            }
            if (result.created === true && result.source) {
              notify(result.sonarr ? 'toast.animeSubscribedSource' : 'toast.animeSubscribedSourceNoSonarr', params)
            } else {
              notify(result.sonarr ? 'toast.animeSubscribed' : 'toast.animeSubscribedNoSonarr', params)
            }
          }
          return outcome
        }, [run, notify])

        /** Add one manual magnet from an anime detail page. */
        const addAnimeMagnet = useCallback(async (animeId, magnet) => {
          const outcome = await run('addMagnet', { animeId, magnet }, `magnet:${animeId}`)
          if (outcome.ok === true) notify('toast.magnetAdded')
          else dismissActionError() // The form shows the refusal next to its field.
          return outcome
        }, [run, notify, dismissActionError])

        /** Import matching files into Sonarr from the anime detail page. */
        const manualImportAnime = useCallback(async (animeId) => {
          const outcome = await run('manualImportAnime', { animeId }, `manual:${animeId}`)
          if (outcome.ok === true) {
            const result = outcome.result ?? {}
            notify(result.completed === false ? 'toast.manualImportStarted' : 'toast.manualImported', {
              count: result.episodes ?? result.count ?? 0,
            })
          } else {
            dismissActionError() // The detail shows the refusal itself.
          }
          return outcome
        }, [run, notify, dismissActionError])

        /** Ask before deleting finished torrents for one anime. */
        const openClearRecords = useCallback((animeId, title) => {
          setDialog({ kind: 'clearRecords', animeId, title })
        }, [])

        /** Open the existing redownload dialog from an anime detail page. */
        const openRedownload = useCallback((ruleName) => {
          setDialog({ kind: 'redownload', rule: { name: ruleName } })
        }, [])

        /** How many stored rules name one feed or folder's URLs. */
        const dependentRules = (row) => {
          const urls = row.kind === 'feed'
            ? [row.url]
            : feedRows.filter(feed => feed.path === row.path || feed.path.startsWith(`${row.path}/`)).map(feed => feed.url)
          return rules.filter(rule => (rule.affectedFeeds ?? []).some(url => urls.includes(url))).length
        }

        const statusTone = connectionError !== null ? 'error' : state === null ? 'idle' : 'ok'
        const statusText = loading && state === null
          ? translate('state.loading')
          : connectionError !== null
            ? translate('conn.error')
            : state === null
              ? translate('conn.idle')
              : translate('conn.ok')

        const header = h('header', { className: 'qb-head' },
          h('h1', null, translate('page.title')),
          h('div', { className: 'qb-head-actions' },
            h('span', {
              className: 'qb-chip',
              'data-tone': statusTone === 'idle' ? undefined : statusTone,
              title: state === null
                ? (connectionSettings?.baseUrl ? `${connectionSettings.baseUrl} · ${statusText}` : statusText)
                : `${state.baseUrl} · ${translate('conn.version', { version: state.version ?? '?' })} · ${state.credentialsConfigured ? translate('conn.loginConfigured') : translate('conn.loginMissing')}`,
            },
            h('span', { className: 'qb-dot' }),
            statusText),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
              onClick: () => { void openConnection() },
            }, h(KeyGlyph), translate('action.connection')),
            h('button', {
              type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
              onClick: () => {
                void readState()
                setReloadToken(value => value + 1)
              },
              disabled: loading || pending !== null,
            }, h(RefreshGlyph), translate('action.reload')),
            tab === 'feeds'
              ? h('button', {
                type: 'button', className: 'qb-btn', 'data-variant': 'primary',
                onClick: () => { setDialog({ kind: 'addFeed' }) }, disabled: state === null,
              }, h(PlusGlyph), translate('action.addFeed'))
              : tab === 'rules'
                ? h('button', {
                  type: 'button', className: 'qb-btn', 'data-variant': 'primary',
                  onClick: () => { setDialog({ kind: 'addRule' }) }, disabled: state === null,
                }, h(PlusGlyph), translate('action.addRule'))
                : null))

        const tabChoices = [
          ['anime', null],
          ['feeds', feedRows.length],
          ['rules', rules.length],
        ]
        /** Arrow keys, Home and End move between tabs, per the ARIA tabs pattern. */
        const onTabKeyDown = (event) => {
          const index = tabChoices.findIndex(([key]) => key === tab)
          const last = tabChoices.length - 1
          const target = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
            : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
              : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1
          if (target === -1) return
          event.preventDefault()
          switchTab(tabChoices[target][0])
          event.currentTarget.children[target]?.focus()
        }
        const tabs = h('div', { className: 'qb-tabs', role: 'tablist', 'aria-label': translate('page.title'), onKeyDown: onTabKeyDown },
          tabChoices.map(([key, count]) => h('button', {
            key, type: 'button', className: 'qb-tab', role: 'tab', id: `qb-tab-${key}`,
            'aria-selected': tab === key,
            'aria-controls': key === 'anime' ? 'qb-panel-anime' : 'qb-panel-list',
            tabIndex: tab === key ? 0 : -1,
            onClick: () => { switchTab(key) },
          }, translate(`tabs.${key}`),
          state === null || count === null ? null : h('span', { className: 'qb-count' }, String(count)))))

        const connectionButton = (error) => CONNECTION_CODES.has(error.code)
          ? h('button', {
            type: 'button', className: 'qb-btn',
            onClick: () => { void openConnection() },
          }, translate('action.connection'))
          : null

        const notices = []
        /** Outcomes of an action float over the page, visible at any scroll position. */
        const floating = []
        if (connectionError !== null) {
          notices.push(h('div', { key: 'connection', className: 'qb-notice', 'data-tone': 'error', role: 'alert' },
            h('span', { className: 'qb-notice-text' }, describeError(connectionError)),
            connectionButton(connectionError),
            h('button', {
              type: 'button', className: 'qb-btn',
              onClick: () => { void readState() }, disabled: loading,
            }, translate('action.retry'))))
        }
        if (actionError !== null && dialog === null) {
          floating.push(h('div', {
            key: 'action',
            className: 'qb-notice',
            'data-tone': actionError.code === 'error.partial' ? 'warn' : 'error',
            role: 'alert',
          },
          h('span', { className: 'qb-notice-text' }, describeError(actionError)),
          connectionButton(actionError),
          h('button', {
            type: 'button', className: 'qb-btn', 'data-variant': 'ghost',
            onClick: dismissActionError,
          }, translate('action.dismiss'))))
        }
        if (toast !== null) {
          floating.push(h('div', { key: 'toast', className: 'qb-notice', 'data-tone': 'success', role: 'status' },
            h('span', { className: 'qb-notice-text' }, translate(toast.key, toast.params))))
        }

        const toolbar = state === null || tab === 'anime' ? null : h('div', { className: 'qb-toolbar' },
          h('div', { className: 'qb-search' },
            h(SearchGlyph),
            h('input', {
              type: 'search',
              value: search,
              placeholder: tab === 'feeds' ? translate('search.feeds') : translate('search.rules'),
              'aria-label': tab === 'feeds' ? translate('search.feeds') : translate('search.rules'),
              onChange: event => { setSearch(event.target.value) },
            })),
          tab === 'rules'
            ? h('button', {
              type: 'button',
              className: 'qb-filter',
              'aria-pressed': hideDisabled,
              title: translate('rules.hiddenCount', { count: disabledCount }),
              onClick: () => { setHideDisabled(value => !value) },
            },
            hideDisabled ? h(CheckGlyph) : null,
            translate('rules.hideDisabled'))
            : null)

        // Everything hidden by the filter is a different fact from an empty server.
        const allHidden = tab === 'rules' && hideDisabled && query === '' && disabledCount > 0 && visibleRules.length === 0
        const rowEmpty = tab === 'feeds'
          ? feeds.length === 0 ? translate('state.emptyFeeds') : translate('state.emptyFiltered')
          : rules.length === 0
            ? translate('state.emptyRules')
            : allHidden
              ? translate('rules.allHidden', { count: disabledCount })
              : translate('state.emptyFiltered')

        const rows = tab === 'feeds' ? visibleFeeds : visibleRules
        const emptyAction = query !== ''
          ? { action: translate('action.clearSearch'), onAction: () => { setSearch('') } }
          : tab === 'feeds'
            ? { action: translate('action.addFeed'), onAction: () => { setDialog({ kind: 'addFeed' }) } }
            : allHidden
              ? { action: translate('action.showDisabled'), onAction: () => { setHideDisabled(false) } }
              : { action: translate('action.addRule'), onAction: () => { setDialog({ kind: 'addRule' }) } }
        // Hidden rather than unmounted, so season, filters and an open detail survive a tab switch.
        const animePanel = h('div', {
          role: 'tabpanel', id: 'qb-panel-anime', 'aria-labelledby': 'qb-tab-anime', hidden: tab !== 'anime',
        },
          h(AnimeTab, {
            t: translate,
            active: tab === 'anime',
            reloadToken,
            scroller,
            onSubscribe: subscribeAnime,
            onAddMagnet: addAnimeMagnet,
            onManualImport: manualImportAnime,
            onOpenClearRecords: openClearRecords,
            onOpenRedownload: openRedownload,
            revision: state,
          }))
        const body = tab === 'anime'
          ? null
          : state === null
          ? (loading ? h('div', { className: 'qb-empty' }, translate('state.loading')) : null)
          : rows.length === 0
            ? h(EmptyState, { text: rowEmpty, ...emptyAction })
            : h('div', { className: 'qb-list', role: 'list' },
              tab === 'feeds'
                ? visibleFeeds.map(row => h(FeedRow, {
                  key: row.path, row, t: translate, pending,
                  onRefresh: () => { void submit('refreshFeed', { itemPath: row.path }, 'toast.refreshed', row.path) },
                  onRename: () => { setDialog({ kind: 'rename', row }) },
                  onDelete: () => { setDialog({ kind: 'deleteFeed', row }) },
                }))
                : visibleRules.map(rule => h(RuleRow, {
                  key: rule.name, rule, t: translate, pending,
                  onToggle: () => {
                    void submit('setRuleEnabled', { name: rule.name, enabled: rule.enabled !== true },
                      rule.enabled === true ? 'toast.ruleDisabled' : 'toast.ruleEnabled', rule.name)
                  },
                  onRedownload: () => { setDialog({ kind: 'redownload', rule }) },
                  onEdit: () => { setDialog({ kind: 'editRule', rule }) },
                  onDelete: () => { setDialog({ kind: 'deleteRule', rule }) },
                })))

        const footer = state === null ? null : h('div', { className: 'qb-hint', style: { marginTop: '12px' } },
          `${state.baseUrl} · ${translate('conn.version', { version: state.version ?? '?' })}`)

        const savePaths = distinct(rules.map(rule => rule.savePath))
        const categories = distinct(rules.map(rule => rule.assignedCategory))
        const defaults = {
          savePath: mostCommon(rules.map(rule => rule.savePath)) ?? '/Downloads',
          category: mostCommon(rules.map(rule => rule.assignedCategory)) ?? '',
        }

        let dialogNode = null
        if (dialog !== null) {
          if (dialog.kind === 'addFeed') {
            dialogNode = h(AddFeedModal, {
              t: translate, busy, onClose: closeDialog,
              onSubmit: (url, path) => submit('addFeed', { url, path }, 'toast.added', 'addFeed'),
            })
          } else if (dialog.kind === 'rename') {
            dialogNode = h(RenameModal, {
              t: translate, busy, row: dialog.row, onClose: closeDialog,
              onSubmit: (destPath) => submit('moveFeed', { itemPath: dialog.row.path, destPath }, 'toast.renamed', dialog.row.path),
            })
          } else if (dialog.kind === 'deleteFeed') {
            const ruleCount = dependentRules(dialog.row)
            dialogNode = h(ConfirmModal, {
              t: translate, busy,
              title: translate('delete.feed.title'),
              body: dialog.row.kind === 'folder'
                ? translate('delete.folder.body', { name: dialog.row.name })
                : translate('delete.feed.body', { name: dialog.row.name }),
              detail: dialog.row.kind === 'folder'
                ? (ruleCount === 0 ? undefined : translate('delete.folder.rules', { feeds: feedRows.filter(feed => feed.path.startsWith(`${dialog.row.path}/`)).length, rules: ruleCount }))
                : (ruleCount === 0 ? undefined : translate('delete.feed.rules', { count: ruleCount })),
              onClose: closeDialog,
              onSubmit: () => submit('removeFeed', { path: dialog.row.path }, 'toast.removed', dialog.row.path),
            })
          } else if (dialog.kind === 'deleteRule') {
            dialogNode = h(ConfirmModal, {
              t: translate, busy,
              title: translate('delete.rule.title'),
              body: translate('delete.rule.body', { name: dialog.rule.name }),
              onClose: closeDialog,
              onSubmit: () => submit('removeRule', { name: dialog.rule.name }, 'toast.ruleRemoved', dialog.rule.name),
            })
          } else if (dialog.kind === 'addRule' || dialog.kind === 'editRule') {
            dialogNode = h(RuleModal, {
              t: translate, busy, feeds: feedUrlOptions, savePaths, categories, defaults,
              rule: dialog.kind === 'editRule' ? dialog.rule : undefined,
              onLookup: lookup,
              onClose: closeDialog,
              onSubmit: (name, patch, createOnly) => submit('saveRule', { name, patch, createOnly }, 'toast.ruleSaved', name),
            })
          } else if (dialog.kind === 'redownload') {
            dialogNode = h(RedownloadModal, {
              t: translate, busy, rule: dialog.rule, onClose: closeDialog,
              onLookup: lookupEpisodes,
              onSubmit: async (name, episodes, removeExisting) => {
                const outcome = await run('redownload', { name, episodes, removeExisting }, name)
                if (outcome.ok === true) {
                  setDialog(null)
                  notify('redownload.result', {
                    added: outcome.result?.added ?? 0,
                    skipped: outcome.result?.skipped ?? 0,
                  })
                }
                return outcome
              },
            })
          } else if (dialog.kind === 'clearRecords') {
            dialogNode = h(ConfirmModal, {
              t: translate, busy,
              title: translate('clear.title'),
              body: translate('clear.body', { name: dialog.title }),
              confirmLabel: translate('clear.confirm'),
              onClose: closeDialog,
              onSubmit: async () => {
                const outcome = await run('clearAnimeRecords', { animeId: dialog.animeId }, `clear:${dialog.animeId}`)
                if (outcome.ok === true) {
                  setDialog(null)
                  const removed = outcome.result?.removed ?? 0
                  if (removed > 0) {
                    notify('clear.result', { removed, skipped: outcome.result?.skipped ?? 0 })
                  } else {
                    notify('clear.none')
                  }
                }
                return outcome
              },
            })
          } else {
            dialogNode = h(LoginModal, {
              t: translate, busy, state, connection: connectionSettings, onClose: closeDialog,
              onSaveBaseUrl: saveBaseUrl,
              onSubmit: (username, password) => submit('saveCredentials', { username, password }, username === '' ? 'toast.loginCleared' : 'toast.loginSaved', 'login'),
            })
          }
        }

        return h('div', { className: 'qb-page' },
          h('style', null, STYLES),
          h('div', { className: 'qb-scroll', ref: scroller },
            h('div', { className: 'qb-content' }, header, tabs, notices, animePanel,
              h('div', {
                role: 'tabpanel', id: 'qb-panel-list', hidden: tab === 'anime',
                'aria-labelledby': tab === 'rules' ? 'qb-tab-rules' : 'qb-tab-feeds',
              }, toolbar, body),
              footer)),
          h('div', { className: 'qb-toasts', 'aria-live': 'polite' }, floating),
          dialogNode)
      }

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        locale: NS,
        label: () => t('panel'),
      }, SidebarIcon))

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
      }, RssPage))
    }

    return {
      inject: ['slots', 'locale'],
      apply,
    }
  },
})
