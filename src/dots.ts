import { visibleSessions } from "./model";
import type { Relation, Session, Snapshot } from "./protocol";
import { botAvatar, labelBotSession, readBotLayout, resolveLinks, splitLights, type BotLayout } from "./bot-layout";
import { curve, incident, lightTitle, readControls } from "./light-visuals";
import { inventoryView } from "./inventory-view";

function element<K extends keyof HTMLElementTagNameMap>(id: string, name: K) {
  const value = document.getElementById(id);
  if (!value || value.localName !== name) throw new Error(`Missing Session Deck control: ${id}`);
  return value as HTMLElementTagNameMap[K];
}

const deck = element("deck", "div");
const botDeck = element("bot-deck", "div");
const botsSection = document.getElementById("bots")!;
const board = element("board", "main");
const linksSvg = document.querySelector<SVGSVGElement>("#links")!;
const tooltip = element("tooltip", "div");
const notice = element("notice", "p");
const feedback = element("feedback", "p");
const filters = element("filters", "form");
const search = element("search", "input");
const showNames = element("show-names", "input");
const showConnections = element("show-connections", "input");
const completed = element("completed", "select");
const state = element("state", "select");
const refresh = element("refresh", "button");
const refreshStatus = element("refresh-status", "span");
const inventory = element("inventory", "footer");
const inventoryCount = element("inventory-count", "span");
const inventoryFiltered = element("inventory-filtered", "span");
const inventoryFacts = element("inventory-facts", "dl");
const inventoryNotes = element("inventory-notes", "ul");
const inventoryNotesCount = element("inventory-notes-count", "span");

type Light = { button: HTMLButtonElement; label: HTMLSpanElement; lamp: HTMLSpanElement; row: Session };
const lights = new Map<string, Light>();
let links: Relation[] = [];
let activeNode: string | null = null;
let currentSessionId: string | null = null;
let currentRequestPending = false;
let panelClosed = false;
let botLayout: readonly BotLayout[] = [];

function drawLinks() {
  linksSvg.style.display = showConnections.checked ? "" : "none";
  const active = showConnections.checked ? incident(links, activeNode) : [];
  const linked = new Set(active.flatMap(link => [link.from, link.to]));
  for (const [id, light] of lights) light.button.classList.toggle("linked-node", linked.has(id));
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
    if (activeNode !== from && activeNode !== to) return [path];
    path.classList.add("active-link");
    const flow = makePath();
    flow.classList.add("link-flow");
    return [path, flow];
  });
  linksSvg.replaceChildren(...paths);
}
let snapshot: Snapshot | null = null;
let activeTooltip: Light | null = null;
let pendingId: string | null = null;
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
    ? "Click to focus this terminal" : row.tabId ? "Click to activate this tab" : "Tab activation unavailable";
  const unread = row.unread === true ? "Unread" : row.unread === false ? "Read" : "Unread state unknown";
  tooltip.textContent = `[${context}] ${row.title}\n${statusLabel[row.status]} / ${unread}\n${action}`;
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
  if (panelClosed || document.hidden || currentRequestPending) return;
  currentRequestPending = true;
  let id: string | null = null;
  try {
    ({ id } = await orca.plugin.request("deck.active", {}, { timeoutMs: 5000 }));
  } catch { /* No verified current session. */ }
  finally { currentRequestPending = false; }
  if (panelClosed || id === currentSessionId) return;
  const previous = currentSessionId && lights.get(currentSessionId);
  currentSessionId = id;
  if (previous) markCurrent(previous);
  const current = id && lights.get(id);
  if (current) markCurrent(current);
}

async function open(light: Light) {
  const { row } = light;
  if (pendingId || row.status === "offline") return;
  pendingId = row.id;
  hideTooltip();
  light.button.setAttribute("aria-busy", "true");
  clearTimeout(feedbackTimer);
  feedback.hidden = true;
  try {
    const result = await orca.plugin.request("deck.open", { id: row.id });
    feedback.textContent = result.message;
    feedback.dataset.failed = String(!result.ok);
  } catch {
    feedback.textContent = "Navigation was not confirmed.";
    feedback.dataset.failed = "true";
  } finally {
    pendingId = null;
    light.button.removeAttribute("aria-busy");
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
  deck.classList.toggle("hide-names", !showNames.checked);
  botDeck.classList.toggle("hide-names", !showNames.checked);
  if (!snapshot) {
    notice.textContent = noticeError || "Loading sessions…";
    return;
  }
  const query = search.value.trim().toLowerCase();
  const selected = snapshot.sessions
    .map(row => labelBotSession(row, botLayout))
    .filter(row => !query || `${lightTitle(row)} ${row.title} ${row.workspace} ${row.provider}`.toLowerCase().includes(query));
  const group = splitLights(selected, botLayout);
  const regular = visibleSessions(group.sessions, state.value, completed.value, Date.now());
  const visibleBots = visibleSessions(group.bots, state.value, "all", Date.now());
  const totalVisible = regular.length + visibleBots.length;
  const rows = [...visibleBots, ...regular].slice(0, 150);
  const botIds = new Set(group.bots.map(row => row.id));
  botsSection.hidden = !visibleBots.length;
  const ids = new Set(rows.map(row => row.id));
  for (const [id, light] of lights) {
    if (ids.has(id)) continue;
    if (activeTooltip === light) hideTooltip();
    light.button.remove();
    lights.delete(id);
  }
  // Keep existing lamps in place when status changes; only membership changes add/remove lamps.
  for (const row of rows) {
    const isBot = botIds.has(row.id);
    const container = isBot ? botDeck : deck;
    let light = lights.get(row.id);
    if (!light) {
      light = createLight(row);
      lights.set(row.id, light);
      container.append(light.button);
    }
    if (light.button.parentElement !== container) container.append(light.button);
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
    light.button.dataset.id = row.id;
    light.button.setAttribute("aria-label", `${lightTitle(row)} — ${statusLabel[row.status]}${row.unread === true ? " · Unread" : row.unread === false ? " · Read" : " · Unread unknown"}`);
    if (row.status === "offline") light.button.setAttribute("aria-disabled", "true");
    else light.button.removeAttribute("aria-disabled");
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
  inventory.hidden = false;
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
  inventoryNotesCount.textContent = `${info.notes.length} note${info.notes.length === 1 ? "" : "s"}`;
  inventoryNotesCount.hidden = !info.notes.length;
}

let revision = 0;
function apply(value: Snapshot) {
  revision++;
  snapshot = value;
  noticeError = "";
  render();
  void readCurrentSession();
}
async function readDeck(force: boolean) {
  const requestedAt = revision;
  refresh.disabled = true;
  if (force) {
    clearTimeout(refreshTimer);
    refresh.dataset.state = "busy";
    refreshStatus.textContent = "Refreshing…";
  }
  let refreshed = false;
  try {
    const value = await orca.plugin.request("deck.get", { refresh: force });
    if (revision === requestedAt) apply(value);
    refreshed = !value.error;
  } catch {
    if (revision === requestedAt) {
      noticeError = "Session Deck worker unavailable.";
      render();
    }
  } finally {
    refresh.disabled = false;
    if (force) {
      refresh.dataset.state = refreshed ? "done" : "failed";
      refreshStatus.textContent = refreshed ? "Refreshed" : "Refresh failed";
      if (refreshed) refreshTimer = setTimeout(() => { refreshStatus.textContent = ""; }, 4000);
    }
  }
}

filters.addEventListener("submit", event => event.preventDefault());
const preferencesKey = "session-deck.controls.v1";
try {
  const saved = readControls(JSON.parse(localStorage.getItem(preferencesKey) || "null"));
  state.value = saved.state; completed.value = saved.completed;
  showNames.checked = saved.showNames; showConnections.checked = saved.showConnections;
} catch { /* Defaults remain usable when local storage is unavailable. */ }
filters.addEventListener("input", () => {
  try { localStorage.setItem(preferencesKey, JSON.stringify({ state: state.value, completed: completed.value,
    showNames: showNames.checked, showConnections: showConnections.checked })); } catch { /* No new storage capability. */ }
  render();
});
refresh.addEventListener("click", () => {
  hideTooltip();
  void readBotLayout().then(value => { botLayout = value; render(); });
  void readDeck(true);
});
window.addEventListener("resize", hideTooltip);
const resize = new ResizeObserver(drawLinks);
resize.observe(board);
resize.observe(botDeck);
window.addEventListener("scroll", hideTooltip, { passive: true });
window.addEventListener("keydown", event => { if (event.key === "Escape") hideTooltip(); });
const subscription = orca.plugin.on("deck.changed", apply);
// Workspace events do not cover switches between tabs in the same workspace.
// Read only selection metadata while this panel is visible, not the full inventory.
const currentTimer = setInterval(() => { void readCurrentSession(); }, 1500);
document.addEventListener("visibilitychange", readCurrentSession);
window.addEventListener("pagehide", () => {
  panelClosed = true;
  clearInterval(currentTimer);
  document.removeEventListener("visibilitychange", readCurrentSession);
  subscription.dispose();
  resize.disconnect();
  clearTimeout(feedbackTimer);
  clearTimeout(refreshTimer);
}, { once: true });
void readDeck(false);
void readBotLayout().then((value) => { botLayout = value; render(); });
