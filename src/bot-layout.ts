import type { Session } from "./protocol";

export type BotLayout = {
  /** An exact Bot home workspace ID as exposed by the plugin host. */
  homeWorkspaceId: string;
  /** Optional bot avatar copied into src/avatars. Use a simple PNG, JPEG or WebP filename. */
  avatar?: string;
  /** Exact host session ID of the chat that created the listed child sessions. */
  parentSessionId?: string;
  /** Display metadata only: a verified Bot name is not an exact chat title. */
  botName?: string;
  titleMatch?: "exact" | "unmatched" | "ambiguous" | "untitled";
  sessionTitle?: string;
  chatId?: string;
  /** Exact IDs of sessions known to have been created by this Bot. */
  children: readonly { workspaceId: string; sessionId: string }[];
};

// Orca's plugin host does not expose the source metadata needed to populate this automatically.
// Fill locally with explicitly verified metadata; do not commit real IDs, names, titles or avatars.
export async function readBotLayout(): Promise<readonly BotLayout[]> {
  try {
    const response = await fetch("./bot-layout.local.json", { cache: "no-store" });
    if (!response.ok) return [];
    const value: unknown = await response.json();
    return Array.isArray(value) ? value.filter((row): row is BotLayout =>
      row && typeof row.homeWorkspaceId === "string" && Array.isArray(row.children) &&
      row.children.every((child: unknown) => child && typeof child === "object" &&
        "workspaceId" in child && typeof child.workspaceId === "string" &&
        "sessionId" in child && typeof child.sessionId === "string")) : [];
  } catch { return []; }
}

export function botAvatar(path: string | undefined) {
  return typeof path === "string" && /^[\w-]+\.(png|jpe?g|webp)$/i.test(path) ? `./avatars/${path}` : null;
}

export function labelBotSession(row: Session, layout: readonly BotLayout[]): Session {
  if (row.terminalId || row.titleExact) return row;
  const homes = layout.filter(bot => bot.homeWorkspaceId === row.workspaceId);
  if (!homes.length) return row;
  const matches = homes.filter(bot => row.sessionId && bot.parentSessionId === row.sessionId);
  const exact = matches.length === 1 ? matches[0] : null;
  // A title is accepted only for one exact native row, never for the workspace as a whole.
  if (exact?.titleMatch === "exact" && typeof exact.sessionTitle === "string" && exact.sessionTitle.trim())
    return { ...row, title: exact.sessionTitle };
  const names = new Set(homes.map(bot => bot.botName).filter((name): name is string => typeof name === "string" && !!name.trim()));
  const name = names.size === 1 ? [...names][0] : row.workspace;
  const reason = matches.length > 1 || exact?.titleMatch === "ambiguous" ? "chat ambiguous"
    : exact?.titleMatch === "untitled" ? "chat untitled" : "chat unmatched";
  return { ...row, title: `Bot · ${name} (${reason})` };
}

export function splitLights(rows: Session[], layout: readonly BotLayout[]) {
  const bots = rows.filter((row) => !row.terminalId && (row.botHome || layout.some((bot) => bot.homeWorkspaceId === row.workspaceId)));
  const botIds = new Set(bots.map((row) => row.id));
  const sessions = rows.filter((row) => !botIds.has(row.id));
  const links = sessions.flatMap((row) => {
    if (!row.sessionId) return [];
    const owners = layout.filter((bot) => bot.children.some((child) =>
      child.workspaceId === row.workspaceId && child.sessionId === row.sessionId));
    // Workspace identity identifies a Bot, not which of its chats launched the child.
    // Explicitly require a unique displayed Bot chat rather than draw to the wrong one.
    if (owners.length !== 1) return [];
    const parents = bots.filter((bot) => bot.workspaceId === owners[0].homeWorkspaceId &&
      bot.sessionId === owners[0].parentSessionId);
    return parents.length === 1 ? [{ from: parents[0].id, to: row.id }] : [];
  });
  return { bots, sessions, links };
}
