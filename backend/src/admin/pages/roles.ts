/** Which pages and forms each role may use, and what it sees of a page that is written for all of them. */
import type { DataLevel } from "./shell.ts";

/** The pages and forms only a 主管 may use; a 客服 is answered 403 (the database refuses them too). */
export function supervisorOnly(method: string, path: string): boolean {
  if (method === "GET") return /^\/(models|billing|costs|stats|retention|funnel|system|prompts|kit|covenant|legal|badges|log)(\/|$)/.test(path);
  return path !== "/models/credit" && (/^\/owners\/[^/]+\/birth-date$/.test(path)
    || /^\/(models|billing|costs|prompts|kit|covenant|legal|badges|announcements|access\/limits|access\/[^/]+\/(approve|reject))(\/|$)/.test(path));
}
/** The page of what stays behind: for whoever was let in, 主管 or 客服 (the database refuses everybody else too). */
export const dataOnly = (path: string): boolean => /^\/data(\/|$)/.test(path);
/** The page without what this operator may not open: a 客服 the 主管's part, whoever was not let in 数据处理. */
export function forRole(page: string, supervisor: boolean, data: DataLevel = "NONE"): string {
  const mine = supervisor ? page : page.replace(/<!--boss-->[^]*?<!--\/boss-->/g, "");
  return data === "NONE" ? mine.replace(/<!--data-->[^]*?<!--\/data-->/g, "") : mine;
}
