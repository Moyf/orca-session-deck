# Session Deck for Orca

Live session lights in Orca's right sidebar, with a count in the status bar. Standalone local plugin for Windows Orca 1.4.297 or newer; Orca loads it without a build step.

![Session Deck cover with an example sidebar](assets/cover.png)

## Load and use

```powershell
orca plugin install Moyf/orca-session-deck --json
```

On first load, Orca asks the owner to approve a trusted worker and the capabilities below. Once enabled, click the status item to toggle the right sidebar and choose **Session Deck**, or run `orca plugin open moyf.session-deck --panel session-deck --json`.

The status bar shows working and waiting counts, plus errors when present. To hide it, turn off **Show status bar item** in Session Deck's plugin settings. The sidebar still works.

- Each session gets a colored light, with its name shown by default. Yellow breathes while working; orange means waiting, green means done, red means failed. Completed unread lights breathe green at 1.2 seconds; read lights and labels stay steady at 75% opacity. Unknown unread state stays neutral (no guessed flashing or dimming). Hover or keyboard focus shows details.
- Clicking a terminal light focuses that exact terminal. A chat light waits for actual workspace selection (not merely request delivery), revalidates its exact stable tab, activates it once and requires two consecutive exact workspace/tab readbacks, including same-workspace navigation; Bot chats use the official Bot opener with canonical-root/current-pane checks. A newer light click cancels the older request, and changed workspace/tab selection cancels confirmation rather than pulling focus back. Missing, remote or ambiguous targets fail explicitly rather than reporting workspace activation as success. Only confirmed exact selection acknowledges that pane's displayed turn; failed or cancelled activation never clears unread. Refresh/startup never navigate or submit agent input.
- A worker reuses the original desktop Deck's authenticated local transport to reconcile `worktree.ps` (up to 10,000 workspaces), `session.tabs.listAll`, dispatch-parent contexts and authoritative activity marks on startup, refresh, workspace changes and every 30 seconds. Stable pane/tab IDs avoid provider-ID omissions. Titles prefer the exact tab's custom Unicode title. The panel shows up to 150 filtered rows; its status explains visible/total counts, filters, unmatched saved tabs and unknown unread states separately. Coverage is open/observed local sessions, not every historical or saved Bot roster conversation.
- Open the sidebar gear to change filters and layout. **Show names** and **Show connections** default on. **Flow** keeps short labels compact; **Equal columns** gives each session the same width. The current session is underlined with names on and has a soft-red marker above its light with names off. The sidebar remembers your choices; search stays visible and is transient. **Time range** defaults to 1 hour, while Bot-home rows remain available outside that window.
- **Sort by** remembers its selection and sorts Bot and regular sessions separately. **Default** keeps the initial Orca inventory order and appends newly displayed sessions. **Last message** and **Creation time** put newer chats first, with unavailable timestamps last. **Name A–Z** uses the displayed label. Time-based sorting reads only timestamp fields from the local Orca journal, without retrieving message text.
- Under **Filters**, **Hide inactive bots** uses the selected **Time range** window and verified chat message timestamps plus verified dispatch-linked worker activity. It keeps running, waiting, unread, selected and unknown sessions visible; All and Hidden disable time-based Bot hiding. This covers observed local sessions, not complete Bot history. Independently hide paused Bots or inactive worker workspaces. These settings are off by default and remembered locally. Inactivity is a conservative host-workspace check, not Orca sidebar Hide sleeping bots: Orca also considers Bot and worker activity, unread and items needing attention. Completing a session alone does not hide it.
- The fixed footer shows visible/total sessions and filter exclusions. **Details** opens upward to show inventory coverage, unknown unread counts, verified connections and skipped-source notes. Loading, empty results, navigation feedback and failures remain separate from diagnostic details.

## Permissions and portability

| Grant | Use in this plugin |
|---|---|
| `trusted-worker` | Reconcile session metadata, use the vendored authenticated local Orca transport for desktop parity, and update the status bar. Orca runs the separate Node process with the host user's machine access. |
| `workspace:read` | Read workspace inventory, including metadata and status; follow focus and workspace changes. |
| `agent:read` | Read the host's agent inventory and listen for agent status changes. |
| `workspace:write` | Focus an exact terminal through the supported host API. Chat selection uses the trusted worker's local authenticated transport on explicit user action. The status-item click uses the declarative right-sidebar toggle. |
| `settings:own` | Read the plugin's status bar visibility preference. |

The official plugin host API alone omits native titles, per-session unread, exact native-tab activation and some sessions without provider IDs. The owner-requested parity path therefore reuses the original Deck's vendored local RPC transport within the already-approved trusted worker. It is Windows/local only, runtime-fenced, never weakens transport authorization, never sends conversation input, and does not read transcripts, inspect conversation bodies, force OS foreground or modify the original Deck. Live data stays in memory; only the optional Git-ignored Bot avatar/layout cache and local control preferences persist. Internal local RPCs are version-sensitive; failures are shown rather than silently falling back to a different chat. Read/unread is taken from an explicit verdict or host current-turn read/manual-unread marks; absent evidence is Unknown.

### Bot lights and connections

The upper section shows one light per matching Bot-home session, including completed ones outside the usual completion window. Marketplace installs show status circles without custom Bot avatars. For optional local avatar images, load a checkout as a development folder with `orca plugin dev load . --json`, then run `./scripts/sync-bots.ps1` (PowerShell 7 and Node 22.13+). It copies local Bot avatar files and writes a Git-ignored identity/display mapping. The panel itself does not run the helper or read Orca's profile.

The helper's compatibility label path verifies the Bot's ID/name using local `bot.json` and the live roster, then uniquely resolves provider/current/root identity metadata before copying a title. The main runtime now obtains exact Unicode titles directly from unique live chat tabs and does not need that compatibility join for normal rows. Missing/ambiguous compatibility matches retain explicitly marked Bot/workspace fallbacks; no first/Home/latest title is selected. Refresh the helper after avatar or Bot membership changes; live titles and dispatch edges reconcile automatically.

Connections use runtime-authoritative dispatch `parentPaneKey` joined to a unique local pane at both ends, never workspace siblings or row order. The live path verifies exact creating-session edges, including Bot-to-worker relations; missing, remote or ambiguous parents draw none. Pointer hover and keyboard focus highlight incident edges from either endpoint. When a child session highlights its Bot, that Bot's other visible connections are shown as faint, solid green lines without animation.

Canonical Home chats show their verified owning Bot name in **bold**; other chat titles retain normal weight. This uses the unique Bot roster/home workspace, explicit open `bots.chats` Home flag, canonical root and exact current pane, never the string “Home” or a localized title. A regular/custom chat named Home is unchanged. The actual chat title remains in hover details and search.

## Development

```powershell
orca plugin types . --json
tsc -p . --noEmit
orca plugin validate . --json
orca plugin test . --json
node --test scripts/bot-title-metadata.test.mjs
node --test src/local-runtime.test.mjs
orca plugin check . --json
```

For real Chromium fixture QA, install Playwright and esbuild as development tooling (or set `DECK_TEST_PLAYWRIGHT` / `DECK_TEST_ESBUILD` to existing local module paths), then run `node scripts/dots-smoke.cjs`. This exercises the real HTML panel source with synthetic sessions, not live conversations. `tsc` is a development-only check. Licensed under [MIT](LICENSE).
