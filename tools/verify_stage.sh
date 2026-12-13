#!/usr/bin/env bash
# Local fixture only. Never invokes the system installation mode.
set -euo pipefail
umask 077
[[ $EUID != 0 && $# == 1 ]] || exit 2
lab=$(mktemp -d)
trap 'rm -rf -- "$lab"' EXIT
stage=$lab/private
mkdir -m 700 "$stage"
bin=$lab/mcpanel-linux-arm64
cp -- "$1" "$bin"
install_fixture(){ bash deploy/install-or-update.sh --stage "$stage" "$bin"; }
if install_fixture;then exit 1;fi
sha256sum "$bin" > "$bin.sha256"
install_fixture
installed=$stage/opt/mcpanel/mcpanel
data=$stage/var/lib/mcpanel
cmp "$bin" "$installed"
cp "$stage/etc/mcpanel/panel.env" "$lab/env"
python3 - "$data/panel.db" <<'PY'
import sqlite3,sys
db=sqlite3.connect(sys.argv[1])
db.execute("CREATE TABLE marker(value TEXT)")
db.execute("INSERT INTO marker VALUES('disposable')")
db.commit()
db.close()
PY
printf 'synthetic WAL' > "$data/panel.db-wal"
printf 'synthetic SHM' > "$data/panel.db-shm"
cp "$installed" "$lab/old"
printf 'corrupt' >> "$bin"
if install_fixture;then exit 1;fi
cmp "$lab/old" "$installed"
test ! -d "$stage/var/backups/mcpanel"
cp -- "$1" "$bin"
install_fixture
backup=("$stage"/var/backups/mcpanel/update.*)
test "${#backup[@]}" == 1
test "$(stat -c %a "$backup")" == 700
cmp "$backup/mcpanel" "$lab/old"
for name in panel.db panel.db-shm panel.db-wal;do cmp "$backup/$name" "$data/$name";done
cmp "$stage/etc/mcpanel/panel.env" "$lab/env"
echo "PASS stage, digest rejection, unchanged executable, private offline database and sidecars, settings"
