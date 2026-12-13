import { useEffect, useState } from "react";
import { Text } from "react-native";
import { BottomSheet } from "../components/BottomSheet";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { useSkin } from "../theme/SkinProvider";

const channels = [
  { topic: "晒小家", icon: "home-outline", hint: "看看大家的房间和自建小家" },
  { topic: "外观分享", icon: "color-palette-outline", hint: "主题、壁纸和聊天气泡" },
  { topic: "小家教程", icon: "book-outline", hint: "接入、部署与迁移经验" },
  { topic: "小家求助", icon: "help-circle-outline", hint: "交流使用中遇到的问题" },
] as const;

export function CreationHub({ visible, close, browse, compose, skills }: {
  visible: boolean;
  close: () => void;
  browse?: (topic: string) => void;
  compose?: (topic: string) => void;
  skills?: () => void;
}) {
  const { ui } = useSkin();
  const [writing, setWriting] = useState(false);
  useEffect(() => { if (visible) setWriting(false); }, [visible]);
  return <BottomSheet visible={visible} settled title={writing ? "选择发布话题" : "创作广场"} onClose={close}>
    {dismiss => <>
      <GlassSettingsGroup title={writing ? "话题可以在发布前修改" : "社区话题"}>
        {channels.map(channel => <GlassSettingsRow key={channel.topic} kind="link" icon={channel.icon}
          label={channel.topic} subtitle={channel.hint}
          onPress={() => dismiss(() => (writing ? compose : browse)?.(channel.topic))} />)}
        {skills && <GlassSettingsRow kind="link" icon="sparkles-outline" label="技能广场"
          subtitle="浏览、启用技能或提交作品" onPress={() => dismiss(skills)} />}
      </GlassSettingsGroup>
      {compose && <GlassSettingsRow kind="action" label={writing ? "返回浏览" : "发布作品或提问"}
        icon={writing ? "arrow-back-outline" : "create-outline"} onPress={() => setWriting(value => !value)} />}
      {writing && <Text style={{ color: ui.muted }}>分享作品请注明作者、原作链接、适用版本与授权范围。发图前请遮住密钥和私人记录。</Text>}
    </>}
  </BottomSheet>;
}
