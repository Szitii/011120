/**
 * Writes what every database function is now into backend/supabase/current/, one file a function
 * (overloads together), with who may call it. A migration copies a function whole to change it, so
 * a review does not see which lines changed, and two branches that change the same one merge without
 * a word. Here the first shows as a diff and the second as a conflict.
 *
 *   DATABASE_URL=<a database with all migrations> npm run db:functions
 *   DATABASE_URL=… npm run db:functions -- --check      says what is out of date and writes nothing (test-postgres.sh runs it)
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const FOLDER = "backend/supabase/current";
if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to a disposable database that has every migration.");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows } = await db.query<{ file: string; text: string }>(`
  select n.nspname || '/' || p.proname || '.sql' as file,
    string_agg(pg_get_functiondef(p.oid) || ';' || E'\\n-- called by: ' || coalesce((select string_agg(case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end, ', ' order by a.grantee::regrole::text)
      from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner), 'nobody but other functions') || E'\\n',
      E'\\n' order by pg_get_function_identity_arguments(p.oid)) as text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'companion_private', 'companion_admin') and p.prokind in ('f', 'p')
    and not exists(select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  group by 1 order by 1`);
await db.end();

const now = new Map(rows.map(row => [row.file, row.text]));
const kept = new Map(readdirSync(FOLDER, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".sql")).map(file => [file.split(path.sep).join("/"), readFileSync(path.join(FOLDER, file), "utf8")]));
const stale = [...new Set([...now.keys(), ...kept.keys()])].filter(file => now.get(file) !== kept.get(file)).sort();
if (process.argv.includes("--check")) {
  if (stale.length > 0) {
    console.error(`${FOLDER} 和迁移对不上，有 ${stale.length} 个函数变了：\n${stale.map(file => `  ${file}`).join("\n")}\n在一个执行过全部迁移的一次性数据库上运行 npm run db:functions，把结果一起提交。`);
    process.exit(1);
  }
} else {
  for (const file of stale) {
    const text = now.get(file), target = path.join(FOLDER, file);
    if (text === undefined) { rmSync(target); continue; }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}
console.log(`${now.size} functions, ${stale.length} ${process.argv.includes("--check") ? "out of date" : "written or removed"}`);
