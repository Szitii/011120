import { GlassConfirmSheet } from "../../components/GlassConfirmSheet";
import { firstDraftLine } from "./draft-content";
import type { useDraftSwitch } from "./useDraftSwitch";

/** What is asked before a draft is left, replaced or deleted. */
export function DraftQuestions({ box, busy }: { box: ReturnType<typeof useDraftSwitch>; busy: boolean }) {
  return <>
    <GlassConfirmSheet
      visible={box.closing}
      title="要保存这条草稿吗？"
      message={box.exitError || "保存后可在右上角「草稿」中随时继续编辑。"}
      confirmLabel="保存草稿"
      discardLabel="不保存"
      cancelLabel="继续编辑"
      busy={busy}
      onConfirm={() => void box.exit(true)}
      onDiscard={() => void box.exit(false)}
      onClose={() => {
        if (!busy) { box.setClosing(false); box.setExitError(""); }
      }}
    />

    <GlassConfirmSheet
      visible={Boolean(box.switchTarget)}
      title="替换当前编辑内容？"
      message="当前编辑区有未保存改动，加载草稿前可先保存为草稿。"
      confirmLabel="保存并切换"
      discardLabel="直接替换"
      cancelLabel="继续编辑"
      busy={busy}
      onConfirm={() => void box.confirmSwitch(true)}
      onDiscard={() => void box.confirmSwitch(false)}
      onClose={() => {
        if (!busy) box.cancelSwitch();
      }}
    />

    <GlassConfirmSheet
      visible={!!box.deleteTarget}
      title="删除这篇草稿？"
      message={box.deleteTarget ? "「" + Array.from(firstDraftLine(box.deleteTarget.text)).slice(0, 24).join("") + "」删除后无法恢复。" : ""}
      confirmLabel="删除草稿"
      danger
      busy={busy}
      onConfirm={() => void box.confirmDelete()}
      onClose={box.cancelDelete}
      onDismiss={box.deleteClosed}
    />
  </>;
}
