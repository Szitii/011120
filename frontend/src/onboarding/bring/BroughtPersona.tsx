import { ScrollView, Text } from "react-native";
import type { PersonaTemplateList } from "../../../../contracts/chat";
import type { ChatClient } from "../../chat/client";
import { PersonaSettings } from "../../chat/PersonaSettings";
import { useSettingsResource } from "../../chat/useSettingsResource";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, createStyles } from "../BringControls";
import type { BroughtCompanion } from "./useImportReview";

/** The persona of the companion that was just made from a template, still open to changes. */
export function BroughtPersona({ imported, client, listTemplates, onDone }: {
  imported: BroughtCompanion;
  client: ChatClient;
  listTemplates?: () => Promise<PersonaTemplateList>;
  onDone: () => void;
}) {
  const s = useThemedStyles(createStyles);
  const persona = useSettingsResource(imported.identity.companionId, client.getPersona);
  return <ScrollView contentContainerStyle={s.page}>
    <Text accessibilityRole="header" style={s.title}>{imported.identity.displayName} 的人设</Text>
    <Text style={s.body}>家机已创建。点开正文或示例对话可以继续编辑。</Text>
    <PersonaSettings
      client={client}
      companionId={imported.identity.companionId}
      resource={persona}
      provenance={imported.provenance}
      listTemplates={listTemplates}
    />
    <BringButton label="继续" onPress={onDone} />
  </ScrollView>;
}
