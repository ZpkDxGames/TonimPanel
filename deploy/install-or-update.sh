#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 077
fail(){ printf '%s\n' "$1" >&2; exit 1; }
src=$(cd -- "$(dirname -- "$0")" && pwd -P)
root=
if [[ $# -gt 0 && $1 == --stage ]]; then
  [[ $# == 3 && $EUID != 0 ]] || fail 'Use --stage PRIVATE_DIRECTORY ARM64_BINARY as an unprivileged user.'
  root=$(realpath -e -- "$2")
  [[ -d $root && $root != / && $(stat -c %u:%a "$root") == "$EUID:700" ]] || fail 'Private staging directory required'
  shift 2
fi
[[ $# == 1 && -f $1 && ! -L $1 ]] || fail 'Supply a trusted static Linux ARM64 executable'
check_binary(){
  local hdr ph dynamic
  hdr=$(readelf -hW -- "$1")
  ph=$(readelf -lW -- "$1")
  dynamic=$(readelf -dW -- "$1")
  grep -q 'Class:.*ELF64' <<<"$hdr" && grep -q 'Data:.*little endian' <<<"$hdr" &&
    grep -q 'Machine:.*AArch64' <<<"$hdr" && grep -q 'Type:.*EXEC' <<<"$hdr" &&
    grep -q 'LOAD' <<<"$ph" && ! grep -Eq 'INTERP|DYNAMIC' <<<"$ph" &&
    ! grep -q NEEDED <<<"$dynamic" || fail 'Expected a static AArch64 ELF executable'
}
[[ -f $1.sha256 && ! -L $1.sha256 ]] || fail 'Expected adjacent .sha256'
read -r expected _ < "$1.sha256"
[[ $expected =~ ^[0-9a-f]{64}$ ]] || fail 'Invalid digest'
verify(){ [[ $(sha256sum < "$1" | cut -d' ' -f1) == "$expected" ]] || fail 'Artifact checksum mismatch'; }
verify "$1"
check_binary "$1"
app=$root/opt/mcpanel
etc=$root/etc/mcpanel
unit=$root/etc/systemd/system/mcpanel.service
envfile=$etc/panel.env
if [[ -z $root ]]; then
  [[ $EUID == 0 && $(uname -m) == aarch64 ]] || fail 'Install requires Ubuntu ARM64 and root'
  getent group mcpanel >/dev/null || groupadd --system mcpanel
  id mcpanel >/dev/null 2>&1 || useradd --system --gid mcpanel --home-dir /var/lib/mcpanel --shell /usr/sbin/nologin mcpanel
  [[ $(id -u mcpanel) != 0 ]] || fail 'Invalid service account'
fi
for d in "$app" "$etc" "$root/var/lib/mcpanel" "$root/srv/minecraft";do
  [[ ! -L $d && $(realpath -m -- "$d") == "$d" ]] || fail 'Unexpected directory alias'
done
install -d -m 0755 "$app"
install -d -m 0700 "$etc"
if [[ -n $root ]];then mkdir -p "$(dirname "$unit")";fi
for d in "$root/var/lib/mcpanel" "$root/srv/minecraft";do
  if [[ ! -e $d ]]; then
    install -d -m 0700 "$d"
    if [[ -z $root ]]; then chown mcpanel:mcpanel "$d";fi
  fi
  [[ -d $d && $(stat -c %a "$d") == 700 ]] || fail 'Existing data directories must be private'
  if [[ -z $root ]];then [[ $(stat -c %U "$d") == mcpanel ]] || fail 'Check data ownership';fi
done
[[ ! -L $envfile && ! -L $unit && ! -L $app/mcpanel ]] || fail 'Unexpected installation symlink'
if [[ ! -e $envfile ]];then install -m 0600 "$src/.env.example" "$envfile";fi
[[ -f $envfile && $(stat -c %u:%a "$envfile") == "$EUID:600" ]] || fail 'Check panel.env ownership and mode'
if [[ -z $root ]];then
  java=$(sed -n 's/^PANEL_JAVA_PATH=//p' "$envfile")
  [[ $java == /usr/lib/jvm/*/bin/java && -x $java && $(realpath -e "$java") == "$java" ]] || fail 'Verify PANEL_JAVA_PATH before installation'
  grep -Eq '^PANEL_PUBLIC_ORIGIN=https://[^/ ]+$' "$envfile" && ! grep -q 'panel.example.com' "$envfile" || fail 'Configure the real HTTPS origin in panel.env and rerun'
fi
tmp=$(mktemp "$app/.binary.XXXXXXXX")
utmp=$(mktemp "$(dirname "$unit")/.unit.XXXXXXXX")
trap 'rm -f -- "$tmp" "$utmp"' EXIT
install -m 0755 "$1" "$tmp"
verify "$tmp"
check_binary "$tmp"
install -m 0644 "$src/mcpanel.service.example" "$utmp"
grep -qx 'PANEL_DATA_DIR=/var/lib/mcpanel' "$envfile" || fail 'Only standard database location supported'
[[ $(grep -c '^PANEL_DATA_DIR=' "$envfile") == 1 ]] || fail 'Ambiguous data directory'
data=$root/var/lib/mcpanel
if [[ -e $app/mcpanel || -e $data/panel.db ]];then
  if [[ -z $root ]];then
    [[ $(systemctl show -p ActiveState --value mcpanel.service) == inactive ]] || fail 'Stop the fleet and service before updating'
  fi
  install -d -m 0700 "$root/var/backups/mcpanel"
  backup=$(mktemp -d "$root/var/backups/mcpanel/update.XXXXXXXX")
  if [[ -e $app/mcpanel ]];then cp -p "$app/mcpanel" "$backup/mcpanel";fi
  for file in panel.db panel.db-wal panel.db-shm;do
    [[ ! -L $data/$file ]] || fail 'Unexpected database link'
    if [[ -e $data/$file ]]; then
      [[ -f $data/$file && $(stat -c %h "$data/$file") == 1 ]] || fail 'Unsafe database file'
      cp -p --no-dereference "$data/$file" "$backup/$file"
    fi
  done
  sync -f "$backup"
  echo "Offline backup saved in $backup"
fi
mv -Tf -- "$utmp" "$unit"
mv -Tf -- "$tmp" "$app/mcpanel"
if [[ -n $root ]];then echo 'Staged files only';exit 0;fi
systemctl daemon-reload
systemctl restart mcpanel.service
systemctl is-active --quiet mcpanel.service
