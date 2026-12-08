import { assert, test } from "orca/testing";
import { botAvatar, labelBotSession, resolveLinks, splitLights } from "./bot-layout";
import type { Relation, Session } from "./protocol";

const row = (id: string, workspaceId: string, sessionId: string): Session => ({
  id, workspaceId, sessionId, terminalId: null, hostId: "local", title: id,
  workspace: workspaceId, source: "orca", provider: "test", stateChangedAt: 0, status: "done",
});

test("restores saved exact links when live lineage drops out and prefers current evidence", () => {
  const parent = row("a", "bot", "chat-a");
  const child = row("c", "child", "chat-c");
  const mapping = { homeWorkspaceId: "bot", parentSessionId: "chat-a", children: [{ workspaceId: "child", sessionId: "chat-c" }] };
  const live: Relation = { from: "other", to: "c", kind: "parent", label: "Live" };
  assert.deepEqual(resolveLinks([parent, child], [mapping], []).map(link => [link.from, link.to]), [["a", "c"]]);
  assert.deepEqual(resolveLinks([parent, child], [mapping], [live]), [live]);
  assert.deepEqual(resolveLinks([parent, { ...child, parentPaneKey: "missing-pane" }], [mapping]), []);
  assert.deepEqual(resolveLinks([parent, child], [mapping, mapping]), []);
  assert.deepEqual(resolveLinks([parent, child, { ...child, id: "duplicate" }], [mapping]), []);
  assert.deepEqual(resolveLinks([child], [mapping]), []);
});

test("Bot labels preserve exact Unicode titles and keep unmatched/ambiguous fallbacks distinct", () => {
  const session = row("a", "bot", "provider-a");
  const mapping = { homeWorkspaceId: "bot", parentSessionId: "provider-a", botName: "测试 Bot", children: [],
    titleMatch: "exact" as const, sessionTitle: "🧩 指示灯插件开发" };
  assert.equal(labelBotSession(session, [mapping]).title, mapping.sessionTitle);
  assert.equal(labelBotSession({ ...session, sessionId: "missing" }, [mapping]).title, "Bot · 测试 Bot (chat unmatched)");
  assert.equal(labelBotSession(session, [mapping, mapping]).title, "Bot · 测试 Bot (chat ambiguous)");
  assert.equal(labelBotSession(session, [{ ...mapping, titleMatch: "ambiguous" }]).title, "Bot · 测试 Bot (chat ambiguous)");
  assert.equal(labelBotSession(session, [{ ...mapping, botName: undefined, titleMatch: "unmatched" }]).title, "Bot · bot (chat unmatched)");
  assert.equal(labelBotSession(session, [{ ...mapping, titleMatch: "untitled" }]).title, "Bot · 测试 Bot (chat untitled)");
  assert.equal(labelBotSession({ ...session, terminalId: "terminal" }, [mapping]).title, "a");
  assert.equal(labelBotSession(row("other", "not-bot", "provider-a"), [mapping]).title, "other");
});

test("groups each Bot chat and draws only exact, unique parent-child connections", () => {
  const rows = [row("a", "bot", "chat-a"), row("b", "bot", "chat-b"), row("c", "child", "chat-c"), row("d", "unowned", "chat-c")];
  const mapping = { homeWorkspaceId: "bot", parentSessionId: "chat-b", children: [{ workspaceId: "child", sessionId: "chat-c" }] };
  const split = splitLights(rows, [mapping]);
  assert.deepEqual(split.bots.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(split.links, [{ from: "b", to: "c" }]);
  assert.deepEqual(splitLights(rows, [mapping, { ...mapping, parentSessionId: "chat-a" }]).links, []);
  assert.deepEqual(splitLights(rows, [{ ...mapping, parentSessionId: "missing" }]).links, []);
  assert.equal(botAvatar("avatar.png"), "./avatars/avatar.png");
  assert.equal(botAvatar("../outside.png"), null);
});
