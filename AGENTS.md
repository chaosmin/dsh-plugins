# AGENTS.md — rules for AI agents working in this repository

This repository holds DeepSeek Harness (DSH) plugins. It is public (MIT). Every
change you make must pass the gate below before you commit.

## Hard rules (gate)

1. **No private data in the repo.** Never commit:
   - LAN / private IP addresses (10.x, 172.16–31.x, 192.168.x), hostnames of
     personal devices, real ports of home services;
   - user names, passwords, tokens, API keys, cookies, session ids;
   - absolute home paths (`/Users/<name>/…`, `/home/<name>/…`) or e-mail addresses.
2. **Where real values go instead:**
   - Addresses and other per-machine settings → the user's DSH profile patch
     `~/.dsh/profiles/<profile>/cordis.patch.yml` (id-targeted config override).
   - Secrets → the DSH credential store (`ctx.get('credentials')`), never config.
   - Optional fallback → environment variable documented in `.env.example`.
   - In code, docs and shipped `cordis.patch.yml`, use placeholders such as
     `http://localhost:8080` or `http://<qbittorrent-host>:<port>`.
3. **Run `scripts/check.sh` and make it pass** before every commit. The
   pre-commit hook runs it on staged files; CI runs it plus gitleaks on full
   history. Do not bypass it (`--no-verify`) and do not weaken the patterns to
   make a finding go away. A genuine false positive may carry a trailing
   `gate:allow` comment on that single line, with a reason.
4. **Do not edit files outside this repository** (for example the user's DSH
   profile) unless the user asks for it.

## Layout

```
plugins/<name>/
  README.md           # REQUIRED: purpose, prerequisites, install, config, usage, FAQ
  package.json        # name @local/<name>, exports, "dsh" block (bundle patch, client)
  index.js            # host half: connectors, routes, agent tools
  client.js           # browser half (optional)
  cordis.patch.yml    # shipped row with placeholder config only
  locale/*.json
  docs/DETAIL.md      # behaviour, configuration, limitations
```

New plugin: copy the structure above, keep the package name `@local/<name>`,
write its `README.md` (follow `plugins/qbittorrent-rss/README.md`), and add a
row to the plugin table in the root `README.md`. Update the plugin README in the
same commit whenever behaviour, config or tool actions change.

## Conventions

- Plain ESM JavaScript, no build step; `node --check` must pass.
- Keep host and client logic in one implementation shared by page and agent tool.
- Commit messages: Conventional Commits (`feat(qbittorrent-rss): …`).
