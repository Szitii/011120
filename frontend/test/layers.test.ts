import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";

/**
 * The folders of src/, lowest first. A file imports from its own row and the rows above it here, never from a row
 * below: what is shared can then be used without pulling a page along. Folders that do not exist yet are where
 * shared files of `chat`, `messages`, `onboarding`, `settings` and `community` will go. Types cost nothing and are not counted.
 */
const ROWS = [
  ["contracts.ts", "app-version.ts", "utils", "theme"],
  ["state", "api"],
  ["components", "errors", "media"],
  ["conversations"],
  ["share", "companions"],
  ["community", "home", "room", "diary", "album", "wallet", "feedback", "push", "legal", "auth"],
  ["chat", "dms", "messages", "onboarding", "settings", "plaza"],
  ["shell", "adapters", "media.ts", "App.tsx"],
];

/** Imports that still point the wrong way. Take a line out when its import is gone; never add one: put the shared part lower. */
const STILL_UPWARD: Record<string, readonly string[]> = {
  "src/auth/AccessPage.tsx": ["src/settings/account-export.ts"],
  "src/auth/AccountDeletionSheet.tsx": ["src/settings/styles.ts"],
  "src/auth/AccountScreen.tsx": ["src/settings/legal-documents.ts"],
  "src/auth/LegalConsentBoxes.tsx": ["src/settings/LegalScreen.tsx"],
  "src/auth/account-data.ts": ["src/chat/favorite-emoji-index.ts"],
  "src/auth/legal-consent.ts": ["src/settings/legal-documents.ts"],
  "src/auth/supabase.ts": ["src/settings/account-wipe.ts"],
  "src/community/AgentDraftsScreen.tsx": ["src/messages/message-refinements.ts"],
  "src/community/CommunityScreen.tsx": ["src/dms/permission.ts"],
  "src/community/CommunityShareSheet.tsx": [
    "src/dms/client.ts", "src/dms/permission.ts", "src/dms/useDmDirectory.ts",
    "src/messages/ConversationPreview.ts", "src/messages/useDmPages.ts"],
  "src/community/CreationPlazaScreen.tsx": ["src/adapters/real-api.ts"],
  "src/components/PresetAvatarPicker.tsx": ["src/onboarding/card-picture.ts"],
  "src/components/UnifiedProfileView.tsx": ["src/community/FollowCapsule.tsx", "src/community/social-display.ts"],
  "src/diary/DiaryPaper.tsx": ["src/chat/ai-identity.ts"],
  "src/diary/DiaryScreen.tsx": ["src/chat/ai-identity.ts"],
  "src/feedback/FeedbackScreen.tsx": ["src/chat/draftStore.ts", "src/messages/chat-preference-model.ts", "src/messages/chat-preferences.ts"],
  "src/home/ImmersiveChatOverlay.tsx": [
    "src/chat/ChatHistoryImage.tsx", "src/chat/ai-identity.ts", "src/chat/chat-content.ts",
    "src/chat/chat-recall.ts"],
  "src/home/PrivateHomeScreen.tsx": ["src/chat/useHomeAction.ts", "src/onboarding/companion-provenance.ts", "src/onboarding/companion-setup.ts"],
  "src/home/useRoomLocalArtwork.ts": ["src/adapters/real-api.ts"],
  "src/push/useReminderNotices.ts": ["src/chat/reminders.ts"],
  "src/state/ConnectionBanner.tsx": ["src/components/TopGlassToast.tsx"],
  "src/state/UpdatePage.tsx": ["src/components/AmbientBackdrop.tsx", "src/components/GlassEmptyState.tsx"],
  "src/state/UsageReminder.tsx": ["src/components/GlassConfirmSheet.tsx"],
  "src/wallet/wallet.ts": ["src/chat/message-time.ts"],
};

const files = ["App.tsx", ...readdirSync(new URL("../src/", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter(file => /\.tsx?$/.test(file)).map(file => "src/" + file.replaceAll("\\", "/"))].sort();
const known = new Set(files);

/** The locked room canvas cannot move out of components/; it belongs to the home. */
const folder = (file: string) => file === "src/components/PearlInteractiveRoom.tsx" ? "home" : file.replace(/^src\//, "").split("/")[0]!;
const row = (file: string) => ROWS.findIndex(names => names.includes(folder(file)));

/** What a file loads when it runs, now or (`later`) with import(). */
function imports(file: string) {
  const found: { to: string; later: boolean }[] = [];
  const add = (from: ts.Expression | undefined, later = false) => {
    if (!from || !ts.isStringLiteral(from) || !from.text.startsWith(".")) return;
    const path = posix.join(posix.dirname(file), from.text);
    const to = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find(name => known.has(name));
    if (to) found.push({ to, later });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const names = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : undefined;
      if (!clause?.isTypeOnly && !(names?.length && !clause?.name && names.every(name => name.isTypeOnly))) add(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) add(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], true);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(new URL("../" + file, import.meta.url), "utf8"), ts.ScriptTarget.Latest));
  return found;
}

const graph = new Map(files.map(file => [file, imports(file)]));

test("引用只往下：上层的页面用下层的公用东西，不反过来", () => {
  assert.deepEqual(files.filter(file => row(file) < 0), [], "a new folder needs a place in ROWS");
  const upward: Record<string, string[]> = {};
  for (const [file, targets] of graph) {
    const above = [...new Set(targets.map(({ to }) => to))].filter(to => row(to) > row(file)).sort();
    if (above.length) upward[file] = above;
  }
  assert.deepEqual(upward, STILL_UPWARD);
});

test("文件不互相引用成一个圈", () => {
  const left = new Map([...graph].map(([file, targets]) => [file, targets.filter(({ later }) => !later).map(({ to }) => to)]));
  for (let before = -1; before !== left.size;) {
    before = left.size;
    const wanted = new Set([...left.values()].flat());
    for (const [file, targets] of left) if (!wanted.has(file) || !targets.some(to => left.has(to))) left.delete(file);
  }
  assert.deepEqual([...left.keys()], []);
});
