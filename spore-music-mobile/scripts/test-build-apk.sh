#!/usr/bin/env bash
# ─── build-apk.sh: the unattended guarantees ────────────────────────────────
#
# Everything here runs in about a second and needs no JDK, no Android SDK, no
# keystore and no network, so CI can run it on every change:
#
#   bash spore-music-mobile/scripts/test-build-apk.sh
#
# It asserts the promises an unattended caller depends on, and nothing else:
#
#   * `build` with no passphrase and no terminal stops immediately — exit 4, a
#     message naming both ways to supply it — instead of waiting for input that
#     cannot arrive, which from the outside is indistinguishable from a hang;
#   * a passphrase in the environment gets past that point, and no prompt is
#     printed;
#   * `--help` carries the exact compose command: -T, and the passphrase asked
#     for on the host before docker starts;
#   * the passphrase never reaches a command as an argument.
#
# Exit 0: every check passed. Exit 1: at least one failed, with the reason.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD="$SCRIPT_DIR/build-apk.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

fails=0
pass() { printf '  ok    %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; fails=$((fails + 1)); }

# A keystore that exists and is not one: the run must stop on the missing
# passphrase before it ever tries to open it, and no real key is needed here.
KEYSTORE="$SCRATCH/keystore.jks"
: > "$KEYSTORE"
OUT_DIR="$SCRATCH/apk"
mkdir -p "$OUT_DIR"

# Nothing in this test may block: `timeout` is what turns a regression (a prompt
# waiting on a pipe) into a failure instead of a CI job that never ends. It is
# absent on macOS, where the check still runs, just without that guard.
GUARD=()
command -v timeout >/dev/null 2>&1 && GUARD=(timeout 30)

printf '\nbuild-apk.sh: unattended behaviour\n'

# ─── 1. no passphrase, no terminal: fail fast, and say why ───────────────────
started="$(date +%s)"
output="$(env -u STORE_PASSWORD ${GUARD[@]+"${GUARD[@]}"} \
  bash "$BUILD" build --keystore "$KEYSTORE" --out "$OUT_DIR" < /dev/null 2>&1)"
code=$?
elapsed=$(( $(date +%s) - started ))

[ "$code" = 4 ] && pass "exits 4 (signing-key problem)" \
  || fail "exited $code, expected 4"
[ "$elapsed" -le 15 ] && pass "stopped in ${elapsed}s — it does not wait" \
  || fail "took ${elapsed}s, which is long enough to look like a hang"
printf '%s' "$output" | grep -q 'no keystore passphrase' \
  && pass "names the missing passphrase" \
  || fail "did not name the missing passphrase"
printf '%s' "$output" | grep -q 'without a terminal' \
  && pass "says it has no terminal to ask on" \
  || fail "did not say why it cannot ask"
printf '%s' "$output" | grep -q 'STORE_PASSWORD' \
  && pass "offers the environment as one way forward" \
  || fail "did not offer STORE_PASSWORD"
printf '%s' "$output" | grep -q '\-T builder' \
  && pass "shows the -T compose command for the other" \
  || fail "did not show the -T compose command"
printf '%s' "$output" | grep -q '1/4' \
  && pass "printed the step banner before stopping" \
  || fail "printed no step banner"
printf '%s' "$output" | grep -q 'not echoed' \
  && fail "printed the interactive prompt to a non-terminal" \
  || pass "printed no prompt at all"

# ─── 2. a passphrase in the environment gets past the prompt ────────────────
output="$(STORE_PASSWORD='not-a-real-passphrase' ${GUARD[@]+"${GUARD[@]}"} \
  bash "$BUILD" build --keystore "$KEYSTORE" --out "$OUT_DIR" < /dev/null 2>&1)"
code=$?

printf '%s' "$output" | grep -q 'no keystore passphrase' \
  && fail "still refused although STORE_PASSWORD was set" \
  || pass "accepts the passphrase from the environment"
printf '%s' "$output" | grep -q '2/4' \
  && pass "moved on to the toolchain step" \
  || fail "never reached the toolchain step (output: $(printf '%s' "$output" | tail -n 3 | tr '\n' ' '))"
{ [ "$code" = 4 ] || [ "$code" = 2 ]; } \
  && pass "then stopped on the fake key / missing toolchain, as it should" \
  || fail "exited $code, expected 4 (key will not open) or 2 (no toolchain)"

# ─── 2b. the passphrase is not echoed anywhere it ran ───────────────────────
printf '%s' "$output" | grep -q 'not-a-real-passphrase' \
  && fail "the passphrase appeared in the script's own output" \
  || pass "the passphrase never appears in the output"

# ─── 3. the help text carries the exact working command ─────────────────────
help="$(bash "$BUILD" --help 2>&1)"
[ $? = 0 ] && pass "--help exits 0" || fail "--help did not exit 0"
printf '%s' "$help" | grep -q 'docker compose --profile build run --rm -T builder' \
  && pass "--help shows the compose command with -T" \
  || fail "--help does not show the -T compose command"
printf '%s' "$help" | grep -q "read -rsp 'Keystore passphrase: '" \
  && pass "--help asks for the passphrase on the host, before docker" \
  || fail "--help does not show the host-side prompt"
printf '%s' "$help" | grep -q 'never as an argument' \
  && pass "--help states the passphrase is never an argument" \
  || fail "--help does not state how the passphrase is handled"

# ─── 4. the passphrase cannot be read out of a process list ─────────────────
grep -q -- '-storepass:env' "$BUILD" \
  && pass "keytool takes the password from the environment" \
  || fail "keytool is not given -storepass:env"
if grep -q -- '-storepass "' "$BUILD" || grep -q -- '-keypass "' "$BUILD"; then
  fail "a password is still passed to keytool as an argument"
else
  pass "no password is passed to keytool as an argument"
fi

printf '\n'
if [ "$fails" = 0 ]; then
  printf '  all checks passed\n\n'
  exit 0
fi
printf '  %s check(s) failed\n\n' "$fails"
exit 1
