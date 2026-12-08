import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enrichBotLayout } from "./bot-title-metadata.mjs";

// Invoked by the explicit local sync, not the plugin worker. All real metadata stays local.
const path = process.argv[2];
if (!path || !process.env.APPDATA) throw new Error("Windows layout path required");
const entries = JSON.parse(readFileSync(path, "utf8"));
if (!Array.isArray(entries)) throw new Error("Invalid Bot layout");
const enriched = enrichBotLayout(entries, {
  cli: process.env.ORCA_CLI_COMMAND || "orca",
  databasePath: join(process.env.APPDATA, "orca", "agent-session-domain.db"),
});
writeFileSync(path, JSON.stringify(enriched, null, 2) + "\n", "utf8");
console.log(JSON.stringify({
  exactChatTitles: enriched.filter(entry => entry.titleMatch === "exact").length,
  unmatchedChatTitles: enriched.filter(entry => entry.titleMatch === "unmatched").length,
  ambiguousChatTitles: enriched.filter(entry => entry.titleMatch === "ambiguous").length,
  untitledChats: enriched.filter(entry => entry.titleMatch === "untitled").length,
}));
