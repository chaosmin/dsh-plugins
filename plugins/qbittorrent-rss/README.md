# qbittorrent-rss

DeepSeek Harness 插件：在左侧栏里管理 qBittorrent 的 RSS 订阅和自动下载规则，同时提供同功能的 Agent 工具 `qbittorrent_rss`，可以直接在对话里让 AI 操作。

## 功能

- **订阅源**：添加、删除、刷新、重命名，或移动到文件夹（路径写成 `folder/name`）。
- **自动下载规则**：启用/停用、编辑、删除，查看已下载的集数，重新下载缺失的集。
- **按番剧名一键建规则**：只填番剧名，插件会在所有订阅源里找最早更新这部番的源，自动填好“必须包含 / 必须不包含”和要监视的源。
- **防误操作**：删除订阅源前提示有多少条规则在用它；“匹配所有文章”的规则必须手动确认才能保存；同一部番不允许建第二条订阅规则。
- **Agent 工具** `qbittorrent_rss`：支持的操作有 `list`、`addFeed`、`removeFeed`、`refreshFeed`、`moveFeed`、`saveRule`、`setRuleEnabled`、`removeRule`、`saveCredentials`。页面和工具调用的是同一套实现。

## 前置条件

- DeepSeek Harness 桌面版（或其他带 web UI 的 profile）
- qBittorrent 5.x，已开启 Web UI（**设置 → Web UI**）
- 运行 DSH 的机器能访问 qBittorrent 的 Web UI 地址

## 安装

1. 克隆本仓库（见[根目录 README](../../README.md#在一台机器上安装)）。
2. 退出 DSH，把插件链接进 profile：

   ```bash
   cd ~/.dsh/profiles/desktop
   pnpm add @local/qbittorrent-rss@link:/path/to/dsh-plugins/plugins/qbittorrent-rss
   ```

3. 在同一目录的 `package.json` 里，把 `"@local/qbittorrent-rss"` 加进 `dsh.profile.bundles` 数组：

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

在 profile 的补丁层 `~/.dsh/profiles/<profile>/cordis.patch.yml` 末尾写上你的 qBittorrent 地址。这个文件只在本机，不会进仓库：

```yaml
- id: qbittorrent-rss
  name: '@local/qbittorrent-rss'
  config:
    baseUrl: 'http://<qbittorrent-host>:<port>'   # Web UI 根地址，末尾不带 /
    requestTimeoutMs: 12000                        # 单次请求超时，可省略
```

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `baseUrl` | 环境变量 `QBT_BASE_URL`，没有则 `http://localhost:8080` | qBittorrent Web UI 地址 |
| `requestTimeoutMs` | `12000` | 单次请求超时（毫秒） |

不要改插件目录里的 `cordis.patch.yml`，那里只有占位地址。

### 登录

- 如果 qBittorrent 把你的局域网加进了免认证白名单（**Web UI → 对本地主机上的客户端跳过身份验证 / IP 子网白名单**），不需要登录。
- 否则打开插件页面顶部的状态标签，填写用户名和密码。账号存在 DSH 凭据库（记录名 `qbittorrent-rss/webui`），不会写进任何配置文件。

## 使用

1. 启动 DSH。左侧栏 **插件** 旁会出现 RSS 图标，点开就是管理页面。
2. 在对话里也可以直接让 AI 操作，例如：
   - “列出 qBittorrent 的 RSS 订阅”
   - “添加订阅源 https://example.com/feed.xml，放到 Anime 文件夹”
   - “停用规则 XXX”

改了配置后，重启 DSH，或在 **设置 → 插件** 里关闭再打开本插件。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| `qb/unreachable` | 检查 `baseUrl` 是否正确、DSH 所在机器能否访问该地址 |
| `qb/unauthorized` | 地址不在免认证白名单内，在页面里登录 |
| 按番剧名找不到文章 | 先在 qBittorrent 里刷新订阅源；插件只读取 qBittorrent 已经抓到的文章 |
| 重新下载找不到老剧集 | qBittorrent 每个源只保留最近 200 篇文章，更早的无法重新添加 |

更多行为细节和限制见 [docs/DETAIL.md](docs/DETAIL.md)。

## 许可证

[MIT](../../LICENSE)
