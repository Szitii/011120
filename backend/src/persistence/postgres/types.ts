export interface SqlResult<Row extends Record<string, unknown>> { readonly rows: readonly Row[]; }
export interface SqlExecutor {
  query<Row extends Record<string, unknown>>(text: string, values: readonly unknown[]): Promise<SqlResult<Row>>;
}

export type PersistenceErrorCode =
  "NOT_FOUND" | "INVALID_INPUT" | "CONFLICT" | "FORBIDDEN" | "INVALID_STATE" | "DATABASE_UNAVAILABLE" | "DATABASE_ERROR";

export class PostgresPersistenceError extends Error {
  readonly code: PersistenceErrorCode;
  readonly sqlState?: string;
  /** Only where PostgreSQL itself refused: whether a function of ours did (`raise`), and not a constraint or a missing grant. */
  readonly byRule?: boolean;
  /** The function of ours it was in, as PostgreSQL names it. */
  readonly where?: string;

  constructor(code: PersistenceErrorCode, message: string, sqlState?: string, raised: { byRule?: boolean; where?: string | undefined } = {}) {
    super(message);
    this.name = "PostgresPersistenceError";
    this.code = code;
    if (sqlState !== undefined) this.sqlState = sqlState;
    if (raised.byRule !== undefined) this.byRule = raised.byRule;
    if (raised.where !== undefined) this.where = raised.where;
  }
}

// SQLSTATE -> error code. Invalid values (bad cast, range check, missing field) are all INVALID_INPUT.
const SQLSTATES: Readonly<Record<string, PersistenceErrorCode>> = {
  P0001: "NOT_FOUND", "23505": "CONFLICT", "42501": "FORBIDDEN", "55000": "INVALID_STATE",
  "22023": "INVALID_INPUT", "22P02": "INVALID_INPUT",
  // A date it does not know, one it cannot hold (the year 275760, which JavaScript can), an offset of more than 15:59.
  "22007": "INVALID_INPUT", "22008": "INVALID_INPUT", "22009": "INVALID_INPUT",
  "23502": "INVALID_INPUT", "23514": "INVALID_INPUT",
  // Text PostgreSQL cannot store (a NUL character, in plain text or in JSON) and a number too big for its column.
  "22021": "INVALID_INPUT", "22P05": "INVALID_INPUT", "22003": "INVALID_INPUT",
};

/**
 * The one translation from a pg error to PostgresPersistenceError. An error without a SQLSTATE
 * (connection refused, pool timeout, connection dropped) and classes 08/53/57 (connection,
 * resources, shutdown, and a statement stopped for taking too long) mean the database is unavailable,
 * so the client may retry. So does a transaction the database ended for being left open (25P03), or
 * because it and another one waited for each other (40P01) or could not both be right (40001), and a
 * database that takes no writes for now (25006: its disk is full, or it is being moved).
 */
export function persistenceError(error: unknown): PostgresPersistenceError {
  if (error instanceof PostgresPersistenceError) return error;
  const { code, message, routine, where } = (error ?? {}) as { code?: unknown; message?: unknown; routine?: unknown; where?: unknown };
  // Five characters, one of them a digit: EPIPE is a broken connection.
  const state = typeof code === "string" && /^(?=.*\d)[0-9A-Z]{5}$/.test(code) ? code : undefined;
  const mapped = state === undefined || /^(?:08|53|57|25P03|25006|40P01|40001)/.test(state)
    ? "DATABASE_UNAVAILABLE"
    : SQLSTATES[state] ?? "DATABASE_ERROR";
  return new PostgresPersistenceError(mapped, typeof message === "string" && message !== "" ? message : typeof code === "string" ? code : "PostgreSQL command failed.", state,
    state === undefined ? {} : { byRule: routine === "exec_stmt_raise",
      // Of the context only the line that names a function: others may quote the data.
      where: typeof where === "string" ? /^(?:PL\/pgSQL|SQL) function .+$/m.exec(where)?.[0].slice(0, 200) : undefined });
}
