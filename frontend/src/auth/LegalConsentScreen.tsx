import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaView } from "../components/SafeArea";
import type { LegalDocument } from "../../../contracts/legal";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { DewdropLoader } from "../components/DewdropLoader";
import { useSkin } from "../theme/SkinProvider";
import { AccessPage, type WayOut } from "./AccessPage";
import { LegalConsentBoxes } from "./LegalConsentBoxes";
import type { LegalConsent } from "./useLegalConsent";

/** In place of the app while a paper in force has not been agreed to. */
export function LegalConsentScreen({ consent, ...wayOut }: WayOut & { consent: LegalConsent }) {
  const { ui } = useSkin();
  const [agreed, setAgreed] = useState<LegalDocument[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const { gate, recheck } = consent;

  async function agree(documents: readonly LegalDocument[]) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await consent.agree(documents);
    } catch (failure) {
      // The version in force changed while this one was being read.
      if (failure instanceof ApiProblemError && failure.status === 409) recheck();
      else setError(safeClientMessage(failure).title);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  function page() {
    switch (gate?.kind) {
      case "update-app": return <AccessPage {...wayOut} onRetry={recheck} title="协议版本对不上"
        text="这个版本的 App 里没有现在生效的那一版协议，没法给你看，也就不能请你同意。请更新 App 后再打开；已经是最新版的话，请稍后重新检查。" />;
      case "unknown": return <AccessPage {...wayOut} onRetry={recheck} title="暂时无法确认协议状态"
        text="需要先确认你同意了最新的协议才能继续使用。请检查网络后重新检查。" />;
      case "ask": {
        const { documents, required } = gate;
        const ready = documents.every(document => agreed.includes(document));
        return <AccessPage {...wayOut} title="请先阅读并同意"
          text={required ? "继续使用前，需要你阅读并同意下面的协议。不同意也可以导出数据、退出登录或注销账号。"
            : "下面的协议有你还没有同意过的版本，请阅读后勾选。现在先不同意也能继续用，之后会要求同意才能继续。"}>
          {busy => <>
            <LegalConsentBoxes documents={documents} agreed={agreed} disabled={busy || saving}
              onChange={next => { setAgreed(next); setError(""); }} />
            {error !== "" && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
            <CommunityButton primary disabled={busy || saving || !ready} label={saving ? "正在提交…" : "同意并继续"}
              onPress={() => void agree(documents)} />
            {!required && <CommunityButton disabled={busy || saving} label="以后再说" onPress={() => consent.putOff(documents)} />}
          </>}
        </AccessPage>;
      }
      default: return <View style={{ flex: 1, justifyContent: "center" }}>
        <DewdropLoader size="sm" accessibilityLabel="正在确认协议状态" />
      </View>;
    }
  }

  return <SafeAreaView style={{ flex: 1 }}>
    <AmbientBackdrop />
    {page()}
  </SafeAreaView>;
}
