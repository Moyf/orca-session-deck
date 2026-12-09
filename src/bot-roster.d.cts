export type BotRoster = { name: string; chats: { title: string; home: boolean }[] }[];
export function createBotRoster(options?: { executable?: string | null; run?: (path: string, args: string[]) => Promise<any>; now?: () => number }): { fetchRoster(): Promise<{ bots: BotRoster; warning: string | null }> };
