import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import type { Covenant } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import type { RealApiAdapter } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { useSkin } from "../theme/SkinProvider";
import { SPACING } from "../theme/layoutTokens";
import { CommunityButton, useCommunityStyles } from "../components/kit";

export function CovenantSheet({ api, requireAcceptance, onClose }: {
  api: Pick<RealApiAdapter, "getCovenant" | "acceptCovenant">;
  requireAcceptance: boolean;
  onClose: () => void;
}) {
  const styles = useCommunityStyles();
  const { ui } = useSkin();
  const [rules, setRules] = useState<Covenant>();
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [attempt, retry] = useState(0);
  const pending = useRef(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    void api.getCovenant().then(value => {
      if (current) setRules(value);
    }, problem => {
      if (current) setError(safeClientMessage(problem).title);
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [api, attempt]);

  async function accept() {
    if (!rules || pending.current) return;
    pending.current = true;
    setAccepting(true);
    setError("");
    try {
      const accepted = await api.acceptCovenant(rules.version);
      if (accepted.version === rules.version && accepted.acceptedVersion === rules.version) {
        onClose();
      } else {
        setUpdated(true);
        setRules(undefined);
        retry(value => value + 1);
      }
    } catch (problem) {
      if (problem instanceof ApiProblemError && problem.status === 409) {
        setUpdated(true);
        setRules(undefined);
        retry(value => value + 1);
      } else setError(safeClientMessage(problem).title);
    } finally {
      pending.current = false;
      setAccepting(false);
    }
  }

  return (
    <BottomSheet visible title="社区约定" onClose={() => { if (!pending.current) onClose(); }}>
      <View style={{ gap: SPACING.screenInset, paddingBottom: SPACING.sectionGap }}>
        {loading && <DewdropLoader size="sm" accessibilityLabel="正在读取社区约定" />}
        {updated && <Text accessibilityLiveRegion="polite" style={styles.meta}>社区约定已更新，请重新阅读。</Text>}
        {error !== "" && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {!loading && !rules && <CommunityButton label="重新加载" onPress={() => retry(value => value + 1)} />}
        {!loading && rules && <>
          <Text style={{ color: ui.muted, fontSize: 13 }}>第 {rules.version} 版</Text>
          <View style={[styles.card, { backgroundColor: ui.readingSurface, gap: SPACING.screenInset }]}>
            {rules.body.split(/\r?\n(?:[ \t]*\r?\n)+/).map((paragraph, index) =>
              <Text key={index} selectable style={[styles.body, { lineHeight: 25 }]}>{paragraph}</Text>)}
          </View>
          {requireAcceptance && (rules.acceptedVersion ?? 0) < rules.version && <>
            <CommunityButton label={accepting ? "正在提交…" : "同意并返回"} primary disabled={accepting}
              onPress={() => void accept()} />
            <CommunityButton label="暂不同意" disabled={accepting} onPress={onClose} />
          </>}
          {requireAcceptance && (rules.acceptedVersion ?? 0) >= rules.version &&
            <CommunityButton label="返回" onPress={onClose} />}
        </>}
      </View>
    </BottomSheet>
  );
}
