import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const box = mkdtempSync(path.join(tmpdir(), "ci-scripts-"));
after(() => rmSync(box, { recursive: true, force: true }));
const root = process.cwd();
const skip = process.platform === "win32" ? "bash scripts" : false;

it("finds a key in the files and in the history, says where, and never shows it", () => {
  const repo = path.join(box, "repo");
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: repo, encoding: "utf8" }).trim();
  const scan = (base = "") => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(root, "scripts/ci/secret-scan.mjs")], { cwd: repo, encoding: "utf8", env: { PATH: process.env.PATH!, BASE: base } });
    return { status, said: stdout + stderr };
  };
  const commit = (text: string) => { writeFileSync(path.join(repo, "notes.md"), text); git("add", "-A"); git("commit", "-qm", "x"); return git("rev-parse", "HEAD"); };
  git("init", "-q");
  // Made here, so that this file holds nothing the scan of the repository itself would stop at.
  const random = (length: number) => { let text = ""; while (text.length < length) text += randomBytes(48).toString("base64").replace(/[^A-Za-z0-9]/g, ""); return text.slice(0, length); };
  const token = (role: string) => ["{}", JSON.stringify({ role, ref: random(12) }), random(32)].map((part, i) => i === 2 ? part : `eyJ${Buffer.from(part).toString("base64url").slice(3).padEnd(12, "A")}`).join(".");
  const clean = commit(`postgresql://postgres.<ref>:<password>@x.pooler.supabase.com:5432/postgres\nsk-abcdefghijklmnopqrstuvwx\npostgresql://postgres:postgres@localhost:5432/x\n${token("anon")}\n`);
  assert.deepEqual(scan(), { status: 0, said: "没有找到像密钥的东西。\n" }, "placeholders, examples and the public key are fine");
  for (const secret of [`sk-${random(48)}`, `sb_secret_${random(32)}`, `postgresql://postgres.abcd:${random(16)}@aws-0-x.pooler.supabase.com:5432/postgres`, `ghp_${random(36)}`,
    `cak_${random(43)}`, `tskey-auth-${random(16)}-${random(32)}`, `fm2_${random(60)}`, token("service_role"), `-----BEGIN PRIVATE KEY-----\n${random(64)}`,
    `AWS_SECRET_ACCESS_KEY=${randomBytes(32).toString("hex")}`, `CONNECTION_SECRET_KEY='${randomBytes(32).toString("hex")}'`, `"keystorePassword": "${randomBytes(16).toString("hex")}"`,
    `\n${randomBytes(32).toString("hex")}`]) {
    commit(`first line\nkey = ${secret}\n`);
    const { status, said } = scan();
    assert.equal(status, 1, secret.slice(0, 8));
    assert.ok(said.includes(`notes.md:${secret.startsWith("\n") ? 3 : 2} `), said);
    assert.ok(!said.includes(secret.slice(-16)), "never shown");
  }
  commit("nothing here any more\n");
  assert.equal(scan().status, 0);
  const history = scan(clean);
  assert.equal(history.status, 1); assert.match(history.said, /提交 \w+ notes\.md/);
});

it("offers no signing file or packed connector for commit", () => {
  const files = ["credentials.json", "credentials/ios/x.txt", "a.jks", "a.keystore", "a.p8", "a.p12", "a.mobileprovision", "a.ipa", "a.apk", "a.aab"].map(name => `frontend/${name}`).concat("connectors/openclaw/a.tgz");
  assert.deepEqual(execFileSync("git", ["check-ignore", "--no-index", ...files], { encoding: "utf8" }).trim().split("\n"), files);
});

it("asks /healthz until it is well, and gives up after a few misses", { skip }, async () => {
  const answers: (readonly [number, string])[] = [];
  let asked = 0;
  const server = createServer((_, response) => { asked += 1; const [status, body] = answers.shift() ?? [503, "{}"]; response.writeHead(status).end(body); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const run = async () => {
    asked = 0;
    const child = spawn("bash", ["scripts/ci/uptime.sh", `http://127.0.0.1:${(server.address() as AddressInfo).port}/healthz`], { env: { PATH: process.env.PATH!, WAIT: "0" } });
    let said = "";
    child.stdout.on("data", data => { said += data; }); child.stderr.on("data", data => { said += data; });
    const code = await new Promise(resolve => child.once("close", resolve));
    return { code, asked, said };
  };
  try {
    const well = '{"ok":true,"mode":"supabase-auth","version":"1.2.3","database":"UP"}';
    answers.push([200, well]);
    assert.deepEqual([(await run()).code, asked], [0, 1]);
    answers.push([503, '{"ok":false,"database":"DOWN"}'], [200, '{"ok":true,"database":"DOWN"}'], [200, well]);
    assert.deepEqual([(await run()).code, asked], [0, 3], "a short trouble (a deploy, a hiccup) is no news");
    const down = await run();
    assert.deepEqual([down.code, down.asked], [1, 5]); assert.match(down.said, /没有好好回答/);
    // Up, but of no use to anybody.
    answers.push([200, well.replace('"UP"', '"READ_ONLY"')], [200, well.replace("}", ',"signIn":"DOWN"}')], [200, well.replace("}", ',"signIn":"UP","model":"DOWN"}')], [200, well.replace("}", ',"signIn":"UP","model":"UP"}')]);
    assert.deepEqual([(await run()).code, asked], [0, 4]);
  } finally {
    server.close();
  }
});

it("rolls back to the image before the one that runs, after a yes, and says what it does not undo", { skip }, () => {
  const image = (name: string) => `registry.fly.io/companion-social-api:${name}`;
  const releases = [
    { Version: 9, Status: "complete", ImageRef: image("new") }, { Version: 8, Status: "complete", ImageRef: image("new") },
    { Version: 7, Status: "failed", ImageRef: image("broken") }, { Version: 6, Status: "complete", ImageRef: image("old"), CreatedAt: "2026-12-20T10:00:00Z" }, { Version: 5, Status: "complete", ImageRef: image("older") }];
  const log = path.join(box, "fly.log"), bin = path.join(box, "bin");
  mkdirSync(bin);
  const stub = (name: string, script: string) => { writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`); chmodSync(path.join(bin, name), 0o755); };
  stub("fly", `echo "$*" >> '${log}'\n[ "$1" = releases ] && cat '${path.join(box, "releases.json")}'\nexit 0`);
  stub("curl", `echo '{"ok":true,"mode":"supabase-auth","version":"1.0.0","database":"UP"}'`);
  writeFileSync(path.join(box, "releases.json"), JSON.stringify(releases));
  const run = (input: string, args: string[] = [], env: Record<string, string> = {}) => {
    writeFileSync(log, "");
    const { status, stdout, stderr } = spawnSync("bash", ["backend/scripts/rollback.sh", ...args], { input, encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, FLY: path.join(bin, "fly"), ...env } });
    return { status, said: stdout + stderr, deploys: execFileSync("cat", [log], { encoding: "utf8" }).split("\n").filter(line => line.startsWith("deploy")) };
  };
  const done = run("yes\n");
  assert.deepEqual([done.status, done.deploys], [0, [`deploy --ha=false -a companion-social-api -c fly.toml --image ${image("old")}`]], done.said);
  assert.match(done.said, /不撤销数据库的迁移/);
  assert.match(done.said, /:old （第 6 次发布，2026-12-20T10:00:00Z）/, "an image's name alone tells nobody which one it is");
  for (const answer of ["", "y\n", "no\n"]) assert.deepEqual([run(answer).status, run(answer).deploys], [1, []]);
  assert.deepEqual(run("yes\n", [image("older")]).deploys, [`deploy --ha=false -a companion-social-api -c fly.toml --image ${image("older")}`]);
  assert.deepEqual([run("yes\n", ["registry.fly.io/somebody-else:x"]).status, run("yes\n", ["registry.fly.io/companion-social-api-staging:x"]).deploys], [1, []]);
  // The newest release did not come up: what runs is the one before it, and which of the two is unwanted only a person knows.
  writeFileSync(path.join(box, "releases.json"), JSON.stringify([{ Version: 10, Status: "failed", ImageRef: image("newest") }, ...releases]));
  const undone = run("yes\n");
  assert.deepEqual([undone.status, undone.deploys], [1, []]);
  assert.match(undone.said, /第 10 次）没有成功/); assert.match(undone.said, /"version":"1\.0\.0"/); assert.match(undone.said, /版本号是旧的：.*不用退/);
  // It may have failed after it took over: then the version before it is the one to go back to, not the one before that.
  assert.match(undone.said, new RegExp(`已经是新的.*第 9 次发布.*\n  bash backend/scripts/rollback\\.sh ${image("new")}\n.*旧的也有问题.*第 6 次发布.*\n  bash backend/scripts/rollback\\.sh ${image("old")}\n`));
  assert.equal(run("yes\n", [image("old")]).deploys.length, 1, "an image named by hand is taken as before");
  writeFileSync(path.join(box, "releases.json"), JSON.stringify(releases.slice(0, 3)));
  assert.match(run("yes\n").said, /没找到上一个镜像/);
  writeFileSync(path.join(box, "releases.json"), JSON.stringify([{ version: 2, status: "succeeded", imageRef: "registry.fly.io/companion-social-api-staging:b" }, { version: 1, status: "succeeded", imageRef: "registry.fly.io/companion-social-api-staging:a" }]));
  assert.deepEqual(run("yes\n", [], { DEPLOY_TO: "staging" }).deploys, ["deploy --ha=false -a companion-social-api-staging -c fly.staging.toml --image registry.fly.io/companion-social-api-staging:a"]);
  assert.equal(run("yes\n", [], { DEPLOY_TO: "prod" }).status, 1);
});

it("deploys after the migrations and never without them, tags the version, and says that the console comes next", { skip }, () => {
  const origin = path.join(box, "origin.git"), repo = path.join(box, "deploy"), bin = path.join(box, "deploy-bin"), log = path.join(box, "deploy.log");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  execFileSync("git", ["init", "-q", "--bare", origin]);
  for (const folder of [bin, path.join(repo, "backend/scripts"), path.join(repo, "backend/supabase/migrations")]) mkdirSync(folder, { recursive: true });
  for (const name of ["deploy.sh", "migrate.sh", "ops-lib.sh"]) copyFileSync(`backend/scripts/${name}`, path.join(repo, "backend/scripts", name));
  writeFileSync(path.join(repo, "package.json"), '{\n  "name": "x",\n  "version": "9.9.9",\n  "private": true\n}\n');
  writeFileSync(path.join(repo, "backend/supabase/migrations/299901010001_a.sql"), "begin;\ninsert into companion_private.schema_migrations(name) values ('299901010001_a');\ncommit;\n");
  git("init", "-q"); git("checkout", "-qb", "main"); git("add", "-A"); git("commit", "-qm", "x"); git("remote", "add", "origin", origin); git("push", "-q", "origin", "main");
  const stub = (name: string, script: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  stub("psql", `for last; do :; done\ncase "$last" in *begin\\;*) echo migration >> '${log}'; exit "$ENDS" ;; 'select name '*) ;; *) echo t ;; esac`);
  stub("fly", `echo "fly $*" >> '${log}'`);
  stub("curl", `echo '{"ok":true,"mode":"supabase-auth","version":"9.9.9","database":"UP"}'`);
  const deploy = (ends: string) => {
    writeFileSync(log, "");
    const { status, stdout, stderr } = spawnSync("bash", [path.join(repo, "backend/scripts/deploy.sh")], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: box, ENDS: ends, BACKUP: "skip", BACKUP_DIR: box, ADMIN_DB: "postgresql://postgres@127.0.0.1/none" } });
    return { status, said: stdout + stderr, did: readFileSync(log, "utf8").trim().split("\n") };
  };
  const stopped = deploy("1");
  assert.deepEqual([stopped.status, stopped.did, git("tag")], [1, ["migration"], ""], stopped.said);
  const done = deploy("0");
  assert.deepEqual([done.status, done.did, git("ls-remote", "--tags", "origin").includes("refs/tags/v9.9.9")], [0, ["migration", "fly deploy --ha=false -a companion-social-api"], true], done.said);
  assert.ok(done.said.endsWith(`：cd ${repo} && fly deploy -c fly.admin.toml --ha=false\n`), done.said);
  // GitHub did not take the tag (it was away for a moment): said, and made good by the next run.
  const there = () => git("ls-remote", "--tags", "origin").includes("refs/tags/v9.9.9");
  execFileSync("git", ["update-ref", "-d", "refs/tags/v9.9.9"], { cwd: origin });
  writeFileSync(path.join(origin, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const untagged = deploy("0");
  assert.deepEqual([untagged.status, there()], [1, false], untagged.said);
  assert.match(untagged.said, /部署完成。[^]*fly\.admin\.toml[^]*新版本已经在线上了，但标签 v9\.9\.9 没有推到 GitHub/);
  rmSync(path.join(origin, "hooks/pre-receive"));
  for (const run of ["the tag that was left behind", "a tag that is there already"]) assert.deepEqual([deploy("0").status, there()], [0, true], run);
});

it("ends the console's machine when tailscaled ends, so that Fly starts it again", { skip }, async () => {
  const bin = path.join(box, "admin-bin"), gone = path.join(box, "tailscaled-gone");
  mkdirSync(bin);
  const stub = (name: string, script: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  stub("tailscaled", `while [ ! -e '${gone}' ]; do sleep 0.05; done; exit 1`);
  stub("tailscale", "exit 0");
  stub("setpriv", "echo console; exec sleep 60");
  const main = spawn("sh", ["backend/scripts/admin-start.sh"], { env: { PATH: `${bin}:${process.env.PATH}` } });
  const ended = new Promise<unknown[]>(resolve => main.once("exit", (...how) => resolve(how)));
  try {
    await new Promise<void>(resolve => main.stdout.on("data", data => { if (String(data).includes("console")) resolve(); }));
    assert.equal(await Promise.race([ended, new Promise(resolve => setTimeout(resolve, 300, "running"))]), "running");
    writeFileSync(gone, "");
    assert.deepEqual(await ended, [null, "SIGKILL"], "no normal end: Fly does not start the machine again after one");
  } finally {
    if (!existsSync(gone)) writeFileSync(gone, "");
    main.kill("SIGKILL");
  }
});

it("builds every server image from exact versions, the same Node in all three", () => {
  const from = ["Dockerfile", "Dockerfile.admin", "Dockerfile.web"].flatMap(file => [...readFileSync(file, "utf8").matchAll(/^FROM (\S+)/gm)].map(m => m[1]!));
  assert.deepEqual(from.filter(image => !/:v?\d+\.\d+\.\d+(-|$)/.test(image)), []);
  assert.equal(new Set(from.filter(image => image.startsWith("node:"))).size, 1, "raised in all of them at once");
});

it("lets the node user read whatever a server image copies in, however strict the umask of the checkout was", () => {
  for (const file of ["Dockerfile", "Dockerfile.admin", "Dockerfile.web"]) {
    const stage = readFileSync(file, "utf8").split(/^FROM /m).at(-1)!; // the one that runs
    const [before, opened, after] = stage.split(/^RUN chmod -R a\+rX (.+)$/m);
    assert.ok(opened, `${file} opens nothing`);
    assert.doesNotMatch(after!, /^COPY /m, `${file} copies after it opened`);
    // What each COPY makes, but for programs taken from another image, which bring their own modes.
    const made = [...before!.matchAll(/^COPY (.+)$/gm)].map(m => m[1]!.split(" ")).filter(words => !words.at(-1)!.startsWith("/"))
      .flatMap(words => words.at(-1) === "./" ? words.slice(0, -1) : [words.at(-1)!]);
    assert.ok(made.length > 0);
    assert.deepEqual(made.filter(name => !opened!.split(" ").some(open => name === open || name.startsWith(`${open}/`))), [], `${file} leaves these as they were`);
  }
});
