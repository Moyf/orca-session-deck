# Session Deck for Orca

[简体中文](README.zh-CN.md) · [Orca plugin directory](https://orca.dev/plugins/moyf/orca-session-deck) · [Session Deck Plus](https://github.com/Moyf/orca-session-deck-plus)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Orca 1.4.300+](https://img.shields.io/badge/Orca-1.4.300%2B-4169e1)](https://orca.dev/plugins/moyf/orca-session-deck) [![GitHub release](https://img.shields.io/github/v/release/Moyf/orca-session-deck)](https://github.com/Moyf/orca-session-deck/releases)

![Session Deck cover with a simulated Bot directory and session lights](assets/cover.png)

![Bot directory and session lights with simulated data](assets/banner.png)

![Compact panel showing Bot initials and simulated session lights](assets/sessions.png)

Live session lights in Orca’s right sidebar, with a count in the status bar. Requires Windows desktop Orca 1.4.300 or newer. Orca loads the plugin from source without a build step.

## Load and use

```powershell
orca plugin install Moyf/orca-session-deck --json
```

Enable the plugin and approve the capabilities below. Click the status item to toggle the right sidebar and choose **Session Deck**, or run `orca plugin open moyf.session-deck --panel session-deck --json`.

- **Lights and counts:** see sessions the Orca Host API exposes. Yellow means working, orange means waiting, green means done, and red means failed. The status bar shows working, waiting and error counts. You can hide the status item in plugin settings without disabling the panel.
- **Needs review:** A green light breathes when Session Deck observes a working or waiting session finish. This is a local reminder, not Orca’s unread status. Following a light to a confirmed exact session acknowledges it; merely opening a workspace does not. Reminders live in memory while this worker is running; already finished sessions do not start blinking when the plugin opens.
- **Click a light:** a terminal light focuses that exact terminal when Orca confirms it. A chat light requests opening its workspace; select the chat there. Session Deck does not claim exact chat navigation or mark any session read, even on a successful click. A failed or cancelled click does not acknowledge a turn or retry the action.
- **Display:** search by name; filter by state and completion window; choose Flow or Equal columns; sort by Orca’s inventory order or name. **Last message** and **Creation time** are available when the corresponding timestamp can be matched to a local Host chat; unknown values sort last. **Details** shows inventory warnings, including partial counts.
- **Local chat lights:** Host rows remain the source of live status, failure outcomes and observed-turn reminders. A CLI title is used only when the full chat and workspace identities match exactly and uniquely; otherwise the Host title remains. The CLI's known-agent list alone does not establish that a chat is visible or open. Clicking a chat opens its workspace, not a confirmed specific tab.
- **CLI working-chat mode:** the default for a new setting is CLI. Existing explicit source choices are preserved; choose Host in settings to see its lights. CLI mode displays local chats reported as working by `agent list`, using their CLI titles, alongside Host terminal lights and the Bot directory. A uniquely matched task title from `worktree ps` is supplementary in the tooltip. The reported chat state does not prove that a tab is open or visible; completed and waiting Host chats remain available in Host mode. An unavailable or truncated CLI chat list falls back to Host with a warning.
- **Reopening the panel:** while the worker remains running, its last complete successful snapshot appears during a quiet refresh. An authoritative empty result clears it; an incomplete empty result or failure retains the last display with a warning. Actions revalidate against current inventory. Restarting the worker clears this in-memory cache.
- **Bot sessions:** activate a local Bot's badge or name to request opening its uniquely verified, open Home chat. A missing or ambiguous Home is unavailable. These are directory entries, not live status lights, and a request does not confirm which tab is selected or imply who started a worker.
- **Coverage:** the Host API does not expose the entire saved Bot/chat inventory, active chat tab, per-turn unread marks, or verified Bot-to-worker connections. This version does not infer those values. Unread is unknown, so lights do not flash or dim based on a guessed read state.

## Choose an edition

The directory edition uses the published Host API for inventory and navigation: a chat light opens its workspace, where you select the chat. [Session Deck Plus](https://github.com/Moyf/orca-session-deck-plus) is a separately maintained manual-install edition for people who want locally resolved custom titles and Bot chat focus requests when identity can be verified. It does not claim the target tab is selected merely because Orca accepted a request; the review reminder remains until manually acknowledged.

The two editions have separate plugin IDs and releases. Install the directory edition from [its Orca page](https://orca.dev/plugins/moyf/orca-session-deck); install the Plus prerelease after reviewing its [source and instructions](https://github.com/Moyf/orca-session-deck-plus):

```powershell
orca plugin install Moyf/orca-session-deck-plus@v0.1.0
```

Enable only one if you prefer a single sidebar and status item. Plus is not submitted to the plugin directory.

## Permissions and privacy

| Grant | Use |
|---|---|
| `trusted-worker` | Refresh published workspace and agent status and update the status bar. |
| `workspace:read` | List workspaces, read the current workspace, and receive workspace events. |
| `agent:read` | List agent sessions and receive agent status events. |
| `workspace:write` | Focus a terminal or open a workspace only after an explicit click. |
| `settings:own` | Read and write the plugin's own session source and status bar preferences. |

Inventory, status and navigation use Orca’s published Host API. The plugin does not look up Orca’s private runtime credentials, connect to its private transport, send input, or write read/unread marks. Display preferences are kept in the panel’s local storage. There is no telemetry.

The trusted worker runs with the local user's OS permissions; the declared capabilities are not a filesystem sandbox. The local CLI and read-only timestamp accesses below are additional to the Host API grants.

**Narrow, read-only timestamp exception:** for **Last message** and **Creation time**, the worker opens the local Orca `agent-session-domain.db` in SQLite read-only mode, using the profile directory provided by Orca to the worker. It resolves timestamps for local chats already listed by the Host API; it does not export message content or query remote chats, and it does not transmit results. If the profile, database, schema or identity cannot be verified, those timestamps remain unavailable. This follows [the directory reviewer’s timestamp exception](https://github.com/Moyf/orca-session-deck/issues/1#issuecomment-7521137022); the lookup will migrate to the published Host API once it exposes these timestamps.

**Local Bot directory:** the worker invokes fixed local `agent list` and `bot list` commands without a shell. A user click reads only that Bot's chats to verify its unique open Home before requesting `bot chats open`. It locates the CLI only from the running Windows Orca installation and uses Orca's supplied profile; otherwise the directory is unavailable. It limits results and execution time, coalesces refreshes and backs off on failure. Orca's chat response includes last-asked and last-said text; the worker parses it at the execution boundary and does not log or store message text. This directory does not expose live status, confirmed exact navigation, avatars or verified worker connections. See [CLI path request](https://github.com/stablyai/orca/issues/57124) and [Bot/chat context](https://github.com/stablyai/orca/issues/60887).

CLI working-chat mode also invokes fixed local `worktree ps` and `worktree list` without a shell. The former response may contain prompt and reply text; the worker parses it at the boundary, retains only the fields needed for unique local identity and task-title matching, and does not log or store the message text. The latter maps raw worktree IDs to the Host's public workspace identity; an unavailable, incomplete or ambiguous mapping is not guessed. Optional task titles are cached briefly and omitted for the current refresh if their read is slow or incomplete; a later refresh can use a completed read. When no working CLI chat matches but Host chat rows exist, Host lights remain visible with an explanation.

## Development

```powershell
orca plugin types . --json
tsc -p . --noEmit
orca plugin validate . --json
orca plugin test . --json
node --test tests/timestamps.test.cjs
orca plugin check . --json
```

Run `node scripts/dots-smoke.cjs` with Playwright and esbuild to exercise the panel in Chromium using synthetic data. You can point `DECK_TEST_PLAYWRIGHT` and `DECK_TEST_ESBUILD` at existing installs, and `DECK_TEST_CHROMIUM` at Chromium. Licensed under [MIT](LICENSE).

## Maintaining the two editions

This repository is the directory edition. Its static entry point, `src/worker.ts`, selects the directory adapter at build/source-review time; there is no edition switch, remote loader or dependency on the manual-install edition. Published Host API data is supplemented by the documented local timestamp lookup and fixed local CLI calls for agent and Bot listings. An explicit Bot chat button can request the documented local Bot chat open command after revalidation. Changes to the directory edition still require catalog review.

The panel, model, request protocol, status bar, refresh queue, and navigation cancellation rules are shared as **plain source**, listed in `shared-core.json`. An independently installed edition pins a full Git commit and vendors those files at their original paths (and the license). The optional `directoryAdapterFiles` list lets it reuse the directory edition’s supported inventory and navigation instead of copying that logic by hand. Updating these files in the downstream edition means changing the pin and regenerating the vendor copy, not maintaining two copies by hand.

Adapter implementations return inventory, open a verified row, and optionally report the active row. Opening a workspace is **not** exact chat focus. The host worker revalidates before opening and refuses missing, offline, cancelled and superseded targets. No adapter grants new permissions to the shared UI. To verify the committed directory payload and capability list, run `node --test tests/directory-boundary.test.cjs` from repository root; CI also tests deliberately contaminated payloads.
