import { useEffect, useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import type { OwnerBirthDate } from "../../../contracts/chat";
import { ApiProblemError } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { BirthDateField } from "./BirthDateField";
import { checkBirthDate, INVALID_BIRTH_DATE } from "./birth-date";

export function BirthDateSheet({ value, reload, onSave, onClose, onAlreadySet }: {
  onAlreadySet?: () => void;
  value?: OwnerBirthDate; reload: () => Promise<void>; onSave: (date: string) => Promise<void>; onClose: () => void;
}) {
  const { ui } = useSkin();
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (value) return;
    setError("");
    let current = true;
    void reload().catch(() => { if (current) setError("暂时无法读取生日，可以稍后再试。"); });
    return () => { current = false; };
  }, [reload, value, attempt]);
  async function save() {
    if (!value || value.birthDate || pending.current) return;
    if (checkBirthDate(date) === "invalid") { setError(INVALID_BIRTH_DATE); return; }
    Keyboard.dismiss();
    if (!confirming) {
      setError("");
      setConfirming(true);
      return;
    }
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(date);
      onClose();
    } catch (failure) {
      if (failure instanceof ApiProblemError && failure.code === "BIRTH_DATE_SET") {
        if (onAlreadySet) { onAlreadySet(); return; }
        setError("生日已经设置。如需更正，请联系官方支持。");
        void reload().catch(() => undefined);
      } else if (failure instanceof ApiProblemError && failure.code === "UNDERAGE") {
        setError("此服务仅向年满 18 周岁的用户开放。如果生日填错了，请联系官方支持更正。");
      } else setError("暂时无法保存生日，请重试。");
      setConfirming(false);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return <BottomSheet visible glass avoidKeyboard title="生日" onClose={() => { if (!saving) onClose(); }}>
    <View style={{ gap: SPACING.screenInset }}>
      {value?.birthDate ? <Text style={{ color: ui.ink }}>{value.birthDate} · 如需更正，请联系官方支持。</Text>
        : value ? <>
          <Text style={{ color: ui.muted, lineHeight: 22 }}>出生日期仅用于年龄确认及私信安全保护。</Text>
          <BirthDateField value={date} editable={!saving} onChange={next => { setDate(next); setConfirming(false); setError(""); }} />
          {confirming && <Text accessibilityRole="alert" style={{ color: ui.ink, lineHeight: 22 }}>你的生日是 {date} 吗？保存后无法自行修改，如需更正请联系官方支持。</Text>}
          {saving ? <DewdropLoader size="sm" /> : <CommunityButton label={confirming ? "确认保存" : "下一步"} primary onPress={() => void save()} />}
        </> : error ? <CommunityButton label="重试" onPress={() => retry(n => n + 1)} /> : <DewdropLoader size="sm" />}
      {error !== "" && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
    </View>
  </BottomSheet>;
}
