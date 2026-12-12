#!/bin/sh
# Run on the Mac with the existing Docker login. No login tokens or private keys are read here.
set -eu
usage() {
  echo 'Usage: sh tools/check-cloud-sandbox.sh [--refresh] [sbx_ID]' >&2
  exit 2
}
refresh=no
if [ "${1:-}" = --refresh ]; then refresh=yes; shift; fi
[ "$#" -le 1 ] || usage
id=${1:-}
case "$id" in
  '') target=sbx_cloud ;;
  *[!a-zA-Z0-9_-]*|sbx_) usage ;;
  sbx_*) target="$id@sbx_cloud" ;;
  *) usage ;;
esac

if [ "$refresh" = yes ]; then
  [ -n "$id" ] || usage
  command -v sbx >/dev/null || { echo 'Install Docker Sandboxes (sbx) on this Mac first.' >&2; exit 2; }
  # Only refresh after confirming Docker access. Leave customized aliases in place on a failed login.
  sbx --cloud ls >/dev/null || { echo 'Check your Docker account with sbx login.' >&2; exit 2; }
  sbx --cloud setup ssh
fi

config=$(ssh -G "$target" 2>/dev/null) || { echo 'OpenSSH could not load the local client configuration.' >&2; exit 2; }
if ! printf '%s\n' "$config" | awk '
  $1 == "hostname" && $2 != "sbx_cloud" { found=1 }
  $1 == "proxycommand" && $2 != "none" { found=1 }
  END { exit !found }
'; then
  echo 'This host has no sbx_cloud alias. Check sbx --cloud ls and then use --refresh with the existing sandbox ID.' >&2
  exit 2
fi

# A failed Git read is a separate result from an SSH connection failure.
ssh -T -o BatchMode=yes -o ConnectTimeout=12 -o StrictHostKeyChecking=yes "$target" 'sh -s' <<'REMOTE'
set -eu
echo 'Docker sandbox SSH connected.'
for repo in "$HOME/workspace/spineworkspace-live-1" "$HOME/workspace"; do
  if git -C "$repo" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    origin=$(git -C "$repo" remote get-url origin 2>/dev/null || true)
    case "$origin" in
      git@github.com:SpineInnovTech/spineworkspace-live-1|git@github.com:SpineInnovTech/spineworkspace-live-1.git|https://github.com/SpineInnovTech/spineworkspace-live-1|https://github.com/SpineInnovTech/spineworkspace-live-1.git|ssh://git@github.com/SpineInnovTech/spineworkspace-live-1.git)
        echo 'Spine repository found.'
        if GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=12 -o StrictHostKeyChecking=yes" git -C "$repo" ls-remote --exit-code origin HEAD >/dev/null 2>&1; then
          echo 'GitHub read verified. No push attempted.'
          exit 0
        fi
        echo 'The sandbox connected but the GitHub read failed.' >&2
        exit 4 ;;
    esac
  fi
done
echo 'Check the repository location and origin inside the sandbox.' >&2
exit 3
REMOTE
