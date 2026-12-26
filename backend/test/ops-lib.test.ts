import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, it } from "node:test";

// The functions of backend/scripts/ops-lib.sh that need no database. What does is in scripts/ci/backup-restore-test.sh.
const home = mkdtempSync(path.join(tmpdir(), "ops-lib-"));
after(() => rmSync(home, { recursive: true, force: true }));
const skip = process.platform === "win32" ? "bash scripts" : false;
/** Runs `script` with the library read in; answers what it said and how it ended. */
const sh = (script: string, input = "", env: Record<string, string> = {}) => {
  const { stdout, stderr, status } = spawnSync("bash", ["-c", `set -euo pipefail; . backend/scripts/ops-lib.sh; ${script}`],
    { input, encoding: "utf8", env: { PATH: process.env.PATH!, HOME: home, ...env } });
  return { out: stdout, err: stderr, status };
};
const parts = (uri: string) => {
  const { out, err, status } = sh('use_database "$URI"; for n in PGUSER PGPASSWORD PGHOST PGPORT PGDATABASE PGSSLMODE PGSSLROOTCERT PGAPPNAME; do printf "%s\\n" "${!n-}"; done', "", { URI: uri });
  return status === 0 ? out.split("\n").slice(0, 8) : err;
};

it("takes a connection string apart as PostgreSQL does", { skip }, () => {
  for (const [uri, expected] of [
    ["postgresql://postgres.abcd:pw@aws-0.pooler.supabase.com:5432/postgres", ["postgres.abcd", "pw", "aws-0.pooler.supabase.com", "5432", "postgres", "", "", ""]],
    ["postgres://me:p%40s%2Fs%3A%5Cn%25@h/db?sslmode=verify-full&sslrootcert=%2Ftmp%2Fa+b&application_name=x", ["me", "p@s/s:\\n%", "h", "", "db", "verify-full", "/tmp/a+b", "x"]],
    ["postgresql://me:p?w:$(id)`id`\\t@h:1/db", ["me", "p?w:$(id)`id`\\t", "h", "1", "db", "", "", ""]],
    ["postgresql://%2Ftmp%2Fsock/db", ["", "", "/tmp/sock", "", "db", "", "", ""]],
    ["postgresql://me@[::1]:5433/db", ["me", "", "::1", "5433", "db", "", "", ""]],
    ["postgresql://", ["", "", "", "", "", "", "", ""]],
  ] as const) assert.deepEqual(parts(uri), [...expected], uri);
  for (const [uri, said] of [["mysql://x", /postgresql:\/\/ 开头/], ["postgresql://a:%zz@h/db", /% 编码/], ["postgresql://a:%4@h/db", /% 编码/],
    ["postgresql://a@h,i/db", /一台主机/], ["postgresql://a:secret@h/db?pgbouncer=true", /不认识的参数：pgbouncer/]] as const) {
    assert.match(parts(uri) as string, said);
    assert.doesNotMatch(parts(uri) as string, /secret/);
  }
});

it("knows a Supabase project by either of its addresses", { skip }, () => {
  const id = (uri: string) => sh('database_id "$URI"', "", { URI: uri }).out.trim();
  assert.equal(id("postgresql://postgres.abcd:one@aws-0-x.pooler.supabase.com:5432/postgres"), id("postgresql://postgres:two@db.abcd.supabase.co:5432/postgres"));
  assert.notEqual(id("postgresql://postgres.abcd:one@aws-0-x.pooler.supabase.com:5432/postgres"), id("postgresql://postgres.efgh:one@aws-0-x.pooler.supabase.com:5432/postgres"));
  assert.equal(id("postgresql://a:pw@localhost/x"), "localhost 5432 x");
});

it("makes a key once, for its owner only, and encrypts with it what openssl by hand can open", { skip }, () => {
  const key = path.join(home, ".011120-backup-key");
  assert.notEqual(sh("has_backup_key").status, 0);
  const backups = path.join(home, "backups"), state = () => sh(`backup_key_state '${backups}'`).out.trim();
  assert.equal(state(), "wait", "a new computer: the key may be in what comes from the old one");
  writeFileSync(path.join(home, ".011120-password"), "x\n");
  assert.equal(state(), "none");
  mkdirSync(backups);
  writeFileSync(path.join(backups, "data-1-daily.dump"), "");
  assert.equal(state(), "none", "only plain backups so far");
  writeFileSync(path.join(backups, "data-2-daily.dump.enc"), "");
  assert.equal(state(), "lost", "never a second key next to backups the first one closed");
  rmSync(path.join(backups, "data-2-daily.dump.enc"));
  assert.equal(sh("make_backup_key").out, "", "never printed");
  assert.equal(statSync(key).mode & 0o777, 0o600);
  assert.equal(sh("has_backup_key").status, 0);
  assert.notEqual(sh("make_backup_key").status, 0, "an existing key is left alone");
  assert.equal(state(), "have");
  const sealed = path.join(home, "x.dump.enc"), plain = path.join(home, "x.dump");
  assert.equal(sh(`backup_crypt -salt -out '${sealed}'`, "PGDMP and chats").status, 0);
  assert.doesNotMatch(execFileSync("cat", [sealed], { encoding: "latin1" }), /PGDMP|chats/);
  assert.equal(sh(`open_backup '${sealed}'`).out, "PGDMP and chats");
  assert.equal(execFileSync("openssl", ["enc", "-d", "-aes-256-cbc", "-md", "sha256", "-pbkdf2", "-iter", "600000", "-pass", `file:${key}`, "-in", sealed], { encoding: "utf8" }), "PGDMP and chats");
  writeFileSync(plain, "from before");
  assert.equal(sh(`open_backup '${plain}'`).out, "from before", "backups from before the encryption still open");
  const elsewhere = sh(`open_backup '${sealed}'`, "", { BACKUP_KEY_FILE: path.join(home, "none") });
  assert.notEqual(elsewhere.status, 0); assert.match(elsewhere.err, /没有钥匙/);
  writeFileSync(path.join(home, "empty"), "\n");
  assert.notEqual(sh("has_backup_key", "", { BACKUP_KEY_FILE: path.join(home, "empty") }).status, 0);
  assert.ok(!existsSync(`${key}.part`));
});

it("tells a backup of the last two days from an older one by its name", { skip }, () => {
  const named = (hoursAgo: number) => `data-${new Date(Date.now() - hoursAgo * 3_600_000).toISOString().replace(/[-:]|\.\d+/g, "")}-daily.dump.enc`;
  const recent = (hoursAgo: number) => sh(`backup_is_recent '/some where/${named(hoursAgo)}'`).status === 0;
  assert.deepEqual([0, 24, 47, 49, 24 * 14].map(recent), [true, true, true, false, false]);
});

it("counts the rows of each table, whatever is written in them", { skip }, () => {
  const sql = "SET x;\nCOPY public.a (id, body) FROM stdin;\n1\tCOPY public.b (x) FROM stdin;\n2\tselect\n\\.\n\nCOPY public.c (id) FROM stdin;\n\\.\nSELECT 1;\n";
  assert.equal(sh("count_rows", sql).out, "public.a\t2\npublic.c\t0\n");
});

it("sends a migration as one message that waits for no lock for long, and stops when it did not take effect", { skip }, () => {
  const box = path.join(home, "migrations"), sent = path.join(box, "sent");
  const file = (name: string) => `-- why\nbegin;\nselect '${name}';\ninsert into companion_private.schema_migrations(name) values ('${name}');\ncommit;`;
  mkdirSync(box);
  for (const name of ["299901010001_a", "299901010002_b"]) writeFileSync(path.join(box, `${name}.sql`), `${file(name)}\n`);
  // A psql that notes the migrations it is sent, and answers what the library asks in between.
  writeFileSync(path.join(box, "psql"), `#!/bin/sh\nfor last; do :; done\ncase "$last" in *begin\\;*) printf '%s|' "$last" >> '${sent}'; exit "$ENDS" ;; 'select name '*) ;; *) echo t ;; esac\n`, { mode: 0o755 });
  const migrate = (ends: string) => {
    writeFileSync(sent, "");
    return { ...sh(`MIGRATIONS='${box}'; apply_migrations`, "", { PATH: `${box}:${process.env.PATH}`, ENDS: ends }), sent: readFileSync(sent, "utf8") };
  };
  const done = migrate("0");
  assert.deepEqual([done.status, done.sent], [0, ["299901010001_a", "299901010002_b"].map(name => `set lock_timeout = '3s'; ${file(name)}|`).join("")], done.err);
  const stopped = migrate("1");
  assert.deepEqual([stopped.status, stopped.sent.includes("_b")], [1, false]);
  assert.match(stopped.err, /299901010001_a 整个没有生效.*再运行一次同一条命令/);
});

it("sends a deploy to production unless told otherwise, and never lets staging near production's database", { skip }, () => {
  const target = (env: Record<string, string>) => {
    const { out, err, status } = sh('deploy_target; echo "$APP $CONFIG ${ADMIN_DB}"', "", env);
    return status === 0 ? out.trim() : err;
  };
  const production = "postgresql://postgres.prod:a@x.pooler.supabase.com/postgres", staging = "postgresql://postgres.test:b@x.pooler.supabase.com/postgres";
  assert.equal(target({ ADMIN_DB: production }), `companion-social-api fly.toml ${production}`);
  assert.match(target({}), /先设置 ADMIN_DB/);
  assert.match(target({ DEPLOY_TO: "prod", ADMIN_DB: production }), /DEPLOY_TO 只能是/);
  assert.match(target({ DEPLOY_TO: "staging" }), /先设置 STAGING_DB/);
  assert.match(target({ DEPLOY_TO: "staging", STAGING_DB: staging, ADMIN_DB: production }), /不要同时设置 ADMIN_DB/);
  const live = /^EXPO_PUBLIC_SUPABASE_URL=https:\/\/([a-z0-9]+)\./m.exec(readFileSync("frontend/.env.example", "utf8"))![1]!;
  assert.equal(target({ DEPLOY_TO: "staging", STAGING_DB: staging }), `companion-social-api-staging fly.staging.toml ${staging}`);
  assert.match(target({ DEPLOY_TO: "staging", STAGING_DB: `postgresql://postgres:c@db.${live}.supabase.co/postgres` }), /就是线上的数据库/);
  for (const unknown of ["postgresql://postgres:c@x.pooler.supabase.com/postgres?options=reference%3Dabcd", "postgresql://postgres:c@db.example.test/postgres", "postgresql://postgres.test:c@x.pooler.supabase.com/postgres?no=such"]) {
    assert.match(target({ DEPLOY_TO: "staging", STAGING_DB: unknown }), /看不出 STAGING_DB 是哪个/, "refused rather than guessed");
  }
});
