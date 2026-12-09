# Changelog

## [0.1.8] — 2026-12-09

- Preserve Host session lights and enrich titles only with an exact, unique CLI identity.
- Add an optional CLI working-chat light source with chat titles, uniquely matched supplementary task titles, Host terminal lights and a Host fallback.
- Restore the last complete in-memory snapshot on reopen; clear it on a confirmed empty inventory.
- Default the new source setting to CLI, preserving explicit settings; retain Host mode and terminal lights with warnings on fallback.
- Open a uniquely verified Bot Home on click; remove the Bot chat list and review controls. Ordinary chat clicks request the workspace only.

## [0.1.7] — 2026-12-09

- Add a Windows local read-only Bot/chat directory using fixed public Orca CLI commands, with neutral initial badges and expandable Home and chat titles. Bot live status, avatars, exact navigation and ownership connections are unavailable.
- Update the cover, screenshots and bilingual README using a real panel with simulated data.

## [0.1.6] — 2026-12-09

- Add directory cover and screenshots with illustrative session data, bilingual documentation, and links explaining the independent Plus edition.

- Split the shared panel and worker from the catalog adapter. Git-tree isolation checks preserve the plugin ID and capability grants.
- A newly completed, uniquely matched turn observed while the worker is running can breathe green as a Session Deck reminder. Mark that specific turn reviewed explicitly, or focus its exact session; a workspace-only request never acknowledges it.

## [0.1.5] — 2026-12-09

- Restore Last message and Creation time sorting for verifiably matched local chats through the reviewer-approved read-only timestamp lookup. No private runtime transport, conversation content, or read/unread mutation.

## [0.1.4] — 2026-12-09

- Use only the published Orca Host API. Remove the private runtime, vendored transport, local session database lookup and private Bot helper scripts.
- Keep live lights, status-bar counts, search and layout. Focus terminal sessions exactly when Orca confirms; for chats, open the workspace without claiming exact tab activation or marking a turn read.
- Hide controls that require unavailable Bot metadata, unread marks or journal timestamps. Keep the Display and Filters groups and the completion time window.

## [0.1.3] — 2026-12-08

### Fixed
- Wait for Orca to select a workspace before activating its chat tab. Confirm the exact tab before marking it read, and let a newer click supersede an older one.

### Added
- Add default, last message, creation time and name sorting within each session group.
- Group the optional sleeping Bot, paused Bot and sleeping worker filters under Bot filters.
- Add a remembered Layout preference: Flow is the default, with shorter labels keeping their natural width and long labels leaving room for a second session; Equal columns is available as an alternative.

### Changed
- Highlight a Bot's other connected sessions with subtle, solid green links without flow animation.
- Move sidebar controls behind a settings gear and keep the inventory summary at the bottom, with Details opening upward.
- Mark the active session with a soft-red triangle centered above its light when names are hidden.
- Label the completed-session time filter **Completed in**.

## [0.1.2] — 2026-12-08

- Underlined the currently selected session's name and added a centered dot when names are hidden.
- Restored previously verified Bot links when Orca omits live parent metadata and both session identities still match.

## [0.1.1] — 2026-12-08

- Removed completed counts from the status bar and added a default-on visibility setting under the plugin's settings.

## [0.1.0] — 2026-12-08

### Fixed
- Replaced the dense inventory footer paragraph with a compact visible/total/filter summary and collapsed structured details for coverage, unread evidence, connections and readable inventory notes; errors remain visible separately.
- Display verified owning Bot names in bold only for canonical Home-chat roots, preserving regular/custom chat titles (including chats named Home) in normal weight.
- Reconcile Bot avatar images after late layout arrival and manual refresh, instead of permanently skipping them when the session lamp renders first; preserve existing lamp elements and test both loading orders.
- Resolve Bot-light titles using a unique provider/current-pane/canonical-root metadata join during explicit local sync; preserve Unicode custom titles and use visibly marked verified Bot/workspace fallbacks for unmatched, ambiguous or untitled chats.
- Added title-join and displayed-label regressions without changing lamp/avatar rendering, navigation or plugin permissions.
- Reused the original Deck's authenticated local transport for complete open/observed local pane inventory, exact Unicode tab titles and verified same-workspace native/Bot tab activation; removed the avoidable 100-workspace/provider-ID gaps and replaced generic partial warnings with specific counts/scope.
- Added runtime-verified dispatch-parent curves with a default-on persisted connections control, both-endpoint pointer/keyboard highlight, and explicit relation labels.
- Restored completed-unread breathing and steady 75%-opacity read lights from authoritative turn marks; unknown stays explicit and failed navigation never acknowledges a turn.

### Added

- Added an Orca-native Session Deck panel, status-bar counts, and action feedback.
- Ported status normalization and completion windows to a pure TypeScript model.
- Added exact terminal focus and exact chat activation via verified tab and workspace identities.
- Added event updates, inventory reconciliation and offline panel/worker tests.
- Restored colored session lights with names on by default and added an upper Bot avatar strip. Verified parent-child links rest as dashed lines and highlight with a flow on hover or keyboard focus.
