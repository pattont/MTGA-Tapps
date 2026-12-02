#!/bin/bash
# Set up the Mac Studio to build and publish deck_names.json every day
# (guide: docs/DECK_NAMES.md, "Setting up the Mac Studio (once)").
#
# Run it from the tracker checkout on the Studio:
#
#     scripts/setup_deck_names_studio.sh
#
# Safe to run again: each step checks what is already there and skips it. It asks for
# the Pushover keys (typed, never shown) and, without a signed-in gh, waits while you
# add the deploy key on GitHub. It never launches the app.

set -euo pipefail

REPO_SLUG="pattont/MTGA-Tapps-DeckNames"
REPO_SSH="git@github.com:${REPO_SLUG}.git"
LABEL="com.tappstracker.decknames"

CHECKOUT="$(cd "$(dirname "$0")/.." && pwd)"
CONFIG="$HOME/.config/tapps-tracker"
CLONE="$CONFIG/MTGA-Tapps-DeckNames"
KEY="$HOME/.ssh/tapps_deck_names"
PUSHOVER="$CONFIG/pushover.env"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PY="$CHECKOUT/venv/bin/python"

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
die() { printf '\n\033[31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }
has_gh() { command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; }

step "Checks"
[[ "$(uname)" == "Darwin" ]] || die "this is for the Mac Studio (macOS)."
case "$CHECKOUT" in
  "$HOME/Desktop"*|"$HOME/Documents"*|"$HOME/Downloads"*)
    die "the checkout is in $CHECKOUT. macOS keeps launchd jobs out of Desktop, Documents and Downloads; clone it elsewhere (for example ~/Repo/MTGA-Tapps) and run this from there." ;;
esac
command -v git >/dev/null || die "git is missing: run xcode-select --install."
command -v python3 >/dev/null || die "python3 is missing."
python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' || die "Python 3.9 or later is needed."
[[ -f "$CHECKOUT/scripts/deck_names_job.py" ]] || die "$CHECKOUT has no scripts/deck_names_job.py: pull the branch with the deck-names job."
mkdir -p "$CONFIG"
ok "checkout $CHECKOUT"

step "Python environment"
if [[ ! -x "$PY" ]]; then
  python3 -m venv "$CHECKOUT/venv"
fi
"$PY" -m pip install --quiet --upgrade pip
"$PY" -m pip install --quiet -e "$CHECKOUT"
ok "venv ready"

step "Deploy key"
if [[ ! -f "$KEY" ]]; then
  mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
  ssh-keygen -q -t ed25519 -N '' -C 'tapps deck names (Mac Studio)' -f "$KEY"
  ok "made $KEY"
else
  ok "$KEY exists"
fi
SSH_CMD="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes"
can_reach() { GIT_SSH_COMMAND="$SSH_CMD" git ls-remote "$REPO_SSH" HEAD >/dev/null 2>&1; }
if can_reach; then
  ok "GitHub accepts the key"
else
  if has_gh; then
    gh repo deploy-key add "$KEY.pub" --repo "$REPO_SLUG" --allow-write --title "Mac Studio"
    ok "added the key with gh"
  else
    echo "   Add this public key on GitHub: $REPO_SLUG > Settings > Deploy keys >"
    echo "   Add deploy key, title \"Mac Studio\", with \"Allow write access\" ticked."
    echo
    cat "$KEY.pub"
    echo
    read -r -p "   Press Return once it is added. " _
  fi
  for _ in 1 2 3 4 5; do can_reach && break; sleep 3; done
  can_reach || die "GitHub does not accept $KEY.pub for $REPO_SLUG yet."
  ok "GitHub accepts the key"
fi

step "Publish clone"
if [[ ! -d "$CLONE/.git" ]]; then
  GIT_SSH_COMMAND="$SSH_CMD" git clone --quiet "$REPO_SSH" "$CLONE"
fi
git -C "$CLONE" config core.sshCommand \
  "ssh -i $KEY -o IdentitiesOnly=yes -o BatchMode=yes"
git -C "$CLONE" config user.name 'Tapps deck names'
if ! git -C "$CLONE" config user.email >/dev/null; then
  EMAIL=""
  if has_gh; then
    EMAIL="$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"' 2>/dev/null || true)"
  fi
  if [[ -z "$EMAIL" ]]; then
    read -r -p "   Commit email for the clone (your GitHub noreply address): " EMAIL
  fi
  [[ -n "$EMAIL" ]] || die "the clone needs a commit email."
  git -C "$CLONE" config user.email "$EMAIL"
fi
ok "$CLONE"

step "Pushover"
if [[ ! -f "$PUSHOVER" ]]; then
  echo "   From pushover.net: your user key (dashboard) and an application's API token"
  echo "   (Create an Application/API Token). Typing is hidden."
  read -r -s -p "   API token: " TOKEN; echo
  read -r -s -p "   User key:  " USERKEY; echo
  [[ -n "$TOKEN" && -n "$USERKEY" ]] || die "both are needed (or rerun later)."
  (
    umask 077
    {
      printf 'PUSHOVER_TOKEN=%s\nPUSHOVER_USER=%s\n' "$TOKEN" "$USERKEY"
      echo '# Which alerts to send (default: all). To drop success messages:'
      echo '# PUSHOVER_ALERTS=failure,setup,crash,recovered,notes'
    } > "$PUSHOVER"
  )
  unset TOKEN USERKEY
fi
chmod 600 "$PUSHOVER"
"$PY" "$CHECKOUT/scripts/deck_names_job.py" --test-alert \
  || die "the test alert did not go through; fix $PUSHOVER and rerun."
ok "test alert sent: check the phone"

step "First publish"
if [[ -f "$CLONE/deck_names.json" ]]; then
  ok "the clone already holds a published file"
else
  echo "   Building from the bundled copy and pushing (a minute or two)."
  # Through the job, so it records today's publish and alerts like any other run.
  "$PY" "$CHECKOUT/scripts/deck_names_job.py" --force --tries 1 \
    -- --previous "$CHECKOUT/src/mtga_tracker/assets/deck_names.json" \
    || die "the first build did not publish (its reason is above). Rerun once it is fixed."
  ok "published"
fi

step "Daily job"
mkdir -p "$(dirname "$PLIST")"
sed -e "s#/Users/USERNAME/path/to/MTGA-Tapps#$CHECKOUT#g" \
    -e "s#/Users/USERNAME#$HOME#g" \
    "$CHECKOUT/scripts/com.tappstracker.decknames.plist.example" > "$PLIST"
plutil -lint "$PLIST" >/dev/null || die "$PLIST did not come out valid."
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl print "gui/$(id -u)/$LABEL" >/dev/null || die "launchd did not load $PLIST."
ok "loaded; it runs every day at 06:00, in the background"

step "Done"
echo "   Log:       $CONFIG/deck-names.log"
echo "   Check it:  launchctl print gui/\$(id -u)/$LABEL | grep -E 'state|runs|last exit code'"
echo "   Run now:   $PY $CHECKOUT/scripts/deck_names_job.py --force"
echo "   Alerts:    $PUSHOVER (PUSHOVER_ALERTS picks which)"
echo "   Also: System Settings > Energy > Prevent automatic sleeping, and open Arena"
echo "   once after each Arena update so the builder knows the new cards."
