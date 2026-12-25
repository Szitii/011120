import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { LocalDataChoice } from "../auth/account-data";
import type { ChatDraftStore } from "../chat/draftStore";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassSettingsRow } from "../components/GlassSettingsGroup";

/** What signing out takes away, said before it happens, and the choice to erase the album as well: off each time it opens. */
export function SignOutSheet({ visible, outbox, onClose, onSignOut }: {
  visible: boolean;
  outbox: ChatDraftStore["outbox"];
  onClose: () => void;
  onSignOut: (localData: LocalDataChoice) => void;
}) {
  const hasUnsent = useSyncExternalStore(outbox.subscribe, outbox.hasUnsent, outbox.hasUnsent);
  const [eraseLocal, setEraseLocal] = useState(false);
  useLayoutEffect(() => { if (visible) setEraseLocal(false); }, [visible]);
  return (
    <GlassConfirmSheet
      visible={visible}
      title="退出登录"
      message={hasUnsent
        ? "还有消息或附件未确认送达，退出后不会再发，已发出的请求仍可能送达。聊天和动态草稿、聊天记录缓存和图片缓存也会清除。建议先返回会话检查。"
        : "退出会清除这台手机上的待发消息、聊天和动态草稿、聊天记录缓存和图片缓存。请先保存需要保留的文字。"}
      confirmLabel={hasUnsent ? "仍然退出" : "确认退出"}
      cancelLabel="取消"
      danger
      onClose={onClose}
      onConfirm={() => {
        onClose();
        onSignOut(eraseLocal ? "erase" : "keep");
      }}
    >
      <GlassSettingsRow kind="content" label="一并删除相册和布置" last
        subtitle={eraseLocal ? "小家相册、收藏的表情、房间布置和聊天外观会从这台手机删除，无法恢复。需要的照片请先保存到系统相册。"
          : "小家相册、收藏的表情、房间布置和聊天外观只存在这台手机上，默认保留，重新登录后还能看到。共用或转手手机时请打开。"}>
        <ElasticSwitch accessibilityLabel="一并删除小家相册、收藏的表情、房间布置和聊天外观" value={eraseLocal} onValueChange={setEraseLocal} />
      </GlassSettingsRow>
    </GlassConfirmSheet>
  );
}
