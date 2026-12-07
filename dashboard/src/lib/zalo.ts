/** Zalo's sendMessage caps text at 2000 characters. */
export const ZALO_TEXT_LIMIT = 2000;

export type ZaloParseMode = "markdown" | "html";

/** Reduce Zalo markup to readable plain text, for the unformatted retry.
 *  Handles the subset this codebase emits: bold/italic markers and colour tags. */
export function stripFormatting(text: string): string {
  return text
    .replace(/\{\/?[a-z]+\}/gi, "") // {green} … {/green}
    .replace(/\*\*\*(.+?)\*\*\*/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/~~(.+?)~~/g, "$1");
}

export async function sendZaloMessage(
  botToken: string,
  chatId: string,
  text: string,
  parseMode?: ZaloParseMode
): Promise<boolean> {
  if (!botToken || !chatId) return false;

  const url = `https://bot-api.zaloplatforms.com/bot${botToken}/sendMessage`;
  // Zalo refuses with HTTP 200 and ok:false in the body (bot not in the group, …), so
  // the status alone reported a refused message as sent. Its reason goes to the log.
  const post = async (body: Record<string, unknown>): Promise<boolean> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null) as { ok?: boolean; error_code?: number; description?: string } | null;
    if (res.ok && json?.ok === true) return true;
    console.error(`[zalo] sendMessage refused for ${chatId}: HTTP ${res.status} ${json?.error_code ?? ""} ${json?.description ?? ""}`.trim());
    return false;
  };

  try {
    if (await post({ chat_id: chatId, text, ...(parseMode ? { parse_mode: parseMode } : {}) })) return true;

    // A rejected parse_mode must not cost us the message: resend it unformatted so
    // the content still lands, just plainer. Only retries when formatting was the
    // thing we added, so plain callers keep their existing single-request behaviour.
    // The markup has to come OUT for the retry — without parse_mode the server stops
    // consuming it and the reader would see literal "**" and "{green}".
    if (parseMode) {
      return await post({ chat_id: chatId, text: stripFormatting(text) });
    }
    return false;
  } catch {
    return false;
  }
}

// Fire-and-forget notification to the admin Zalo group. The thing being reported
// has already been saved, so a Zalo failure must never fail the request.
export async function notifyAdminGroup(text: string, parseMode?: ZaloParseMode): Promise<void> {
  if (!text) return;
  const botToken = process.env.ZALO_ADMIN_BOT_TOKEN;
  const chatId = process.env.ZALO_ADMIN_CHAT_ID;
  if (!botToken || !chatId) return;
  try {
    await sendZaloMessage(botToken, chatId, text, parseMode);
  } catch (e) {
    console.error("[zalo] admin notify failed", e);
  }
}
