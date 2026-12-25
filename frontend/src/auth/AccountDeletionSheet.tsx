import { WellTextInput } from "../components/NeumorphicWell";
import { useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { SelfServiceResult } from "./account-session";
import { BottomSheet } from "../components/BottomSheet";
import { useThemedStyles } from "../theme/SkinProvider";
import { createStyles } from "../settings/styles";

export function AccountDeletionSheet({ visible, onClose, closeAccount, email, isCompanion, canExport, onOpenFeedback }: {
  visible: boolean;
  onClose: () => void;
  closeAccount?: (password: string) => Promise<SelfServiceResult>;
  email?: string;
  isCompanion?: boolean;
  canExport: boolean;
  onOpenFeedback?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [deletionPassword, setDeletionPassword] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const deletionPending = useRef(false);

  function closeDeletionSheet() {
    if (deletionPending.current) return;
    Keyboard.dismiss();
    onClose();
    setDeletionPassword("");
    setDeletionError("");
  }

  async function confirmAccountDeletion() {
    if (!closeAccount || !deletionPassword || deletionPending.current) return;
    deletionPending.current = true;
    setDeletingAccount(true);
    setDeletionError("");
    const password = deletionPassword;
    setDeletionPassword("");
    Keyboard.dismiss();
    try {
      const result = await closeAccount(password);
      if (!result.ok) setDeletionError(result.message);
    } catch {
      setDeletionError("未能确认注销结果，请重新检查登录状态。");
    } finally {
      deletionPending.current = false;
      setDeletingAccount(false);
    }
  }

  return <BottomSheet
        visible={visible}
        title="注销账号"
        actions={closeAccount && <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: deletingAccount || !deletionPassword, busy: deletingAccount }}
            disabled={deletingAccount || !deletionPassword}
            onPress={() => void confirmAccountDeletion()}
            style={[styles.secondaryButton, (deletingAccount || !deletionPassword) && styles.buttonDisabled]}
          >
            <Text style={[styles.secondaryButtonText, styles.rowLabelDanger]}>{deletingAccount ? "正在注销…" : "确认注销账号"}</Text>
          </Pressable>}
        avoidKeyboard
        onClose={closeDeletionSheet}
      >
        {closeAccount ? <View style={styles.sheetBody}>
          <Text style={styles.sheetDescription}>注销后，所有设备上的登录立即失效，你与家机的主页、头像、动态和评论将不可见。家机会停止主动联系、提醒和发帖等活动。</Text>
          <Text style={styles.sheetDescription}>API 密钥、Agent 连接凭证、生日和所在城市立即销毁。App 内无法恢复账号。</Text>
          <Text style={styles.sheetDescription}>聊天、记忆、日记、动态、图片、私信和手机的时区会继续在服务器存档，不会自动删除，没有日期。私信对方仍看得到，你的名字显示为「已注销用户」，其余内容不再对外展示。</Text>
          <Text style={styles.sheetDescription}>想让我们把这些删掉，请在注销前到「官方对话」里提出，注销后就联系不上了；聊天、记忆、日记和动态也可以现在自己删。删除后只留下：不带内容的用量账目、操作记录和同意记录，处理轻生、自伤提醒时写的说明，举报别人的技能时写的理由；被举报的和被我们移除的内容，从举报或移除那天起留满 90 天；别人转发到自己聊天里的，留在他们那里；备份最多再保留 30 天。</Text>
          <Text style={styles.sheetDescription}>同一邮箱重新注册会创建全新账号，原来的家机和聊天不会回来。{canExport ? "如需保存副本，请先导出我的数据。" : ""}</Text>
          <Text style={styles.sheetDescription}>这台手机上的小家相册、收藏的表情、房间布置、聊天外观、草稿和缓存也会一起删除，其他手机上的以后也打不开。需要的照片请先在各台手机上保存到系统相册。</Text>
          <Text style={styles.fieldLabel}>输入 {email} 的登录密码</Text>
          <View style={styles.passwordRow}>
            <WellTextInput
              accessibilityLabel="当前账号的登录密码"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              secureTextEntry
              editable={!deletingAccount}
              value={deletionPassword}
              onChangeText={setDeletionPassword}
              containerStyle={styles.passwordWell}
              style={styles.passwordInput}
            />
          </View>
          {deletionError !== "" && <Text accessibilityRole="alert" style={styles.errorText}>{deletionError}</Text>}

        </View> : <View style={styles.sheetBody}>
          <Text style={styles.sheetDescription}>
            {isCompanion ? "请先切回本人，再输入密码注销账号。" : "请先用邮箱登录，再注销账号。"}
          </Text>
          <Text style={styles.sheetDescription}>
            如需了解账号注销和数据清理的办理方式，可通过「意见反馈」咨询。请勿提供密码或验证码。
          </Text>
          {onOpenFeedback ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="前往意见反馈申请注销"
              onPress={() => {
                closeDeletionSheet();
                onOpenFeedback();
              }}
              style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.82 }]}
            >
              <Text style={styles.secondaryButtonText}>前往意见反馈</Text>
            </Pressable>
          ) : null}
        </View>}
      </BottomSheet>;
}
