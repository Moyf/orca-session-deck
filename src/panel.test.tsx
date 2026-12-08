import { assert, mockHost, mount, test } from "orca/testing";
import * as panel from "./panel";
import type { Snapshot } from "./protocol";

const demo: Snapshot = {
  sessions: [
    {
      id: "sample-chat",
      source: "orca",
      workspaceId: "folder:sample",
      workspace: "Sample workspace",
      hostId: "local",
      title: "Sample chat",
      provider: "codex",
      terminalId: null,
      sessionId: "sample",
      status: "waiting",
      stateChangedAt: Date.now(),
    },
  ],
  checkedAt: Date.now(),
  focusedWorkspaceId: "folder:sample",
  warnings: [],
  error: null,
};

test("shows a chat row and accurately labels a workspace-only result", async () => {
  const host = mockHost({
    requests: {
      "deck.get": () => demo,
      "deck.open": ({ id }) => {
        assert.equal(id, "sample-chat");
        return { ok: true, exact: false, message: "Select the chat in Orca." };
      },
    },
  });
  const view = await mount(panel, { host });
  try {
    assert.ok(view.find({ text: "1 waiting" }));
    await view.press({ text: "Open workspace" });
    assert.ok(view.find({ text: "Workspace only: Select the chat in Orca." }));
    await view.post("deck.changed", { ...demo, sessions: [] });
    assert.ok(view.summary().some((line) => line.includes("No matching sessions")));
    assert.deepEqual(view.errors, []);
    assert.deepEqual(view.refusals, []);
  } finally {
    await view.unmount();
  }
});
