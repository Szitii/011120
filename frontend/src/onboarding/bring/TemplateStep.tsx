import { useEffect, useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import type { PersonaTemplate } from "../../../../contracts/chat";
import { DewdropLoader } from "../../components/DewdropLoader";
import { OpensInSight } from "../../components/KeyboardSafeFormView";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, BringField, Choice, GlassCard, createStyles } from "../BringControls";
import { importCardName, type SendableCard } from "../import-card";
import { templatePreview } from "../template-preview";
import type { BringShell, Step } from "./shell";

/** 挑一个人设模板: `initialId` was picked in the plaza, so this page is where it starts. */
export function useTemplates({ api, mounted, run, say, goTo }: BringShell, { initialId: initialTemplateId, canCreate, submitCard }: {
  initialId?: string;
  canCreate: boolean;
  submitCard: (card: SendableCard, returnTo: Step) => Promise<void>;
}) {
  const [templates, setTemplates] = useState<PersonaTemplate[]>();
  const [template, setTemplate] = useState<PersonaTemplate>();
  const [templateNames, setTemplateNames] = useState<Record<string, string>>({});
  const templateName = template ? templateNames[template.id] ?? importCardName(template.card) : "";

  const openedFromPlaza = useRef(false);
  useEffect(() => {
    if (!initialTemplateId || !canCreate || !api.listPersonaTemplates || openedFromPlaza.current) return;
    openedFromPlaza.current = true;
    goTo("templates");
    loadTemplates();
  }, [initialTemplateId, canCreate, api]);

  function loadTemplates() {
    if (!api.listPersonaTemplates) return;
    const list = api.listPersonaTemplates.bind(api);
    void run(async () => {
      const result = await list();
      if (!mounted.current) return;
      const chosen = result.items.find(item => item.id === initialTemplateId);
      if (initialTemplateId && !chosen) say("原模板已不可用，请重新选择。");
      setTemplate(chosen);
      setTemplates(chosen ? [chosen, ...result.items.filter(item => item.id !== chosen.id)] : result.items);
    });
  }

  function submit(preview: ReturnType<typeof templatePreview>) {
    if (!template) return;
    const { card } = template;
    Keyboard.dismiss();
    void run(() => submitCard({ card: { ...card, data: {
      name: templateName.trim(), description: preview.description, personality: preview.personality,
      ...(preview.examples && { mes_example: preview.examples }),
    } }, notes: [], lengths: {} }, "templates"));
  }

  return {
    items: templates, chosen: template, name: templateName, load: loadTemplates, submit,
    choose: (item: PersonaTemplate) => { setTemplate(item); say(""); },
    rename: (item: PersonaTemplate, name: string) => setTemplateNames(previous => ({ ...previous, [item.id]: name })),
    open: () => { goTo("templates"); setTemplate(undefined); loadTemplates(); },
    dirty: templates?.some(item => templateNames[item.id] !== undefined && templateNames[item.id] !== importCardName(item.card)) ?? false,
    clear: () => { setTemplate(undefined); setTemplateNames({}); },
  };
}

export function TemplateStep({ templates: { items, chosen, name, load, choose, rename, submit }, shell: { busy, pending } }: { templates: ReturnType<typeof useTemplates>; shell: BringShell }) {
  const s = useThemedStyles(createStyles);
  return <>
    {busy && !items && <DewdropLoader size="sm" accessibilityLabel="正在读取人设模板" />}
    {!busy && !items && <BringButton label="重试读取模板" onPress={load} />}
    {items?.length === 0 && <Text style={s.body}>暂时没有可选模板。</Text>}
    {items?.map(item => {
      const preview = templatePreview(item);
      const selected = chosen?.id === item.id;
      return <View key={item.id} style={s.field}>
        <Choice icon={preview.icon} title={item.title} description={preview.tag} quote={preview.opening}
          selected={selected} onPress={() => { if (!pending.current && !selected) choose(item); }} />
        {selected && <OpensInSight><GlassCard>
          <BringField label="名字" value={name} onChangeText={value => rename(item, value)} editable={!busy} maxLength={200} />
          <BringButton label="核对模板资料" disabled={busy || !name.trim()}
            onPress={() => submit(preview)} />
        </GlassCard></OpensInSight>}
      </View>;
    })}
  </>;
}
