import { useState } from "react";
import type { AgeGate } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { AccessPage, type WayOut } from "./AccessPage";
import { BirthDateSheet } from "./BirthDateSheet";
import { useBirthDate } from "./useBirthDate";

export function AgeAccessScreen({ gate, clearPending, onRetry, ...wayOut }: WayOut & {
  gate: AgeGate;
  clearPending?: () => Promise<void>;
  onRetry: () => void;
}) {
  const { client } = wayOut;
  const [filling, setFilling] = useState(false);
  const missing = gate === "BIRTH_DATE_REQUIRED";
  const canFill = missing && !!client?.ownerBirthDate && !!client.saveOwnerBirthDate;
  const birth = useBirthDate(client, false, undefined, clearPending);

  return <AccessPage {...wayOut} onRetry={onRetry} title={missing ? "确认你的年龄" : "当前账号暂不能使用"}
    text={missing
      ? "本应用仅向年满 18 周岁的用户开放。请填写真实出生日期。如果已在其他设备填写，点「重新检查」即可。"
      : "根据已填写的生日，你还未满 18 周岁。如果生日填错了，请联系官方支持。"}>
    {busy => canFill && <>
      <CommunityButton primary disabled={busy} label="填写生日" onPress={() => setFilling(true)} />
      {filling && <BirthDateSheet value={birth.value} reload={birth.reload} onAlreadySet={onRetry}
        onSave={async date => { await birth.save(date); onRetry(); }} onClose={() => setFilling(false)} />}
    </>}
  </AccessPage>;
}
