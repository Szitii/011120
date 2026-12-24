import { persistenceError, type SqlExecutor } from "../persistence/postgres/types.ts";
import type { ContentPort, Outcome, Surface } from "./guard.ts";
import type { ContentCategory } from "./rules.ts";

/** The content rules' part of the database (migration 0136), as the signed-in Owner. */
export class PostgresContentAdapter implements ContentPort {
  readonly #executor: SqlExecutor;
  constructor(executor: SqlExecutor) { this.#executor = executor; }

  async sexualBlock(): Promise<boolean> {
    const result = await this.#executor.query<{ on: boolean }>("select public.content_sexual_block() as on", []).catch(error => { throw persistenceError(error); });
    return result.rows[0]?.on === true;
  }

  async note(surface: Surface, category: ContentCategory, outcome: Outcome, itemId: string | null): Promise<void> {
    await this.#executor.query("select public.content_note($1,$2,$3,$4)", [surface, category, outcome, itemId]).catch(error => { throw persistenceError(error); });
  }

  async persona(companionId: string): Promise<{ document?: unknown } | null> {
    const result = await this.#executor.query<{ payload: { document?: unknown } }>("select public.persona_get($1) as payload", [companionId]).catch(error => {
      const problem = persistenceError(error);
      // None of the Owner's: the route the text is for says so.
      if (problem.code === "NOT_FOUND") return null;
      throw problem;
    });
    return result?.rows[0]?.payload ?? null;
  }
}
