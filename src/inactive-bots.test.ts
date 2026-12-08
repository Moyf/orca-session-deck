import { assert, test } from "orca/testing";
import { inactiveBotRows } from "./inactive-bots";
import { readControls } from "./light-visuals";
import type { Session, Relation } from "./protocol";

const now = 10_000_000;
const old = now - 120 * 60_000;
const bot = (id: string): Session => ({ id, source: "orca", workspaceId: "home", workspace: "home", hostId: "local", title: id, provider: "agent", sessionId: id, terminalId: null, botHome: true, botId: "b", status: "done", unread: false, stateChangedAt: old, lastMessageAt: old });
const child = { ...bot("worker"), botHome: false, botId: undefined, workspaceId: "worker" };
const edge: Relation = { from: "one", to: "worker", kind: "parent", label: "" };
const hidden = (rows: Session[], links: Relation[] = [], window = "60", current: string | null = null) => [...inactiveBotRows(rows, links, window, now, current)];

test("inactive bots use the selected window and verified identity across rows and workers", () => {
  assert.deepEqual(hidden([bot("one"), bot("two"), child], [edge]), ["one", "two"]);
  assert.deepEqual(hidden([bot("one"), { ...bot("two"), lastMessageAt: now - 1000 }, child], [edge]), []);
  assert.deepEqual(hidden([bot("one"), { ...child, lastMessageAt: now - 1000 }], [edge]), []);
  assert.deepEqual(hidden([bot("one"), child], [], "all"), []);
  assert.deepEqual(hidden([bot("one")], [], "hide"), []);
  assert.deepEqual(hidden([bot("one")], [], "180"), []);
  assert.deepEqual(hidden([bot("one")], [], "60", "one"), []);
  assert.deepEqual(hidden([bot("one"), child], [edge], "60", "worker"), []);
});
test("unknown activity and attention prevent hiding", () => {
  for (const changes of [{ lastMessageAt: null }, { unread: null }, { unread: true }, { status: "working" as const }, { status: "waiting" as const }, { status: "unknown" as const }]) {
    assert.deepEqual(hidden([{ ...bot("one"), ...changes }]), []);
    assert.deepEqual(hidden([bot("one"), { ...child, ...changes }], [edge]), []);
  }
  assert.deepEqual(hidden([bot("one"), { ...bot("two"), botId: undefined }]), []);
  assert.equal(readControls(null).hideInactiveBots, false);
  assert.equal(readControls({ hideSleepingBots: true }).hideInactiveBots, false);
  assert.equal(readControls({ hideInactiveBots: true }).hideInactiveBots, true);
});
