/** One conversation with something unread in it, and the ways to say that it was read. */
export interface UnreadConversation {
  /** Tells the server. Undefined when there is nothing to tell it with. */
  tell?: () => Promise<unknown>;
  /** The server has it. */
  told: () => void;
  /** Without a connection: keeps it on this phone, to be told later. Undefined where that cannot be done. */
  keep?: () => Promise<unknown>;
  /** It could not be done. */
  failed: string;
}

/** `reminder`: the user had marked it as unread, which goes away with it. */
export async function markConversationRead({ tell, told, keep, failed }: UnreadConversation,
  { reminder, forgetReminder, onRead, say }: { reminder: boolean; forgetReminder: () => Promise<unknown>; onRead: () => void; say: (message: string) => void }) {
  if (!tell) {
    say("暂时无法标为已读，请打开会话查看。");
    return;
  }
  try {
    await tell();
    told();
    if (reminder) await forgetReminder();
  } catch (failure) {
    const status = (failure as { status?: unknown } | null)?.status;
    // Refused is refused: only an answer that never came is worth telling again.
    if (keep && typeof status !== "number") {
      await keep();
      if (reminder) await forgetReminder();
      onRead();
    } else say(failed);
  }
}
