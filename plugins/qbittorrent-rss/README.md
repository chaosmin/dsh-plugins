# qbittorrent-rss

DeepSeek Harness 插件：在左侧栏里管理 qBittorrent 的 RSS 订阅和自动下载规则，并从 ACG Secrets 拉取新番表、一键为新番创建 RSS 订阅。同时提供同功能的 Agent 工具 `qbittorrent_rss`，可以直接在对话里让 AI 操作。

## 功能

- **订阅源**：添加、删除、刷新、重命名，或移动到文件夹（路径写成 `folder/name`）。
- **自动下载规则**：启用/停用、编辑、删除，查看已下载的集数，重新下载缺失的集。
- **按番剧名一键建规则**：只填番剧名，插件会在所有订阅源里按“更新最全 → 更新最早”排序选出一个源，自动填好“必须包含 / 必须不包含”和要监视的源。
- **新番表**：按季度（`xxxx01 / xxxx04 / xxxx07 / xxxx10`，从 `202610` 开始）展示 ACG Secrets 的番剧海报、中文名、原名、新作/续作、播出时间、分类标签；每行可以一键创建 RSS 订阅，并显示 Sonarr 已导入集数。支持按“已订阅 / 缺失集 / RSS未配置 / Sonarr未找到 / 已导入完”过滤，也支持按番剧名、原名、别名或题材搜索（常见简繁题材别名互通，例如搜“机甲”能命中“機甲/mecha”）；已订阅的行会在「已订阅」后显示订阅组的蓝色标签。
- **番剧详情**：点番剧标题（或双击番剧行、点行末「详情」）进入，能看到 Sonarr 的剧集/已导入状态、qBittorrent 的种子进度和历史记录、RSS 规则的监视源/过滤条件/存档情况；剧集状态用颜色区分（已导入绿色、缺失红色、未监控黄色），下载未导入或 Sonarr 集数不完整也会标红。详情里的「重新下载」沿用规则里的 Sonarr tag，下载完成后由现有重命名钩子自动导入 Sonarr；qBittorrent 区域还可以手动贴入磁力链，补下 RSS 错过的集数，并自动记录到下载/链接历史。详情顶部在「重新下载」后还有「手动导入」和「清除记录」：手动导入使用 Sonarr ManualImport，把下载目录里匹配这部番、尚未导入的文件按明确的系列/集数导入；清除记录会删除分享率 ≥ 1 且已导入 Sonarr 的 qBittorrent 任务和下载文件，保留插件数据库里的下载历史，并给对应记录加上 `[已结束]` 标签（Sonarr 媒体库文件不删除）。
- **完整链接存档**：规则匹配到的每一条文章链接都写入 MySQL（`anime_links`），不限于 qBittorrent 当前保留的文章窗口；qBittorrent 里出现过的种子和磁力链接也保存下来（`downloads`），所以老剧集也能重新下载。
- **Sonarr 联动**：创建规则时把 Sonarr 剧集标题写入规则 tag，配合 qBittorrent 的 `On Torrent Added` 重命名钩子让 Sonarr 自动导入。Sonarr 里还没有这部剧时，会用标题查询并自动添加（需要配置 Sonarr）。如果 Sonarr 因 TheXEM 场景编号未确认，或因文件名无法自动解析（`Unable to parse download`）而卡在 `importBlocked`，插件会每 5 分钟检查队列，在文件名 `SxxEyy` 与 Sonarr 识别到的剧集一致时用显式剧集映射完成手动导入，并清掉卡住的队列记录。
- **保持发布组 / 只补缺失集**：Sonarr 里已有导入文件时，新订阅优先选择这些文件所用发布组对应的订阅源（例如第一季用 ANi，第二季仍优先 ANi；ANi 没有该季资源时才回退到常规排序）。已导入的集（含往季）会被排除，只下载缺失的集。字幕语言优先简体，有简体时不会同时下载繁体；只有没有简体可选时才回退到繁体。
- **防误操作**：删除订阅源前提示有多少条规则在用它；“匹配所有文章”的规则必须手动确认才能保存；重新下载若会删除已有文件，按钮会变成红色并写明删除几集；弹窗里有未保存的改动时，点弹窗外部或按 Esc 会先确认；同一部番不允许建第二条订阅规则。
- **Agent 工具** `qbittorrent_rss`：支持的操作有 `list`、`addFeed`、`removeFeed`、`refreshFeed`、`moveFeed`、`saveRule`、`setRuleEnabled`、`removeRule`、`saveCredentials`。页面和工具调用的是同一套实现。

## 前置条件

- DeepSeek Harness 桌面版（或其他带 web UI 的 profile）
- qBittorrent 5.x，已开启 Web UI（**设置 → Web UI**）
- 运行 DSH 的机器能访问 qBittorrent 的 Web UI 地址
- 可选（新番表 / 链接存档 / 重新下载老剧集）：一个 MySQL 8+ 或 MariaDB 数据库
- 可选（自动导入）：Sonarr v4 的 URL 和 API Key

如果不用 MySQL，RSS 订阅与规则管理仍然可用，只是没有“新番表”和跨订阅源的文章链接存档。

## 安装

1. 克隆本仓库（见[根目录 README](../../README.md#在一台机器上安装)）。
2. 安装插件依赖（MySQL 驱动）：

   ```bash
   cd plugins/qbittorrent-rss
   npm install
   ```

3. 退出 DSH，把插件链接进 profile：

   ```bash
   cd ~/.dsh/profiles/desktop
   pnpm add @local/qbittorrent-rss@link:/path/to/dsh-plugins/plugins/qbittorrent-rss
   ```

4. 在同一目录的 `package.json` 里，把 `"@local/qbittorrent-rss"` 加进 `dsh.profile.bundles` 数组：

   ```json
   {
     "dsh": {
       "profile": {
         "bundles": ["@local/qbittorrent-rss"]
       }
     }
   }
   ```

## 配置

### qBittorrent 地址

在插件页面的「连接设置」里填写 qBittorrent Web UI 地址并保存即可，不需要改 DSH profile。地址存在 DSH 凭据库的插件设置记录（`qbittorrent-rss/settings`），插件启动时优先读取它。没有开启 qBittorrent Web UI 登录校验时，用户名和密码留空即可，只保存地址。

如果插件设置里还没有地址，会依次使用 profile 补丁里的 `baseUrl`、环境变量 `QBT_BASE_URL`、`http://localhost:8080` 作为首次回退，并自动写入插件设置；之后改地址只需在插件页面里改。

`requestTimeoutMs` 仍可通过 profile 补丁设置（可省略）：

```yaml
- id: qbittorrent-rss
  name: '@local/qbittorrent-rss'
  config:
    requestTimeoutMs: 12000
```

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `baseUrl` | 插件设置优先；首次回退为 `QBT_BASE_URL` / `http://localhost:8080` | qBittorrent Web UI 地址，可在插件中修改 |
| `requestTimeoutMs` | `12000` | 单次请求超时（毫秒） |

### MySQL（新番表 / 链接存档）

数据库连接串只从环境变量读取，不写进仓库文件。可以直接在 shell 里导出的环境变量，也可以写在仓库根目录的 `.env` 或插件目录的 `.env`（已被 `.gitignore` 忽略）：

```bash
export QBT_RSS_MYSQL_URL='mysql://<user>:<password>@<mysql-host>:3306/<database>'
```

也接受 `mysql://<user>:<password>@<mysql-host>:<database>` 这种省略端口、把数据库名写在冒号后的写法（端口按 3306 处理）。

插件首次连接时会自动建表：`anime`、`anime_seasons`、`anime_links`、`downloads`、`anime_subscriptions`。不需要手工执行建表 SQL；不要改动连接用户对这几张表的权限。

### Sonarr（自动导入）

同样用环境变量，可选：

```bash
export QBT_RSS_SONARR_URL='http://<sonarr-host>:<port>'
export QBT_RSS_SONARR_API_KEY='<sonarr-api-key>'
```

也可用插件配置项 `sonarrUrl` / `sonarrApiKey` 覆盖（写在 profile 补丁里）。API Key 也可以放进 DSH 凭据库后再配置，但环境变量最省事；不要提交到仓库。

### qBittorrent 的一处必要设置

qBittorrent 的 **设置 → RSS → 每个订阅源最大文章数** 不能为 `0`：`0` 会让 qBittorrent 不保存任何文章，RSS 规则就不会匹配到新链接。建议设成 `500` 以上（本插件直接读订阅源 XML，不受这个缓存上限影响，但 qBittorrent 的规则引擎仍需要它）。

## 使用

1. 启动 DSH。左侧栏 **插件** 旁会出现 RSS 图标，点开就是管理页面。
2. 页面有三个标签：**新番表**、**订阅源**、**自动下载规则**（默认打开新番表）。
   - 新番表：下拉框选择季度，点「同步新番」会刷新 ACG 数据、规则匹配链接和 qBittorrent 种子记录。打开对应的番剧行会显示「创建RSS订阅」；已存在订阅的番剧会显示「已订阅」。点标题、双击一行或点「详情」可以查看 Sonarr 集数、qBittorrent 下载和 RSS 订阅详情；标题旁的外链图标在新窗口打开 ACG Secrets。返回列表时会回到原来的位置，切换标签也会保留季度、筛选、搜索和已打开的详情。过滤按钮上的数字是当前搜索下各类番剧的数量。
   - 创建 RSS 订阅时，如果 Sonarr 里已有导入文件，会优先从这些文件解析发布组，再在匹配源中优先选择该发布组对应的源；同一发布组没有该季资源时才按“更新最全 → 更新最早”回退。规则只监视选中的源，过滤条件按这个源的标题变体、清晰度、字幕语言组生成；语言优先简体（CHS/简体/简日），没有简体时才选繁体（CHT/繁体），双语内封排在繁体之前。已导入的集（含往季）会被排除，只补缺失集。Sonarr 匹配到的剧集标题会写入规则 tag，分类默认用 Sonarr 下载客户端配置的 TV 分类（通常是 `sonarr`）。
3. 在对话里也可以直接让 AI 操作，例如：
   - “列出 qBittorrent 的 RSS 订阅”
   - “添加订阅源 https://example.com/feed.xml，放到 Anime 文件夹”
   - “停用规则 XXX”

改了配置后，重启 DSH，或在 **设置 → 插件** 里关闭再打开本插件。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| `qb/unreachable` | 检查 `baseUrl` 是否正确、DSH 所在机器能否访问该地址 |
| `qb/unauthorized` | 地址不在免认证白名单内，点报错旁的「连接设置」登录 |
| 新番表提示数据库未配置 | 设置 `QBT_RSS_MYSQL_URL` 环境变量后重启 DSH，或把值写进仓库根目录 `.env` 后重启 |
| 按番剧名找不到文章 | 插件直接读订阅源 XML；确认订阅源地址可访问，或先在 qBittorrent 里刷新订阅源 |
| 重新下载找不到老剧集 | 需要 MySQL：插件会从 `anime_links` / `downloads` 里的历史磁力链接补全；没有数据库时只能使用订阅源当前保留的文章 |
| 下载完成 Sonarr 不导入 | 让 Sonarr 里有对应剧集，并确认规则的 tag 等于该 Sonarr 剧集标题；设置了 Sonarr 的环境变量后，插件创建订阅时会自动加 tag 并自动添加缺失剧集。也可以在番剧详情里点「重新下载」，下载时会带 tag |
| 番剧详情没有 Sonarr 数据 | 确认 Sonarr 环境变量已配置；未订阅的番剧只按现有 Sonarr 目录匹配，订阅后还不存在会自动查询添加 |
| 规则没有匹配到新一集 | 确认 qBittorrent 的“每个订阅源最大文章数”大于 0，并且订阅源仍能刷新 |

更多行为细节和限制见 [docs/DETAIL.md](docs/DETAIL.md)。

## 许可证

[MIT](../../LICENSE)
