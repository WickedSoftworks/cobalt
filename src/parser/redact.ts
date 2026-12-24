/** Cobalt Link applies the same rules before it sends anything: link/src/redact.rs. test/redact.json checks both. */
/** Strip anything from a log line that would let someone else in if it were shared. */
export function redact(s: string): string {
  return s
    .replace(/https?:\/\/\S*\/webhooks\/\S+/gi, "[webhook hidden]")
    .replace(/(linkCode=|privateServerLinkCode=|code=)[\w-]+/gi, "$1[hidden]")
    .replace(/roblox\.com\/share\?\S+/gi, "roblox.com/share?[hidden]")
    .replace(/\beyJ[\w-]+\.[\w.-]+/g, "[token hidden]")
    .replace(/\b(token|secret|authorization|password|cookie|api[_-]?key)(["']?\s*[:=]\s*["']?)(?:Bearer\s+|Bot\s+)?[^\s"',}]+/gi, "$1$2[hidden]")
    .replace(/discord\.com\/api\/v\d+\/channels\/\S+/gi, "discord.com/[channel hidden]")
    .replace(/C:\\+Users\\+[^\\\s"]+/gi, "%USERPROFILE%")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(:\d+)?\b/g, "[ip]");
}

/** The same, for a whole piece of a log. Line numbers stay as they were. */
export const redactLines = (s: string) => s.split("\n").map(redact).join("\n");
