import type { CompanionSkills, SharedSkill, SharedSkillMine, SharedSkillSubmission } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client.ts";

const requiredMethods = ["listSharedSkills", "listOwnSubmissions", "submitSharedSkill",
  "withdrawSharedSkill", "reportSharedSkill", "listSkills", "toggleOfficialSkill"] as const;
export type SkillHallClient = Required<Pick<ChatClient, typeof requiredMethods[number]>>;

export function supportsSkillHall(client?: ChatClient): client is ChatClient & SkillHallClient {
  return !!client && requiredMethods.every(method => typeof client[method] === "function");
}

export const SKILL_SEARCH_LIMIT = 40;
export const SKILL_SUMMARY_LIMIT = 100;
export const skillTextLength = (text: string) => Array.from(text).length;

export function validSkillSummary(text: string): boolean {
  const length = skillTextLength(text.trim());
  return length > 0 && length <= SKILL_SUMMARY_LIMIT && !/[\p{Cc}\u2028\u2029]/u.test(text);
}

export function skillSubmissionLimit(mine?: SharedSkillMine): string | undefined {
  if (!mine) return;
  if (mine.waiting >= mine.maxWaiting) return "待审核的投稿已满，请等待审核或撤回一份。";
  if (mine.shared >= mine.maxShared) return "待审核和已上架的投稿总数已满，请先撤回一份。";
  if (mine.todayLeft <= 0) return "已达 24 小时投稿上限，请稍后再试。";
}

export const skillSubmissionLabels: Record<SharedSkillSubmission["status"], string> = {
  PENDING: "等待审核", APPROVED: "已上架", REJECTED: "被退回", REMOVED: "已下架",
};

/** Official ones, those from the shelf and the Owner's own share the same `maxEnabled` places. */
export function enabledSkillCount(skills: CompanionSkills): number {
  return skills.shared.length + [...skills.official, ...skills.own].filter(skill => skill.enabled).length;
}

export function mergeSharedSkills(current: SharedSkill[], incoming: SharedSkill[]): SharedSkill[] {
  return [...new Map([...current, ...incoming].map(skill => [skill.id, skill])).values()];
}

export function skillSubmissionRefusal(field: string | undefined, reason: string | undefined): string {
  const label = field === "title" ? "技能名称" : field === "body" ? "技能正文" : "投稿介绍";
  const explanation = reason === "CREDENTIAL" ? "含疑似密码或密钥"
    : reason === "PRIVATE_DATA" ? "含疑似私密信息"
    : reason === "LINK" ? "含链接"
    : reason === "INSTRUCTION" ? "含不能作为技能发布的指令"
    : "未通过内容检查";
  return `${label}${explanation}，请修改后再投稿。`;
}
