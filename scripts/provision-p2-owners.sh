#!/usr/bin/env bash
set -euo pipefail
set +x

# Operator terminal only. Use a private pgpass and a trusted CA for the project connection.
if ! [[ -t 0 ]] || ! command -v node >/dev/null || ! command -v psql >/dev/null; then
  printf '%s\n' 'Run in an interactive terminal with Node.js and psql installed.' >&2
  exit 1
fi

readonly project_ref=oancjcvjtpbipodewjki
db_host=${PGHOST:-db.${project_ref}.supabase.co}
db_user=${PGUSER:-postgres}
if [[ "$db_host" != "db.${project_ref}.supabase.co" ]]; then
  if [[ "$db_host" != *.pooler.supabase.com || "$db_user" != "postgres.${project_ref}" ]]; then
    printf '%s\n' 'Use the P2 project direct connection or its Supabase pooler.' >&2
    exit 1
  fi
elif [[ "$db_user" != postgres ]]; then
  printf '%s\n' 'The P2 private allowlist requires the project database administrator.' >&2
  exit 1
fi

hashes=()
for number in 1 2 3 4; do
  read -r -s -p "P2 Owner $number email: " owner_email
  printf '\n' >&2
  digest=$(printf '%s' "$owner_email" | node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { createHash } from "node:crypto";
    const email = readFileSync(0, "utf8").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email)) process.exit(1);
    process.stdout.write(createHash("sha256").update(email).digest("hex"));
  ') || { unset owner_email; printf '%s\n' 'Invalid email address.' >&2; exit 1; }
  unset owner_email
  for prior in "${hashes[@]}"; do
    [[ "$prior" != "$digest" ]] || { printf '%s\n' 'Provide four distinct Owner accounts.' >&2; exit 1; }
  done
  hashes+=("$digest")
done

if ! {
  printf "%s\n" "begin;"
  printf "%s\n" 'create temp table p2_owner_seeds(digest text) on commit drop;' 'copy p2_owner_seeds from stdin;'
  printf '%s\n' "${hashes[@]}" '\.'
  printf "%s\n" 'insert into p2_private.owner_emails select digest from p2_owner_seeds on conflict do nothing;' 'commit;'
} | PGSSLMODE=verify-full psql --no-psqlrc --quiet --set=ON_ERROR_STOP=1 --host="$db_host" --username="$db_user" --dbname=postgres --file=- >/dev/null 2>&1; then
  printf '%s\n' 'Owner provisioning failed. Check the P2 database connection and migration status.' >&2
  exit 1
fi
printf '%s\n' 'P2 Owner allowlist provisioned.'
