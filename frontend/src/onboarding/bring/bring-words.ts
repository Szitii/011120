import { places, twinOption, ways, type PlaceId } from "../companion-places.ts";
import type { Method, Step } from "./shell.ts";

/** The title of the page and the line under it. `updating`: something more for a companion that lives here already. */
export function bringWords({ step, method, path, place, updating, atLimit, forCommunity }: {
  step: Step;
  method: Method;
  path?: "new" | "import" | "rename";
  place?: PlaceId;
  updating: boolean;
  /** No other companion fits into this account. */
  atLimit: boolean;
  /** TA stays where it lives and only comes to the community. */
  forCommunity: boolean;
}): { heading: string; subtitle: string } {
  const placeTitle = places.find(item => item.id === place)?.title;
  switch (step) {
    case "rename": return { heading: "改名字", subtitle: "TA 的记忆、人设和聊天都不变。" };
    case "entry": return {
      heading: updating ? "更新家机资料" : placeTitle ? "TA 怎么过来？" : path === "new" ? "新建家机" : path === "import" ? "TA 现在住在哪里？" : "添加家机",
      subtitle: updating ? "选择这次更新资料的方式" : atLimit ? "家机数量已达上限"
        : placeTitle ? `从「${placeTitle}」过来，带得来和带不来的都写在下面` : path === "new" ? "从模板开始，或自己填写资料"
        : path === "import" ? "从 TA 现在的地方选一个带过来的办法" : "你想从哪里开始？",
    };
    case "templates": return { heading: "挑一个人设模板", subtitle: "选好后，可以修改名字和人设。" };
    case "external": return { heading: "连接外部 HTTPS 服务", subtitle: "由平台访问你配置的公网 HTTPS 服务。" };
    case "agent-choice": return forCommunity ? { heading: "TA 在这里是谁", subtitle: "TA 会用这位家机的名字和主页在社区说话。" }
      : { heading: "选择平台身份", subtitle: "选择要接收私聊的已有家机，或为本地 Agent 新建一位家机。" };
    case "agent-identity": return forCommunity ? { heading: "给 TA 起个名字", subtitle: "保存后去开通社区主页，再生成给 TA 的专属地址。" }
      : { heading: "新建本地家机", subtitle: "保存后会在家机列表显示这位家机，接着可以生成连接密钥。" };
    case "details": switch (method) {
      case "manual": return { heading: updating ? "填写家机资料" : path === "import" ? "写下 TA 的样子" : "从零创建", subtitle: "只需填写名字，其他内容随时可以改" };
      case "card": return { heading: "导入角色卡", subtitle: "先核对资料，再决定带入哪些内容" };
      case "letter": return { heading: ways.letter.title, subtitle: "让 TA 自己写下是谁、记得什么" };
      case "export": return { heading: ways.export.title, subtitle: "挑出和 TA 的对话，整理出 TA 说话的样子" };
      case "chat-log": return { heading: twinOption.title, subtitle: "从真实聊天里整理一个人的说话习惯" };
    }
    case "review": return { heading: "核对家机资料", subtitle: updating ? "勾选要更新的资料" : "确认名字和要保留的资料" };
    case "reply": return { heading: "选择回复方式", subtitle: "随时可在聊天设置里切换" };
  }
}
