# Local CI fallback (WSL2 / Linux)

Run the foundation and mobile checks locally when GitHub-hosted Actions capacity is unavailable. Use WSL2 Ubuntu or Linux with Git, Node.js 24+, Docker, curl and the PostgreSQL client (`psql`).

From the repository root:

```bash
bash scripts/ci/self-hosted-gates.sh
```

The script checks foundation types, OpenAPI, coverage and production dependencies, looks for anything shaped like a key, then runs mobile tests and Expo exports. It starts a disposable PostgreSQL 17 container on localhost for the security contract and seeds a separate development database. It shares the same mobile HTTP checks with GitHub Actions, including protection, community, account isolation and Companion residency.

Not in it, because each needs a server of its own; run them when a change touches migrations or the backup scripts:

This branch's new migrations on a database with data in it (any disposable PostgreSQL 17, as superuser):

```bash
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres COMPANION_SOCIAL_TEST_DATABASE=1 bash scripts/ci/upgrade-path.sh
```

Backup, encryption, clean-up and restore, and a migration that finds a table in use. It starts its own PostgreSQL 17; it needs `initdb`, not Docker:

```bash
bash scripts/ci/backup-restore-test.sh
```

Set `COMPANION_SOCIAL_CI_POSTGRES_PORT` or `COMPANION_SOCIAL_CI_MOBILE_PORT` if the default ports, 55432 and 18787, are already in use. The script stops its test API and removes its database container on exit.

Record the tested commit SHA and the script output when using a local run as review evidence. The repository's hosted checks run from `.github/workflows/ci.yml`.
