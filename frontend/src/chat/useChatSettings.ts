import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSettings, ReplyRule } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import { loadChatTheme, saveChatTheme, type ChatThemePreference } from "../theme/chatThemes";
import { settingsPatchConfirmed, settingsPayload, type ChatSettingsPatch } from "./chat-settings-update";
import type { ChatClient } from "./client";
import { replyRuleError } from "./ReplyRulesSettings";

/**
 * What is set for this companion and how this chat looks: read once, shown changed at once, and put back when it was
 * not saved. One change of each at a time. `say` is for the page itself, `onLateNotice` for when it has been left.
 */
export function useChatSettings({ client, companionId, chatId, ownerId, say: setToast, onLateNotice }: {
  client: ChatClient;
  companionId?: string;
  chatId?: string;
  ownerId?: string;
  /** Must stay the same function. */
  say: (message: string) => void;
  onLateNotice?: (message: string) => void;
}) {
  const [form, setForm] = useState<ChatSettings>();
  const saved = useRef<ChatSettings | undefined>(undefined);
  const [titleDraft, setTitleDraft] = useState("");
  const [rulesDraft, setRulesDraft] = useState<ReplyRule[]>();
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [themePref, setThemePref] = useState<ChatThemePreference>();
  const [themeBusy, setThemeBusy] = useState(false);
  const themePending = useRef(false);
  const pending = useRef(false);
  const scope = useRef(0);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);
  const applySettings = useCallback((next: ChatSettings) => {
    saved.current = next;
    setForm(next);
    setRulesDraft(next.replyRules);
    setTitleDraft(next.preferredUserTitle ?? "");
  }, []);

  useEffect(() => {
    const generation = ++scope.current;
    setSaving(false);
    setThemeBusy(false);
    if (companionId) {
      setNotice("");
      void client.getChatSettings(companionId).then(next => {
        if (generation === scope.current) applySettings(next);
      }).catch(failure => { if (generation === scope.current) setNotice(safeClientMessage(failure).title); });
    }
    if (chatId && ownerId) void loadChatTheme(ownerId, chatId).then(next => {
      if (generation === scope.current) setThemePref(next);
    });
    return () => { scope.current++; pending.current = false; themePending.current = false; };
  }, [applySettings, chatId, client, companionId, ownerId, reload]);

  async function save(patch: ChatSettingsPatch) {
    const previous = saved.current;
    if (!companionId || !previous || pending.current || settingsPatchConfirmed(patch, previous)) return;
    const generation = scope.current;
    pending.current = true;
    setSaving(true);
    setForm({ ...previous, ...patch });
    try {
      const result = await client.updateChatSettings(companionId, settingsPayload(previous, patch));
      if (left.current && !settingsPatchConfirmed(patch, result)) onLateNotice?.("刚才的聊天设置没有存上，请重新设置。");
      if (generation !== scope.current) return;
      saved.current = result;
      setForm(result);
      if ("replyRules" in patch) setRulesDraft(result.replyRules);
      if ("preferredUserTitle" in patch) setTitleDraft(result.preferredUserTitle ?? "");
      if (!settingsPatchConfirmed(patch, result)) setToast("服务端未确认更改，请重试。");
    } catch (failure) {
      // Gone on, not given up: it was still being saved when the page was left. A Companion deleted meanwhile needs no settings.
      if (left.current && !(failure instanceof ApiProblemError && failure.status === 404)) onLateNotice?.(`刚才的聊天设置没有存上。${safeClientMessage(failure).title}`);
      if (generation !== scope.current) return;
      setForm(previous);
      if ("preferredUserTitle" in patch) setTitleDraft(previous.preferredUserTitle ?? "");
      if (failure instanceof ApiProblemError && failure.status === 409) {
        try {
          const latest = await client.getChatSettings(companionId);
          if (generation === scope.current) {
            applySettings(latest);
            if (patch.replyRules) setRulesDraft(patch.replyRules);
            setToast("设置已在别处更新，请按最新设置重试。");
          }
        } catch {
          if (generation === scope.current) setToast("暂时无法同步最新设置，请稍后重试。");
        }
      } else setToast(`保存失败。${safeClientMessage(failure).title}`);
    } finally {
      if (generation === scope.current) {
        pending.current = false;
        setSaving(false);
      }
    }
  }

  async function updateTheme(patch: Partial<ChatThemePreference>) {
    if (!themePref || !chatId || !ownerId || themePending.current) return;
    const generation = scope.current;
    const previous = themePref;
    const next = { ...previous, ...patch };
    if (next.background === previous.background && next.bubbleSkin === previous.bubbleSkin) return;
    themePending.current = true;
    setThemeBusy(true);
    setThemePref(next);
    try {
      await saveChatTheme(ownerId, chatId, next);
    } catch {
      if (left.current) onLateNotice?.("外观设置未保存，请重试。");
      if (generation === scope.current) {
        setThemePref(previous);
        setToast("外观设置未保存，请重试。");
      }
    } finally {
      if (generation === scope.current) {
        themePending.current = false;
        setThemeBusy(false);
      }
    }
  }

  function updateRules(rules: ReplyRule[], commit: boolean) {
    setRulesDraft(rules);
    if (commit && rules.every(rule => !replyRuleError(rule))) void save({ replyRules: rules });
  }

  return {
    /** Undefined until they are read; `notice` says why they could not be. */
    form, notice, saving, save, retry: () => setReload(value => value + 1), reload,
    /** Typed, not saved yet. */
    titleDraft, setTitleDraft, rulesDraft, updateRules,
    theme: themePref, themeBusy, updateTheme,
    /** Goes up when another companion or chat is shown, or this one is read again: an answer from before says nothing any more. */
    scope,
    left,
  };
}
