# Session Deck for Orca

Live session lights in Orca’s right sidebar, with a count in the status bar. Requires Windows desktop Orca 1.4.297 or newer. Orca loads the plugin from source without a build step.

## Load and use

```powershell
orca plugin install Moyf/orca-session-deck --json
```

Enable the plugin and approve the capabilities below. Click the status item to toggle the right sidebar and choose **Session Deck**, or run `orca plugin open moyf.session-deck --panel session-deck --json`.

- **Lights and counts:** see sessions the Orca Host API exposes. Yellow means working, orange means waiting, green means done, and red means failed. The status bar shows working, waiting and error counts. You can hide the status item in plugin settings without disabling the panel.
- **Click a light:** a terminal light focuses that exact terminal when Orca confirms it. A chat light requests opening its workspace; select the chat there. Session Deck does not claim exact chat navigation or mark any session read, even on a successful click. A failed or cancelled click does not acknowledge a turn or retry the action.
- **Display:** search by name; filter by state and completion window; choose Flow or Equal columns; sort by Orca’s inventory order or name. **Details** shows inventory warnings, including partial counts.
- **Coverage:** the Host API does not expose the entire saved Bot/chat inventory, active chat tab, per-turn unread marks, message/creation timestamps, or verified Bot-to-worker connections. This version does not infer those values. Unread is unknown, so lights do not flash or dim based on a guessed read state.

## Permissions and privacy

| Grant | Use |
|---|---|
| `trusted-worker` | Refresh published workspace and agent status and update the status bar. |
| `workspace:read` | List workspaces, read the current workspace, and receive workspace events. |
| `agent:read` | List agent sessions and receive agent status events. |
| `workspace:write` | Focus a terminal or open a workspace only after an explicit click. |
| `settings:own` | Read the plugin’s status bar visibility preference. |

This version uses only Orca’s published Host API. It does not read Orca profile files, its private runtime credentials, or its local session database; it does not read message content, send input, or write read/unread marks. Display preferences are kept in the panel’s local storage. There is no telemetry.

Exact chat focus needs a supported API. See Orca’s open requests for [structured chat focus](https://github.com/stablyai/orca/issues/57775) and [Bot/chat context](https://github.com/stablyai/orca/issues/60887).

## Development

```powershell
orca plugin types . --json
tsc -p . --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

Run `node scripts/dots-smoke.cjs` with Playwright and esbuild to exercise the panel in Chromium using synthetic data. You can point `DECK_TEST_PLAYWRIGHT` and `DECK_TEST_ESBUILD` at existing installs, and `DECK_TEST_CHROMIUM` at Chromium. Licensed under [MIT](LICENSE).
