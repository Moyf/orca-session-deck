import { test } from "node:test";
import assert from "node:assert/strict";
import { matchBotTitle } from "./bot-title-metadata.mjs";

const entry = { homeWorkspaceId: "folder:bot", parentSessionId: "provider-1" };
const record = { workspaceId: entry.homeWorkspaceId, providerId: "provider-1", sessionId: "current-1" };
const show = { kind: "chat", orcaSessionId: "orca_session_id:root-1", places: [{
  hostId: "local", worktreeId: entry.homeWorkspaceId, paneKey: "structured-agent-session-current-1:leaf",
}] };
const title = "🧩 指示灯插件开发";
const chats = [
  { id: "home", title: "Not the current chat", closed: false, home: true, lastActivityAt: 999 },
  { id: "root-1", title, closed: false },
];

test("joins provider ID to current pane to canonical Bot root without losing Unicode", () => {
  assert.deepEqual(matchBotTitle(entry, [record], show, chats), {
    titleMatch: "exact", sessionTitle: title, chatId: "root-1",
  });
});

test("unmatched current and root identities never borrow first/Home/latest title", () => {
  assert.equal(matchBotTitle(entry, [], show, chats).titleMatch, "unmatched");
  assert.equal(matchBotTitle(entry, [record], { ...show, orcaSessionId: "unknown" }, chats).titleMatch, "unmatched");
  assert.equal(matchBotTitle(entry, [{ ...record, workspaceId: "other" }], show, chats).titleMatch, "unmatched");
  assert.equal(matchBotTitle(entry, [record], show, [{ ...chats[1], closed: true }]).titleMatch, "unmatched");
});

test("duplicate provider, multiple places and duplicate canonical roots fail closed", () => {
  assert.equal(matchBotTitle(entry, [record, { ...record, sessionId: "current-2" }], show, chats).titleMatch, "ambiguous");
  assert.equal(matchBotTitle(entry, [record], { ...show, places: [...show.places, ...show.places] }, chats).titleMatch, "unmatched");
  assert.equal(matchBotTitle(entry, [record], show, [...chats, chats[1]]).titleMatch, "ambiguous");
  assert.equal(matchBotTitle(entry, [record], show, [{ ...chats[1], title: "" }]).titleMatch, "untitled");
});
