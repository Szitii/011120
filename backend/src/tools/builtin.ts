/**
 * The platform's own tools (内置工具): computed on this server, with nothing to connect, nothing
 * sent anywhere and nothing to confirm.
 *
 * A built-in tool is carried by an official skill (companion_private.skills.tool, set by a
 * migration only). A Companion has it while it has that skill on, so the operators switch a tool
 * off by taking its skill off the shelf. The switch COMPANION_TOOLS is not asked: that one is for
 * the tool servers Owners connect (box.ts).
 *
 * A request that declares functions cannot also declare the provider's web search, and pays for
 * the functions' descriptions. So a built-in tool is declared only while the talk is about it.
 */
import type { ChatClaim, SkillNote } from "../chat/port.ts";
import { BAZI_TOOL, baziChart } from "./bazi.ts";
import type { Toolbox, ToolSpec } from "./box.ts";

/** By the key a skill carries: the tool, the words that show the talk is about it, and what computes its answer from the parsed arguments. */
const BUILT_IN: Readonly<Record<string, { spec: ToolSpec; about: RegExp; run: (args: unknown, now: Date) => string }>> = {
  bazi: { spec: BAZI_TOOL, about: /八字|排盘|命盘|命格|命理|四柱|生辰|算.{0,3}命|大运|流年|日主/, run: baziChart },
};
/** The talk is the latest messages of either side; the one being answered is among them. */
const RECENT_MESSAGES = 8;

/**
 * The built-in tools the turn's skills carry and its talk is about, or undefined when there are
 * none. `called` is told of each call made. `used` stays at nothing: it counts calls to tool servers.
 */
export function builtinTools(skills: readonly SkillNote[], turn: Pick<ChatClaim, "history">, called?: (toolKey: string) => void,
  now: () => Date = () => new Date()): Toolbox | undefined {
  const talk = turn.history.slice(-RECENT_MESSAGES).map(message => message.body ?? "").join("\n");
  const tools = [...new Set(skills.flatMap(skill => skill.tool ?? []))].flatMap(key => {
    const tool = BUILT_IN[key];
    return tool !== undefined && tool.about.test(talk) ? [{ key, tool }] : [];
  });
  if (tools.length === 0) return undefined;
  return {
    used: { calls: 0, asked: false },
    specs: tools.map(({ tool }) => tool.spec),
    async call(name, argumentsJson) {
      const entry = tools.find(({ tool }) => tool.spec.name === name);
      if (entry === undefined) return "没有这个工具。只能用这次给你的工具。";
      try {
        let args: unknown;
        try { args = JSON.parse(argumentsJson); } catch { args = undefined; }
        const result = entry.tool.run(args, now());
        called?.(entry.key);
        return result;
      } catch {
        return "这个工具现在用不了。请照实告诉主人，不要自己编结果。";
      }
    },
  };
}

/** One toolbox of the built-in tools and those of the Owner's tool servers: a call goes to the built-in one that has the name, else to the servers'. */
export function joinTools(own: Toolbox | undefined, servers: Toolbox | undefined): Toolbox | undefined {
  if (own === undefined || servers === undefined) return own ?? servers;
  return {
    used: servers.used,
    specs: [...own.specs, ...servers.specs],
    call: (name, argumentsJson, signal) => (own.specs.some(spec => spec.name === name) ? own : servers).call(name, argumentsJson, signal),
  };
}
