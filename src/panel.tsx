import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  Heading,
  Input,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Stack,
  Switch,
  Text,
  type PanelContext,
} from "orca";
import type { Snapshot, Status } from "./protocol";
import { counts, visibleSessions } from "./model";

const snapshot = atom<Snapshot | null>(null);
const error = atom("");
const feedback = atom("");
const busy = atom("");
const filter = atom("deck-filter", "all", { persist: "plugin" });
const completed = atom("deck-completed", "60", { persist: "plugin" });
const focused = atom("deck-focused", false, { persist: "plugin" });
const query = atom("deck-query", "");
const tones: Record<Status, "accent" | "warning" | "success" | "danger" | "neutral"> = {
  working: "accent",
  waiting: "warning",
  done: "success",
  error: "danger",
  idle: "neutral",
  offline: "neutral",
  unknown: "neutral",
};
const priority: Record<Status, number> = {
  waiting: 0,
  working: 1,
  error: 2,
  done: 3,
  idle: 4,
  unknown: 5,
  offline: 6,
};
const windows = [
  { value: "hide", label: "Hide completed" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "180", label: "3 hours" },
  { value: "360", label: "6 hours" },
  { value: "today", label: "Today" },
  { value: "4320", label: "3 days" },
  { value: "all", label: "All" },
];
const unavailable = "Worker unavailable. Check Session Deck approval in Settings → Plugins.";

async function refresh() {
  try {
    set(snapshot, await plugin.request("deck.get", { refresh: true }));
    set(error, "");
  } catch {
    set(error, unavailable);
  }
}
async function open(id: string) {
  if (read(busy)) return;
  set(busy, id);
  set(feedback, "Opening…");
  try {
    const result = await plugin.request("deck.open", { id });
    const prefix = !result.ok
      ? "Not confirmed"
      : result.exact
        ? "Exact terminal"
        : "Workspace only";
    set(feedback, `${prefix}: ${result.message}`);
  } catch {
    set(feedback, "Navigation request failed; it was not automatically repeated.");
  } finally {
    set(busy, "");
  }
}
export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(
    plugin.on("deck.changed", (value) => {
      if (!ctx.signal.aborted) {
        set(snapshot, value);
        set(error, "");
      }
    }),
  );
  void plugin
    .request("deck.get", {}, { signal: ctx.signal })
    .then((value) => {
      if (!ctx.signal.aborted) set(snapshot, value);
    })
    .catch(() => {
      if (!ctx.signal.aborted) set(error, unavailable);
    });
}
export default function Panel() {
  const value = read(snapshot);
  const totals = counts(value?.sessions || []);
  const text = read(query).toLowerCase().trim();
  const rows = visibleSessions(value?.sessions || [], read(filter), read(completed), Date.now())
    .filter((row) => !read(focused) || row.workspaceId === value?.focusedWorkspaceId)
    .filter((row) => `${row.title} ${row.workspace} ${row.provider}`.toLowerCase().includes(text))
    .sort((a, b) => priority[a.status] - priority[b.status] || b.stateChangedAt - a.stateChangedAt);
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Session Deck</Heading>
        <Button icon="refresh" variant="ghost" onPress={refresh}>
          Refresh
        </Button>
      </Row>
      <Row wrap>
        <Badge tone="accent">{totals.working} working</Badge>
        <Badge tone="warning">{totals.waiting} waiting</Badge>
        <Badge tone="success">{totals.done} done</Badge>
        {totals.error > 0 ? <Badge tone="danger">{totals.error} error</Badge> : null}
      </Row>
      <Text muted size="xs">
        Orca reports these states. For chats, open the workspace and select the exact chat in Orca.
      </Text>
      <Input
        label="Find sessions"
        type="search"
        value={read(query)}
        onChange={(text) => set(query, text)}
      />
      <Row wrap>
        <Select
          label="State"
          value={read(filter)}
          options={["all", "working", "waiting", "done", "error", "idle", "unknown", "offline"].map(
            (value) => ({ value, label: value }),
          )}
          onChange={(value) => set(filter, value)}
        />
        <Select
          label="Completed window"
          value={read(completed)}
          options={windows}
          onChange={(value) => set(completed, value)}
        />
      </Row>
      <Switch
        label="Focused workspace only"
        checked={read(focused)}
        onChange={(value) => set(focused, value)}
      />
      {read(error) || value?.error ? (
        <Callout tone="danger">{read(error) || value?.error}</Callout>
      ) : null}
      {value?.warnings.map((warning) => (
        <Callout tone="warning">{warning}</Callout>
      ))}
      {read(feedback) ? <Callout>{read(feedback)}</Callout> : null}
      {!value ? (
        !read(error) && <Text>Loading sessions…</Text>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No matching sessions"
          description="Refresh or adjust the filters. Bot visibility depends on Orca's plugin inventory."
        />
      ) : (
        rows.slice(0, 150).map((row) => (
          <Card title={row.title} description={`${row.workspace} · ${row.provider}`}>
            <Row justify="between">
              <Badge tone={tones[row.status]}>{row.status}</Badge>
              {row.stateChangedAt > 0 ? (
                <RelativeTime at={row.stateChangedAt} muted />
              ) : (
                <Text muted>Time unknown</Text>
              )}
            </Row>
            <Button
              icon={row.terminalId ? "terminal" : "folder"}
              disabled={Boolean(read(busy)) || row.status === "offline"}
              onPress={() => open(row.id)}
            >
              {read(busy) === row.id
                ? "Opening…"
                : row.terminalId
                  ? "Focus terminal"
                  : "Open workspace"}
            </Button>
          </Card>
        ))
      )}
      {rows.length > 150 ? (
        <Callout tone="warning">
          Showing 150 sessions. Narrow the filter to find the others.
        </Callout>
      ) : null}
      {value?.checkedAt ? (
        <Text muted size="xs">
          Reconciled <RelativeTime at={value.checkedAt} />; events update live.
        </Text>
      ) : null}
    </Stack>
  );
}
