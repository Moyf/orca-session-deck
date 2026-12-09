import { visibleSessions } from "./model";
import type { Relation, Session, Snapshot } from "./protocol";
import { botAvatar, labelBotSession, readBotLayout, resolveLinks, splitLights, type BotLayout } from "./bot-layout";
import { curve, incident, lightTitle, readControls, sortSessions } from "./light-visuals";
import { inactiveBotRows } from "./inactive-bots";
import { inventoryView } from "./inventory-view";

function element<K extends keyof HTMLElementTagNameMap>(id: string, name: K) {
  const value = document.getElementById(id);
  if (!value || value.localName !== name) throw new Error(`Missing Session Deck control: ${id}`);
  return value as HTMLElementTagNameMap[K];
}

const deck = element("deck", "div");
const botDeck = element("bot-deck", "div");
const botsSection = document.getElementById("bots")!;
const rosterSection = element("bot-roster", "section");
const rosterList = element("bot-roster-list", "div");
const board = element("board", "main");
const linksSvg = document.querySelector<SVGSVGElement>("#links")!;
const tooltip = element("tooltip", "div");
const notice = element("notice", "p");
const feedback = element("feedback", "p");
const filters = element("filters", "form");
const settingsToggle = element("settings-toggle", "button");
const settingsOptions = element("settings-options", "div");
const sessionSource = element("session-source", "select");
async function readSessionSource() {
  try { const value = await orca.settings.get("sessionSource"); if (value === "host" || value === "cli") sessionSource.value = value; }
  catch { sessionSource.disabled = true; }
}
sessionSource.addEventListener("change", async () => {
  sessionSource.disabled = true;
  try { await orca.settings.set("sessionSource", sessionSource.value); }
  catch { await readSessionSource(); }
  finally { sessionSource.disabled = false; }
});
void readSessionSource();
const sessionScroll = element("session-scroll", "div");
const search = element("search", "input");
const showNames = element("show-names", "input");
const showConnections = element("show-connections", "input");
const hideInactiveBots = element("hide-inactive-bots", "input");
const hidePausedBots = element("hide-paused-bots", "input");
const hideSleepingWorkers = element("hide-sleeping-workers", "input");
const completed = element("completed", "select");
const state = element("state", "select");
const layout = element("layout", "select");
const sort = element("sort", "select");
const refresh = element("refresh", "button");
const refreshStatus = element("refresh-status", "span");
const inventory = element("inventory", "footer");
const inventoryCount = element("inventory-count", "span");
const inventoryFiltered = element("inventory-filtered", "span");
const inventoryFacts = element("inventory-facts", "dl");
const inventoryNotes = element("inventory-notes", "ul");

type Light = { button: HTMLButtonElement; label: HTMLSpanElement; lamp: HTMLSpanElement; row: Session };
const lights = new Map<string, Light>();
let links: Relation[] = [];
let activeNode: string | null = null;
let currentSessionId: string | null = null;
let currentKnown = false;
let currentRequestPending = false;
let panelClosed = false;
let botLayout: readonly BotLayout[] = [];

function drawLinks() {
  linksSvg.style.display = showConnections.checked ? "" : "none";
  const active = showConnections.checked ? incident(links, activeNode) : [];
  const linked = new Set(active.flatMap(link => [link.from, link.to]));
  const parentBots = new Set(active.filter(link => link.to === activeNode &&
    lights.get(link.from)?.button.classList.contains("bot-light")).map(link => link.from));
  const siblingLinks = new Set(links.filter(link => parentBots.has(link.from) && link.to !== activeNode));
  const siblings = new Set([...siblingLinks].map(link => link.to));
  for (const [id, light] of lights) {
    light.button.classList.toggle("linked-node", linked.has(id));
    light.button.classList.toggle("sibling-node", siblings.has(id) && !linked.has(id));
  }
  if (!showConnections.checked) { linksSvg.replaceChildren(); return; }
  const origin = board.getBoundingClientRect();
  const paths = links.flatMap((link) => {
    const { from, to } = link;
    const a = lights.get(from)?.lamp.getBoundingClientRect();
    const b = lights.get(to)?.lamp.getBoundingClientRect();
    if (!a || !b) return [];
    const x1 = a.left + a.width / 2 - origin.left;
    const x2 = b.left + b.width / 2 - origin.left;
    const y1 = a.bottom - origin.top;
    const y2 = b.top - origin.top;
    const d = curve({ x: x1, y: y1 }, { x: x2, y: y2 });
    const makePath = () => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      path.dataset.relation = link.kind;
      return path;
    };
    const path = makePath();
    if (activeNode !== from && activeNode !== to) {
      if (siblingLinks.has(link)) path.classList.add("sibling-link");
      return [path];
    }
    path.classList.add("active-link");
    const flow = makePath();
    flow.classList.add("link-flow");
    return [path, flow];
  });
  linksSvg.replaceChildren(...paths);
}
let snapshot: Snapshot | null = null;
let displayStale = false;
let activeTooltip: Light | null = null;
let pendingOpen: { id: string; controller: AbortController } | null = null;
let noticeError = "";
let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

const statusLabel: Record<Session["status"], string> = {
  working: "Working", waiting: "Needs you", done: "Done", error: "Failed",
  idle: "Idle", offline: "Offline", unknown: "Unknown",
};

function showTooltip(light: Light) {
  activeTooltip = light;
  if (light.row.id !== activeNode) { activeNode = light.row.id; drawLinks(); }
  const { row, button } = light;
  const context = row.botHome && row.botName ? row.botName : row.branch?.replace(/^(refs\/heads\/|refs\/remotes\/)/, "") || row.workspace;
  const action = row.status === "offline" ? "Session is offline" : row.terminalId
    ? "Click to focus this terminal" : row.navigation === "bot" ? "Click to focus this Bot chat" : snapshot?.hostApiOnly || row.navigation === "workspace" ? "Click to open the workspace; select the chat in Orca"
    : row.tabId ? "Click to activate this tab" : "Tab activation unavailable";
  const unread = row.unread === true ? "Unread" : row.unread === false ? "Read" : "Unread state unknown";
  const source = row.source === "cli" ? `CLI chat title · last reported state${row.taskTitle ? `\nTask: ${row.taskTitle}` : ""}\n` : "";
  tooltip.textContent = `[${context}] ${row.title}\n${source}${statusLabel[row.status]} / ${unread}${row.needsReview ? " · Needs your review (Session Deck)" : ""}\n${action}`;
  tooltip.hidden = false;
  const box = button.getBoundingClientRect();
  const left = Math.max(4, Math.min(box.left, innerWidth - tooltip.offsetWidth - 4));
  const below = box.bottom + 4;
  const top = below + tooltip.offsetHeight <= innerHeight ? below : Math.max(4, box.top - tooltip.offsetHeight - 4);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideTooltip() {
  activeTooltip = null;
  tooltip.hidden = true;
  if (activeNode) { activeNode = null; drawLinks(); }
}

function markCurrent(light: Light) {
  if (light.row.id === currentSessionId && light.row.status !== "offline") {
    light.button.setAttribute("aria-current", "true");
  } else {
    light.button.removeAttribute("aria-current");
  }
}

async function readCurrentSession() {
  if (panelClosed || document.hidden || currentRequestPending || snapshot?.hostApiOnly) return;
  currentRequestPending = true;
  let id: string | null = null;
  let known = false;
  try {
    ({ id } = await orca.plugin.request("deck.active", {}, { timeoutMs: 5000 }));
    known = id !== null;
  } catch { /* No verified current session. */ }
  finally { currentRequestPending = false; }
  if (panelClosed || (id === currentSessionId && known === currentKnown)) return;
  currentKnown = known;
  const previous = currentSessionId && lights.get(currentSessionId);
  currentSessionId = id;
  if (previous) markCurrent(previous);
  const current = id && lights.get(id);
  if (current) markCurrent(current);
  if (hideInactiveBots.checked) render();
}

async function open(light: Light) {
  const { row } = light;
  if (pendingOpen?.id === row.id || row.status === "offline") return;
  pendingOpen?.controller.abort();
  const request = { id: row.id, controller: new AbortController() };
  pendingOpen = request;
  hideTooltip();
  light.button.setAttribute("aria-busy", "true");
  clearTimeout(feedbackTimer);
  feedback.hidden = true;
  try {
    const input = typeof row.reviewTurn === "number" ? { id: row.id, reviewTurn: row.reviewTurn } : { id: row.id };
    const result = await orca.plugin.request("deck.open", input, { signal: request.controller.signal, timeoutMs: 30000 });
    if (pendingOpen !== request || panelClosed) return;
    feedback.textContent = result.message;
    feedback.dataset.failed = String(!result.ok);
  } catch (error) {
    if (pendingOpen !== request || panelClosed) return;
    const code = (error as { code?: unknown })?.code;
    const name = (error as { name?: unknown })?.name;
    const reason = typeof code === "string" && /^[a-z_]+$/.test(code) ? code
      : name === "TimeoutError" ? "timeout" : "request_failed";
    feedback.textContent = `Navigation request failed (${reason}); selection was not confirmed.`;
    feedback.dataset.failed = "true";
  } finally {
    light.button.removeAttribute("aria-busy");
    if (pendingOpen !== request || panelClosed) return;
    pendingOpen = null;
    if (light.button.isConnected && (light.button.matches(":hover") || light.button.matches(":focus-visible"))) showTooltip(light);
    feedback.hidden = false;
    void readCurrentSession();
    feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 6000);
  }
}

function createLight(row: Session): Light {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "light-button";
  const lamp = document.createElement("span");
  lamp.className = "lamp";
  lamp.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.className = "session-name";
  label.setAttribute("aria-hidden", "true");
  button.append(lamp, label);
  const light = { button, label, lamp, row };
  button.addEventListener("pointerenter", () => showTooltip(light));
  button.addEventListener("pointerleave", () => { if (activeTooltip === light && !button.matches(":focus-visible")) hideTooltip(); });
  button.addEventListener("focus", () => { if (button.matches(":focus-visible")) showTooltip(light); });
  button.addEventListener("blur", () => { if (activeTooltip === light) hideTooltip(); });
  button.addEventListener("click", () => { void open(light); });
  return light;
}

function render() {
  board.dataset.layout = layout.value;
  deck.classList.toggle("hide-names", !showNames.checked);
  botDeck.classList.toggle("hide-names", !showNames.checked);
  if (!snapshot) {
    notice.textContent = noticeError || "Loading sessions…";
    return;
  }
  const hiddenBots = hideInactiveBots.checked && currentKnown && !snapshot.error
    ? inactiveBotRows(snapshot.sessions, snapshot.relations || [], completed.value, Date.now(), currentSessionId)
    : new Set<string>();
  const query = search.value.trim().toLowerCase();
  const selected = snapshot.sessions
    .filter(row => !hiddenBots.has(row.id))
    .filter(row => !(hidePausedBots.checked && row.pausedBot) && !(hideSleepingWorkers.checked && row.sleepingWorker))
    .map(row => displayStale ? { ...row, unread: undefined, needsReview: false, reviewTurn: undefined } : row)
    .map(row => labelBotSession(row, botLayout))
    .filter(row => !query || `${lightTitle(row)} ${row.title} ${row.workspace} ${row.provider}`.toLowerCase().includes(query));
  const group = splitLights(selected, botLayout);
  const regular = visibleSessions(group.sessions, state.value, completed.value, Date.now());
  const visibleBots = visibleSessions(group.bots, state.value, "all", Date.now());
  const totalVisible = regular.length + visibleBots.length;
  const existingOrder = new Map([...lights.keys()].map((id, index) => [id, index]));
  const matching = [...visibleBots, ...regular];
  // Remember default positions independently of the selected sort.
  for (const row of matching) if (!existingOrder.has(row.id)) existingOrder.set(row.id, existingOrder.size);
  const rows = [...sortSessions(visibleBots, sort.value, existingOrder), ...sortSessions(regular, sort.value, existingOrder)].slice(0, 150);
  const botIds = new Set(group.bots.map(row => row.id));
  botsSection.hidden = !visibleBots.length;
  const botHeading = botsSection.querySelector("h2");
  if (botHeading) botHeading.hidden = !!snapshot.botRoster?.length;
  const ids = new Set(rows.map(row => row.id));
  for (const [id, light] of lights) {
    if (ids.has(id)) continue;
    if (activeTooltip === light) hideTooltip();
    light.button.remove();
    lights.delete(id);
  }
  // Keep lamp identity when sorting, and preserve the default order independently of DOM order.
  const cursors = new Map([[botDeck, botDeck.firstElementChild], [deck, deck.firstElementChild]]);
  for (const row of rows) {
    const isBot = botIds.has(row.id);
    const container = isBot ? botDeck : deck;
    let light = lights.get(row.id);
    if (!light) {
      light = createLight(row);
      lights.set(row.id, light);
    }
    const cursor = cursors.get(container) ?? null;
    if (light.button !== cursor) container.insertBefore(light.button, cursor);
    cursors.set(container, light.button.nextElementSibling);
    light.button.classList.toggle("bot-light", isBot);
    // Inventory and the local avatar layout arrive independently. Reconcile the
    // image even when this lamp already exists (including late layout/refresh).
    const sources = new Set(botLayout.filter(bot => bot.homeWorkspaceId === row.workspaceId)
      .map(bot => botAvatar(bot.avatar)).filter((source): source is string => !!source));
    const source = isBot && sources.size === 1 ? [...sources][0] : null;
    const previous = light.lamp.querySelector("img");
    if (!source) previous?.remove();
    else if (!previous || previous.getAttribute("src") !== source) {
      previous?.remove();
      const avatar = document.createElement("img");
      avatar.alt = "";
      avatar.addEventListener("error", () => avatar.remove(), { once: true });
      avatar.src = source;
      light.lamp.append(avatar);
    }
    light.row = row;
    markCurrent(light);
    light.label.textContent = lightTitle(row);
    light.button.classList.toggle("bot-home-chat", isBot && row.botHomeChat === true && !!row.botName);
    light.button.dataset.state = row.status;
    light.button.dataset.unread = row.unread === true ? "true" : row.unread === false ? "false" : "unknown";
    light.button.dataset.needsReview = String(row.needsReview === true);
    light.button.dataset.id = row.id;
    light.button.setAttribute("aria-label", `${lightTitle(row)} — ${displayStale ? "Last known: " : ""}${statusLabel[row.status]}${row.unread === true ? " · Unread" : row.unread === false ? " · Read" : " · Unread unknown"}${row.needsReview ? " · Needs your review (Session Deck)" : ""}`);
    if (row.status === "offline") light.button.setAttribute("aria-disabled", "true");
    else light.button.removeAttribute("aria-disabled");
  }
  for (const id of existingOrder.keys()) {
    const light = lights.get(id);
    if (!light) continue;
    lights.delete(id);
    lights.set(id, light);
  }
  links = resolveLinks(snapshot.sessions, botLayout, snapshot.relations)
    .filter(link => ids.has(link.from) && ids.has(link.to));
  drawLinks();
  if (activeTooltip) showTooltip(activeTooltip);
  const error = noticeError || snapshot.error;
  notice.textContent = error || (rows.length === 0 ? "No sessions match these filters." : "");
  notice.dataset.error = String(!!error);
  notice.hidden = !notice.textContent;
  const info = inventoryView(snapshot, rows.length, totalVisible, links.length);
  inventory.hidden = displayStale;
  inventoryCount.textContent = `${rows.length} / ${info.total} sessions`;
  inventoryFiltered.textContent = [info.filtered ? `${info.filtered} filtered` : "", info.limited ? `${info.limited} over display limit` : ""].filter(Boolean).join(" · ");
  inventoryFiltered.hidden = !inventoryFiltered.textContent;
  inventoryFacts.replaceChildren(...info.facts.flatMap(([label, value]) => {
    const term = document.createElement("dt"); term.textContent = label;
    const description = document.createElement("dd"); description.textContent = value;
    return [term, description];
  }));
  inventoryNotes.replaceChildren(...info.notes.map(note => {
    const item = document.createElement("li"); item.textContent = note; return item;
  }));
  inventoryNotes.hidden = !info.notes.length;
}

let preferredSort = "default";
let revision = 0;
let rosterRevision = "";
function botInitial(name: string): string {
  const value = name.trim();
  if (!value) return "?";
  const Segmenter = (Intl as typeof Intl & { Segmenter?: new (locale?: string, options?: { granularity: "grapheme" }) =>
    { segment(input: string): Iterable<{ segment: string }> } }).Segmenter;
  const first = Segmenter ? new Segmenter(undefined, { granularity: "grapheme" }).segment(value)[Symbol.iterator]().next().value?.segment
    : value.match(/^(?:\p{Regional_Indicator}{2}|\P{Mark}[\p{Mark}\p{Emoji_Modifier}]*(?:\u200d\P{Mark}[\p{Mark}\p{Emoji_Modifier}]*)*)/u)?.[0];
  return first?.toLocaleUpperCase() || "?";
}
function apply(value: Snapshot) {
  revision++;
  if (snapshot?.sessions.length && (value.error || (value.complete === false && !value.sessions.length))) {
    displayStale = true;
    noticeError = value.error ? "状态未更新，显示上次结果。" : "本次结果为空，显示上次结果；请重新刷新。";
    render();
    return;
  }
  snapshot = value;
  displayStale = false;
  const roster = value.botRoster || [];
  rosterSection.hidden = !roster.length;
  const rosterKey = JSON.stringify(roster);
  if (rosterKey !== rosterRevision) rosterList.replaceChildren(...roster.map(bot => {
    const name = bot.name.trim() || "Bot";
    const group = document.createElement("div");
    group.className = "roster-bot";
    const title = document.createElement("button");
    title.type = "button";
    title.className = "roster-home";
    const canOpen = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bot.id || "");
    title.disabled = !canOpen;
    title.title = canOpen ? `Open ${name} Home chat (verified on click)` : `${name} Home chat unavailable`;
    title.setAttribute("aria-label", title.title);
    const badge = document.createElement("span");
    badge.className = "roster-avatar";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = botInitial(bot.name);
    const label = document.createElement("span");
    label.className = "roster-name";
    label.textContent = name;
    title.append(badge, label);
    if (canOpen) title.addEventListener("click", async () => {
      title.disabled = true;
      title.setAttribute("aria-busy", "true");
      feedback.textContent = "Opening Bot Home…";
      feedback.dataset.failed = "false";
      feedback.hidden = false;
      try {
        const result = await orca.plugin.request("deck.openBotChat", { botId: bot.id, home: true });
        feedback.textContent = result.message;
        feedback.dataset.failed = String(!result.ok);
      } catch { feedback.textContent = "Bot Home chat open request failed."; feedback.dataset.failed = "true"; }
      finally { title.disabled = false; title.removeAttribute("aria-busy"); feedback.hidden = false; }
    });
    group.append(title);
    return group;
  }));
  rosterRevision = rosterKey;
  if (value.hostApiOnly) {
    for (const control of [showConnections, hideInactiveBots, hidePausedBots, hideSleepingWorkers]) {
      control.checked = false;
      if (control.parentElement) control.parentElement.hidden = true;
    }
    for (const option of sort.options) {
      if (option.value === "created" || option.value === "message") {
        const field = option.value === "created" ? "createdAt" : "lastMessageAt";
        const available = value.sessions.some(row => typeof row[field] === "number");
        option.hidden = option.disabled = !available;
      }
    }
    sort.value = Array.from(sort.options).some(option => option.value === preferredSort && !option.disabled) ? preferredSort : "default";
    completed.title = "Time range for completed and idle sessions";
  }
  noticeError = "";
  render();
  void readCurrentSession();
}
let foregroundRefresh: Promise<void> | null = null;
let openingPanel = true;
function showUpdating() {
  clearTimeout(refreshTimer);
  refresh.disabled = true;
  refresh.dataset.state = "busy";
  refreshStatus.textContent = "正在更新状态…";
}
function readDeck(force: boolean): Promise<void> {
  if (!force) return performRead(false);
  if (foregroundRefresh) return foregroundRefresh;
  showUpdating();
  const pending = performRead(true);
  foregroundRefresh = pending;
  void pending.finally(() => { if (foregroundRefresh === pending) foregroundRefresh = null; });
  return pending;
}
async function performRead(force: boolean) {
  const requestedAt = revision;
  if (force) {
    if (snapshot) { displayStale = true; render(); }
  }
  let refreshed = false;
  try {
    const value = await orca.plugin.request("deck.get", { refresh: force });
    if (revision === requestedAt) apply(value);
    refreshed = !value.error && !(value.complete === false && !value.sessions.length);
  } catch {
    if (revision === requestedAt) {
      displayStale = true;
      noticeError = "状态未更新，显示上次结果。";
      render();
    }
  } finally {
    if (noticeError) refreshed = false;
    if (force) {
      refresh.disabled = false;
      refresh.dataset.state = refreshed ? "done" : "failed";
      refreshStatus.textContent = refreshed ? "" : "状态未更新";
    }
  }
}

filters.addEventListener("submit", event => event.preventDefault());
function setSettingsOpen(open: boolean) {
  settingsOptions.hidden = !open;
  settingsToggle.setAttribute("aria-expanded", String(open));
}
settingsToggle.addEventListener("click", () => setSettingsOpen(settingsOptions.hasAttribute("hidden")));
const preferencesKey = "session-deck.controls.v1";
try {
  const saved = readControls(JSON.parse(localStorage.getItem(preferencesKey) || "null"));
  state.value = saved.state; completed.value = saved.completed; layout.value = saved.layout; sort.value = preferredSort = saved.sort;
  showNames.checked = saved.showNames; showConnections.checked = saved.showConnections;
  hideInactiveBots.checked = saved.hideInactiveBots;
  hidePausedBots.checked = saved.hidePausedBots;
  hideSleepingWorkers.checked = saved.hideSleepingWorkers;
} catch { /* Defaults remain usable when local storage is unavailable. */ }
filters.addEventListener("input", (event) => {
  if (event.target === sort) preferredSort = sort.value;
  try { localStorage.setItem(preferencesKey, JSON.stringify({ state: state.value, completed: completed.value, layout: layout.value, sort: preferredSort,
    showNames: showNames.checked, showConnections: showConnections.checked,
    hideInactiveBots: hideInactiveBots.checked, hidePausedBots: hidePausedBots.checked,
    hideSleepingWorkers: hideSleepingWorkers.checked })); } catch { /* No new storage capability. */ }
  render();
});
refresh.addEventListener("click", () => {
  hideTooltip();
  if (snapshot && !snapshot.hostApiOnly) void readBotLayout().then(value => { botLayout = value; render(); });
  void readDeck(true);
});
window.addEventListener("resize", hideTooltip);
const resize = new ResizeObserver(drawLinks);
resize.observe(board);
resize.observe(botDeck);
sessionScroll.addEventListener("scroll", hideTooltip, { passive: true });
window.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  hideTooltip();
  if (!settingsOptions.hasAttribute("hidden") && (settingsOptions.contains(document.activeElement) || document.activeElement === settingsToggle)) {
    setSettingsOpen(false);
    settingsToggle.focus();
  }
});
const subscription = orca.plugin.on("deck.changed", apply);
// Workspace events do not cover switches between tabs in the same workspace.
// Read only selection metadata while this panel is visible, not the full inventory.
const currentTimer = setInterval(() => { void readCurrentSession(); }, 1500);
function onVisibilityChange() {
  void readCurrentSession();
  if (!document.hidden && !panelClosed && !openingPanel) void readDeck(true);
}
document.addEventListener("visibilitychange", onVisibilityChange);
window.addEventListener("pagehide", () => {
  panelClosed = true;
  pendingOpen?.controller.abort();
  pendingOpen = null;
  clearInterval(currentTimer);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  subscription.dispose();
  resize.disconnect();
  clearTimeout(feedbackTimer);
  clearTimeout(refreshTimer);
}, { once: true });
async function openPanel() {
  showUpdating();
  const requestedAt = revision;
  try {
    const cached = await orca.plugin.request("deck.peek", {});
    if (cached && revision === requestedAt && cached.sessions.length && !cached.error) {
      apply(cached);
      displayStale = true;
      render();
    }
  } catch { /* The worker may be starting; refresh remains authoritative. */ }
  await readDeck(true);
  openingPanel = false;
  if (snapshot && !snapshot.hostApiOnly) void readBotLayout().then(value => { botLayout = value; render(); });
}
void openPanel();
