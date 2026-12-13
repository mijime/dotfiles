# dotfiles

Minimal [chezmoi](https://www.chezmoi.io)-managed dotfiles for my Omarchy machines.

Principle: manage only files that differ from Omarchy defaults
(`/usr/share/omarchy/config/`). Anything stock or package-provided stays out.

## What's managed

| Area | Files |
|------|-------|
| OpenCode | `opencode.json` (templated homeDir), `cli.json`, `plugins/dsh-task.ts`, `scripts/sync-free-agents.mjs` (node) + weekly timer units, `opencode-serve.service` |
| Omarchy shell | `omarchy/shell.json` (bar layout: Tokyo clock, weather, tailscale, agents widgets; idle settings) |
| Global mise | `~/.config/mise/config.toml`: `chezmoi` + `npm:@opencode/browse` (lazy, auto-update) |

## Tooling (mise)

- The global mise config (`~/.config/mise/config.toml`, managed by this repo)
  declares `chezmoi` and `npm:@opencode/browse` (lazy, auto-update,
  low-download approval). The OpenCode MCP entry points at the mise shim
  `~/.local/share/mise/shims/browse`, which resolves from any directory.
- OpenCode CLI, gh, node, uv and the other agent CLIs come from Omarchy's
  mise catalog (`/etc/mise/conf.d/omarchy-tools.toml`): lazy installs with
  `minimum_release_age = "0s"` and `auto_update`.
- No bun. npm-backed tools use the default npm backend on node.

## Subagent catalog

`scripts/sync-free-agents.mjs` regenerates `~/.config/opencode/agents/` from the
provider model catalogs, running on node from the Omarchy mise catalog (no npm
dependencies):

- opencode-go: free models + contributor models
- opencode (Zen): alpha and beta models
- when the same model exists in several versions, only the newest is kept

Runs weekly (Mon 09:00) via `opencode-sync-free-agents.timer`.

## Skills

OpenCode auto-discovers `~/.config/opencode/skills/` and `~/.agents/skills/`;
no config line is needed for those. Optional channel for installing third-party
skills with a lockfile: `apm` (microsoft/apm, available in the mise registry)
via `mise x apm -- apm install -g --target opencode`.

## Setup (new machine)

```sh
mise use -g chezmoi
chezmoi init --apply https://github.com/mijime/dotfiles.git
cd "$(chezmoi source-path)" && mise run bootstrap
```

`mise run bootstrap` provisions the machine: installs the `browse` CLI and
registers it (pairs the Chrome extension), enables the weekly agent-sync
timer, and regenerates the agent catalog.

The source lives in chezmoi's default location, `~/.local/share/chezmoi`
(`chezmoi source-path` prints it); no `chezmoi.toml` override is needed. A
different location works too if you set `sourceDir` yourself.

## Manual setup (deliberately NOT in the repo)

- `~/.config/opencode/server.env` — secrets for `opencode-serve`
- `browse` extension pairing: if `mise run bootstrap` could not finish
  pairing the Chrome extension, `browse pair` prints a one-time code
- `~/.config/systemd/user/opencode-serve.service.d/override.conf` —
  machine-specific bind address, e.g.
  `ExecStart=%h/.local/share/mise/shims/opencode serve --hostname <tailscale-ip> --port 4096`
- Auth: `opencode auth login`, `gh auth login`, SSH keys
- `~/.config/hypr/monitors.lua` — per-machine display layout

## Not managed (deliberately)

- Anything identical to Omarchy defaults: `foot.ini`, `lazygit`,
  `hyprland.lua`, `hyprsunset.conf`, `.luarc.json`, menu jsonc, etc.
- Package-provided hooks: `setup-agent.hook` (omarchy first-run),
  `theme-set.d/10-owe-sync` (owe package)
- Generated files: `opencode/agents/` (output of `sync-free-agents.sh`),
  themes via `omarchy theme set`
- Runtime-churned files: `btop.conf`
- Machine-local: `hypr/monitors.lua`, the serve drop-in above

## History note

The repository history was reset in Nov 2026 when the scope was narrowed to
the minimal set above. Older commits are not related to this layout.
