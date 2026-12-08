import { assert, test } from "orca/testing";
import { inventoryNote, inventoryView } from "./inventory-view";
import type { Snapshot } from "./protocol";

test("inventory summary separates filters, display limits, facts and readable notes", () => {
  const snapshot = { sessions: Array(105).fill({}), warnings: ["1 saved chat tabs have no workspace in the live inventory; omitted rather than guessing their owner."],
    coverage: { workspaces: 185, botRows: 13, unreadUnknown: 17 } } as Snapshot;
  const view = inventoryView(snapshot, 24, 24, 2);
  assert.equal(view.total, 105);
  assert.equal(view.filtered, 81);
  assert.equal(view.limited, 0);
  assert.deepEqual(view.notes, ["1 saved tab skipped — workspace unavailable."]);
  assert.deepEqual(view.facts.slice(0, 3), [["Inventory", "185 workspaces · 13 Bot chats"], ["Unread", "17 unknown"], ["Connections", "2 verified in this view"]]);
  assert.equal(inventoryView(snapshot, 10, 24, 2).limited, 14);
  assert.equal(inventoryNote("Source unavailable; refresh to retry."), "Source unavailable; refresh to retry.");
});
