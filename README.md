# dsh-plugins

[DeepSeek Harness](https://github.com/deepseek-ai)（DSH）插件合集。一个目录一个插件，以本地 `link:` 依赖挂进 DSH profile，多台机器通过 git 同步。

## 插件

| 插件 | 说明 |
| --- | --- |
| [`qbittorrent-rss`](plugins/qbittorrent-rss/README.md) | 左侧栏页面 + Agent 工具：管理 qBittorrent RSS 订阅与规则，ACG Secrets 新番表（MySQL），链接存档与重新下载，Sonarr 自动导入联动 |

## 在一台机器上安装

```bash
# 1. 克隆（路径可自定，下文以 ~/Developer/Deepseek 为例）
git clone git@github.com:<you>/dsh-plugins.git ~/Developer/Deepseek/dsh-plugins
cd ~/Developer/Deepseek/dsh-plugins
git config core.hooksPath .githooks        # 启用提交门禁

# 2. 安装插件自己的依赖（目前 qbittorrent-rss 需要 mysql2）
cd plugins/qbittorrent-rss
npm install

# 3. 退出 DSH 桌面版，然后把插件链接进 profile（desktop 为桌面版 profile）
cd ~/.dsh/profiles/desktop
pnpm add @local/qbittorrent-rss@link:$HOME/Developer/Deepseek/dsh-plugins/plugins/qbittorrent-rss
```

插件的 MySQL 连接串与 Sonarr 访问信息放在环境变量（或仓库根目录 `.env`，已被忽略），见 [`.env.example`](.env.example)。

再在 `package.json` 的 `dsh.profile.bundles` 数组里加入 `"@local/qbittorrent-rss"`。

## 本机配置（不进仓库）

插件自带的 `cordis.patch.yml` 只有占位地址。真实地址写到本机 profile 的补丁层
`~/.dsh/profiles/<profile>/cordis.patch.yml`：

```yaml
- id: qbittorrent-rss
  name: '@local/qbittorrent-rss'
  config:
    baseUrl: 'http://<qbittorrent-host>:<port>'
    requestTimeoutMs: 12000
```

Web UI 账号密码在插件页面里登录保存，存进 DSH 凭据库，不落配置文件。
地址回退顺序：profile 配置 → 环境变量 `QBT_BASE_URL`（见 `.env.example`）→ `http://localhost:8080`。

改完重启 DSH，或在 **设置 → 插件** 里关闭再打开该插件。

## 同步

- 插件代码：`git pull` 即生效（`link:` 直接指向工作区），重启 DSH 或重载插件。
- 每台机器各自维护 profile 里的地址覆盖；`~/.dsh/.credentials.yaml` 不要同步。

## 门禁

| 层 | 内容 |
| --- | --- |
| `AGENTS.md` / `CLAUDE.md` | AI 代理在本仓库的硬性规则：不提交内网地址、账号、密钥、个人路径 |
| `.githooks/pre-commit` | 对暂存文件运行 `scripts/check.sh --staged` |
| `scripts/check.sh` | 每个插件必须有 `README.md`；内网 IP / 家目录路径 / 邮箱 / 硬编码凭据扫描，gitleaks（已安装时），JS 语法、JSON、`package.json` 必填字段 |
| `.github/workflows/gate.yml` | CI：gitleaks 扫全部历史 + `scripts/check.sh` |

本地手动检查：`scripts/check.sh`。建议 `brew install gitleaks` 获得完整规则。
确属误报的单行可在行尾加注释 `gate:allow` 并写明原因。

## 新增插件

按 `AGENTS.md` 的目录结构建 `plugins/<name>/`，包名用 `@local/<name>`，必须附带 `README.md`（用途、前置条件、安装、配置、使用），并在上表登记。欢迎 PR。

## 许可证

[MIT](LICENSE)
