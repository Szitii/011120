import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";

const at = (file: string) => new URL("../" + file, import.meta.url);
const text = (file: string) => readFileSync(at(file), "utf8");

/** Where the parts of a page go when it is cut up: files, or folders with everything in them. Those not there yet are left out. */
const PARTS: Record<string, readonly string[]> = {
  "App.tsx": ["src/shell"],
  "src/auth/AccountGate.tsx": ["src/auth/AccountScreen.tsx", "src/auth/AuthFields.tsx", "src/auth/BrandMark.tsx", "src/auth/useAuthForm.ts",
    "src/auth/useAuthMotion.ts"],
  "src/chat/ChatScreen.tsx": ["src/chat/screen"],
  "src/community/CommunityScreen.tsx": ["src/community/useCommunityPage.ts", "src/community/usePostActions.tsx", "src/community/PageFrame.tsx",
    "src/community/PageList.tsx", "src/community/usePageErrors.tsx", "src/community/usePageRead.ts", "src/community/lists", "src/community/profile", "src/community/useFollow.tsx",
    "src/community/feed", "src/community/post"],
  "src/community/ComposePostScreen.tsx": ["src/community/compose"],
  "src/diary/DiaryScreen.tsx": ["src/diary/DiaryReader.tsx", "src/diary/DiaryBook.tsx", "src/diary/DiaryPaper.tsx", "src/diary/useDiary.ts",
    "src/diary/useDiaryShare.ts", "src/diary/usePageTurn.ts"],
  "src/messages/MessagesScreen.tsx": ["src/messages/ConversationList.tsx", "src/messages/ConversationMenus.tsx", "src/messages/ConversationRows.tsx",
    "src/messages/MessageRequests.tsx", "src/messages/ConversationSwipeRow.tsx"],
  "src/onboarding/BringCompanionScreen.tsx": ["src/onboarding/bring"],
  "src/settings/SettingsScreen.tsx": ["src/settings/PrivacySheet.tsx", "src/settings/PasswordSheet.tsx", "src/settings/CacheSheet.tsx",
    "src/settings/SignOutSheet.tsx", "src/settings/AppVersionRows.tsx", "src/auth/AccountDeletionSheet.tsx"],
};

/** A page and its parts as one text: what a test says about the page holds wherever its lines live. */
export function screen(file: string): string {
  return [file, ...(PARTS[file] ?? []).filter(part => existsSync(at(part)))].map(part => statSync(at(part)).isDirectory()
    ? readdirSync(at(part), { recursive: true, encoding: "utf8" }).filter(name => /\.tsx?$/.test(name)).sort().map(name => text(`${part}/${name}`)).join("\n")
    : text(part)).join("\n");
}
