import { useEffect, useRef, useState } from "react";
import { Keyboard, Text } from "react-native";
import type { OwnerBirthDate } from "../../../contracts/chat";
import { ApiProblemError } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { useSkin } from "../theme/SkinProvider";
import { BirthDateField } from "./BirthDateField";
import { checkBirthDate, INVALID_BIRTH_DATE } from "./birth-date";

export function BirthDateSheet({ value, reload, onSave, onClose }: {
  value?: OwnerBirthDate; reload: () => Promise<void>; onSave: (date: string) => Promise<void>; onClose: () => void;
}) {
  const { ui } = useSkin();
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (value) return;
    let current = true;
    void reload().catch(() => { if (current) setError("暂时无法读取生日，可以稍后再试。"); });
    return () => { current = false; };
  }, [reload, value]);
  async function save() {
    if (!value || value.birthDate || pending.current) return;
    if (checkBirthDate(date) === "invalid") { setError(INVALID_BIRTH_DATE); return; }
    Keyboard.dismiss();
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(date);
      onClose();
    } catch (failure) {
      if (failure instanceof ApiProblemError && failure.code === "BIRTH_DATE_SET") {
        setError("生日已经设置。如需更正，请联系官方支持。");
        void reload().catch(() => undefined);
      } else setError("暂时无法保存生日，请重试。");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return <BottomSheet visible glass avoidKeyboard title="生日" onClose={() => { if (!saving) onClose(); }}>
    {value?.birthDate ? <Text style={{ color: ui.ink }}>{value.birthDate} · 如需更正，请联系官方支持。</Text>
      : value ? <>
        <Text style={{ color: ui.muted }}>生日用于私信年龄保护，保存后可通过官方支持更正。</Text>
        <BirthDateField value={date} editable={!saving} onChange={setDate} />
        {saving ? <DewdropLoader size="sm" /> : <CommunityButton label="保存" primary onPress={() => void save()} />}
      </> : error ? <CommunityButton label="重试" onPress={() => void reload().catch(() => undefined)} /> : <DewdropLoader size="sm" />}
    {error !== "" && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
  </BottomSheet>;
}
