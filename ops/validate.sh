#!/bin/sh
# Checks the example files in ops/ and the scripts beside them:
#
#     ops/validate.sh
#
# Run it where development happens, the dev Mac or the cloud, and never on
# the server Mac. It installs nothing. What it starts listens on 127.0.0.1
# only, which it checks for the home server and Caddy, works in a temporary
# folder, and is stopped again before it ends. A port that something else
# takes just before the home server or Caddy can is not a failure: they start
# again on another.
#
# It needs the repo's dependencies (pnpm install), ffmpeg and curl, and Caddy
# for the Caddyfile: the one on the PATH, or the one CADDY names. Without
# Caddy everything else is still checked, and the run fails saying the
# Caddyfile was not.
set -eu

ops=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$ops")
caddy=${CADDY:-caddy}

tmp=$(mktemp -d "${TMPDIR:-/tmp}/discord-tv-validate.XXXXXX")
pids=""
cleanup() {
	for pid in $pids; do
		kill "$pid" 2>/dev/null || true
	done
	rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

ok() {
	echo "ok    $*"
}
fail() {
	echo "FAIL  $*" >&2
	exit 1
}
free_port() {
	node -e 's = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })'
}
# loopback_only PORT WHAT: PORT answers on none of this machine's addresses
# but 127.0.0.1. Prints how many it was asked on.
loopback_only() {
	node -e '
		const net = require("node:net");
		const port = Number(process.argv[1]);
		const hosts = Object.entries(require("node:os").networkInterfaces()).flatMap(
			([name, addresses]) => addresses
				.filter((a) => a.address !== "127.0.0.1")
				.map((a) => (a.address.startsWith("fe80:") ? `${a.address}%${name}` : a.address)),
		);
		const answers = (host) => new Promise((resolve) => {
			const socket = net.connect({ host, port, timeout: 2000 });
			const end = (answered) => { socket.destroy(); resolve(answered); };
			socket.once("connect", () => end(true));
			socket.once("error", () => end(false));
			socket.once("timeout", () => end(false));
		});
		if (hosts.length === 0) {
			console.error("this machine has no address but 127.0.0.1 to ask");
			process.exit(1);
		}
		Promise.all(hosts.map(answers)).then((answered) => {
			const open = hosts.filter((_, i) => answered[i]);
			if (open.length > 0) {
				console.error(`port ${port} answered on ${open.join(" ")}`);
				process.exit(1);
			}
			console.log(hosts.length === 1 ? "1 other address" : `${hosts.length} other addresses`);
		});
	' "$1" || fail "could not show that $2 listens on 127.0.0.1 only"
}
# wait_for SECONDS COMMAND...: true once the command succeeds.
wait_for() {
	deadline=$(($(date +%s) + $1))
	shift
	until "$@" >/dev/null 2>&1; do
		[ "$(date +%s)" -lt "$deadline" ] || return 1
		sleep 0.2
	done
}
stopped() {
	! kill -0 "$1" 2>/dev/null
}
size_of() {
	echo $(($(wc -c <"$1")))
}

# ---------------------------------------------------------------------------
# The scripts parse
# ---------------------------------------------------------------------------

for script in start-server.sh rotate-logs.sh update.sh validate.sh; do
	sh -n "$ops/$script" || fail "$script does not parse"
	[ -x "$ops/$script" ] || fail "$script is not executable"
done
ok "the scripts parse"

# ---------------------------------------------------------------------------
# The launchd files
# ---------------------------------------------------------------------------

# has_true FILE KEY: the key is there and set to true.
has_true() {
	grep -A1 "<key>$2</key>" "$1" | grep -q "<true/>"
}

for plist in "$ops"/*.plist; do
	name=$(basename "$plist")
	if command -v plutil >/dev/null 2>&1; then
		plutil -lint -s "$plist" || fail "$name is not a property list"
	elif command -v xmllint >/dev/null 2>&1; then
		xmllint --noout "$plist" || fail "$name is not well-formed"
	elif command -v python3 >/dev/null 2>&1; then
		python3 -c 'import plistlib, sys; plistlib.load(open(sys.argv[1], "rb"))' "$plist" ||
			fail "$name is not a property list"
	else
		fail "nothing here can read a property list: plutil, xmllint or python3"
	fi
	# launchd knows a service by its Label, and the notes by the file's name.
	grep -q "<string>$(basename "$plist" .plist)</string>" "$plist" ||
		fail "$name: Label is not the file's name"
	has_true "$plist" RunAtLoad || fail "$name does not start at boot"
done
for service in server caddy; do
	plist=$ops/me.isaacmoore.discord-tv.$service.plist
	has_true "$plist" KeepAlive ||
		fail "$(basename "$plist") does not start again after an exit"
done
ok "the launchd files are well-formed, start at boot and restart"

# Placeholders only: no real user's folder in any example or in the notes.
"$repo/scripts/check-personal-paths.sh"

# scripts/ci-changes.sh runs this script for docs/deploy.md because of the
# checks from here on, which read it.
#
# Install steps 2 to 4 in docs/deploy.md copy the examples with sed, which
# fills their placeholders. One a step does not name would reach the server
# Mac as written and fail only there, as YOUR_USER in a Caddyfile once did.
#
# fill_script STEP EXAMPLE: writes $tmp/fill-STEP.sed, which fills what that
# step's sed fills, in the same order, as one name can hold another. The step
# must name EXAMPLE, ops/ included, and fill YOUR_USER with sed.
fill_script() {
	step=$(sed -n "/^$1\. \*\*/,/^$(($1 + 1))\. /p" "$repo/docs/deploy.md")
	echo "$step" | grep -qF "$2" && echo "$step" | grep -qF '"s|YOUR_USER|' ||
		fail "could not find the sed in install step $1 of docs/deploy.md that fills $2"
	echo "$step" | grep -o '"s|[A-Z][A-Z0-9_]*|' | cut -d'|' -f2 |
		awk '!seen[$0]++ { print "s|" $0 "|/filled/in|g" }' >"$tmp/fill-$1.sed"
}
# caps_left: the all-caps words in what is read, one line for them all.
caps_left() {
	tr -c 'A-Za-z0-9_' '\n' | grep -Ex '[A-Z][A-Z0-9_]+' | sort -u | paste -s -d ' ' -
}
# filled_by STEP FILE LEFT: fails unless LEFT, what step STEP leaves in
# FILE, is empty.
filled_by() {
	[ -z "$3" ] ||
		fail "$(basename "$2"): install step $1 in docs/deploy.md leaves $3 as written"
}

# Step 2, the settings: what is left of each value that is set.
fill_script 2 ops/discord-tv.env.example
env=$ops/discord-tv.env.example
filled_by 2 "$env" "$(sed -f "$tmp/fill-2.sed" "$env" | grep -E '^[A-Z0-9_]+=' | cut -d= -f2- | caps_left)"

# Step 3, the Caddyfile: what is left outside the comments.
fill_script 3 ops/Caddyfile
filled_by 3 "$ops/Caddyfile" "$(sed -f "$tmp/fill-3.sed" "$ops/Caddyfile" | sed 's/#.*//' | caps_left)"

# Step 4, the service files: what is left of each value.
fill_script 4 'ops/$plist'
for plist in "$ops"/*.plist; do
	filled_by 4 "$plist" "$(sed -f "$tmp/fill-4.sed" "$plist" | grep -o '<string>[^<]*</string>' |
		sed 's|</*string>||g' | caps_left)"
done
ok "install steps 2 to 4 fill every placeholder: $(cat "$tmp"/fill-*.sed | cut -d'|' -f2 | sort -u | paste -s -d ' ' -)"

# ---------------------------------------------------------------------------
# Every setting is in the example and in the notes, with no real value
# ---------------------------------------------------------------------------

[ -d "$repo/server/node_modules/tsx" ] ||
	fail "the repo's dependencies are missing: run pnpm install --frozen-lockfile"
settings=$(cd "$repo/server" && node --import tsx --input-type=module \
	-e 'import { SETTINGS } from "./config.ts"; console.log(Object.keys(SETTINGS).join(" "))') ||
	fail "could not read SETTINGS from server/config.ts"
for setting in $settings; do
	grep -Eq "^#?$setting=" "$ops/discord-tv.env.example" ||
		fail "$setting is not in ops/discord-tv.env.example"
	grep -q "\`$setting\`" "$repo/docs/deploy.md" ||
		fail "$setting is not in docs/deploy.md"
done
for secret in PASSCODE DEVICE_URL CLOUDFLARE_API_TOKEN; do
	grep -Eqx "#?$secret=" "$ops/discord-tv.env.example" ||
		fail "$secret has a value in ops/discord-tv.env.example"
done
ok "all $(echo "$settings" | wc -w | tr -d ' ') settings are in the example and the notes, with no real values"

# ---------------------------------------------------------------------------
# rotate-logs.sh
# ---------------------------------------------------------------------------

mkdir "$tmp/rotate"
log=$tmp/rotate/server.log
fill() {
	head -c 3000 /dev/zero | tr '\0' x >&9
}
# Held open for adding to, as a running service holds its log.
exec 9>>"$log"

fill
MAX_BYTES=5000 "$ops/rotate-logs.sh" "$log" "$tmp/rotate/no-such.log"
[ "$(size_of "$log")" -eq 3000 ] && [ ! -e "$log.1.gz" ] ||
	fail "rotate-logs.sh touched a log under the limit"

MAX_BYTES=1000 KEEP=2 "$ops/rotate-logs.sh" "$log"
[ "$(size_of "$log")" -eq 0 ] || fail "rotate-logs.sh did not empty the log"
[ "$(gzip -dc "$log.1.gz" | wc -c | tr -d ' ')" -eq 3000 ] ||
	fail "rotate-logs.sh did not keep a copy of the log"
echo "after" >&9
[ "$(cat "$log")" = "after" ] ||
	fail "after rotate-logs.sh the service no longer writes at the start of its log"

for round in 2 3; do
	fill
	MAX_BYTES=1000 KEEP=2 "$ops/rotate-logs.sh" "$log"
done
[ -e "$log.1.gz" ] && [ -e "$log.2.gz" ] && [ ! -e "$log.3.gz" ] ||
	fail "rotate-logs.sh did not keep exactly KEEP copies"

# A rotation that cannot finish says so and costs no old copy.
fill
mkdir "$tmp/no-cp"
printf '#!/bin/sh\nexit 1\n' >"$tmp/no-cp/cp"
chmod +x "$tmp/no-cp/cp"
if PATH="$tmp/no-cp:$PATH" MAX_BYTES=1000 KEEP=2 "$ops/rotate-logs.sh" "$log" 2>/dev/null; then
	fail "rotate-logs.sh said nothing when it could not copy the log"
fi
[ -e "$log.1.gz" ] && [ -e "$log.2.gz" ] && [ "$(size_of "$log")" -gt 1000 ] ||
	fail "rotate-logs.sh threw old copies away for a rotation that failed"
exec 9>&-
ok "rotate-logs.sh rotates a log that is held open, keeps only KEEP copies, and loses none when it fails"

# ---------------------------------------------------------------------------
# start-server.sh, against the fake device
# ---------------------------------------------------------------------------

(cd "$repo/server" && exec node --import tsx testing/main.ts) >"$tmp/fake.json" 2>"$tmp/fake.err" &
fake_pid=$!
pids="$pids $fake_pid"
wait_for 120 test -s "$tmp/fake.json" || {
	cat "$tmp/fake.err" >&2
	fail "the fake device did not start"
}
fake() {
	node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]' "$tmp/fake.json" "$1"
}
fake_url=$(fake url)

# A folder named anything but hls is refused and left alone.
mkdir "$tmp/precious"
echo "keep" >"$tmp/precious/file"
echo "HLS_DIR=$tmp/precious" >"$tmp/bad.env"
if "$ops/start-server.sh" "$tmp/bad.env" "$tmp/bad.log"; then
	fail "start-server.sh started with an HLS_DIR that is not named hls"
fi
[ -e "$tmp/precious/file" ] || fail "start-server.sh deleted a folder that is not named hls"

# A setting still holding a placeholder, or an HLS folder that cannot be
# made, stops the server at its start, saying why.
echo "HLS_DIR=$tmp/YOUR_USER/hls" >"$tmp/placeholder.env"
if "$ops/start-server.sh" "$tmp/placeholder.env" "$tmp/placeholder.log"; then
	fail "start-server.sh started with YOUR_USER in a setting"
fi
grep -q YOUR_USER "$tmp/placeholder.log" && [ ! -e "$tmp/YOUR_USER" ] ||
	fail "start-server.sh did not stop at once on YOUR_USER in a setting, saying so"
echo "HLS_DIR=$tmp/precious/file/hls" >"$tmp/unmakeable.env"
if "$ops/start-server.sh" "$tmp/unmakeable.env" "$tmp/unmakeable.log"; then
	fail "start-server.sh started with an HLS_DIR it cannot make"
fi
grep -q "could not make HLS_DIR" "$tmp/unmakeable.log" ||
	fail "start-server.sh did not say it could not make HLS_DIR"

hls=$tmp/cache/hls
server_settled() {
	grep -Eq '"event":"listening"|EADDRINUSE' "$server_log"
}
fake_stream_url=$(fake streamUrl)
fake_guide_url=$(fake guideUrl)
for try in 1 2 3; do
	# What a crash leaves: a channel's folder with a segment, and a
	# half-written file.
	mkdir -p "$hls/7.1"
	echo "left behind" >"$hls/7.1/segment.ts"
	echo "left behind" >"$hls/7.1/index.m3u8.tmp"
	server_port=$(free_port)
	server_log=$tmp/logs/server-$try.log
	# The passcode is quoted the way the example says one with a # or a space is.
	cat >"$tmp/env" <<SETTINGS
PASSCODE='validate # passcode'
DEVICE_URL=$fake_url
DEVICE_STREAM_URL=$fake_stream_url
GUIDE_URL=$fake_guide_url
GUIDE_CACHE_DIR=$tmp/guide
HLS_DIR=$hls
ENCODER=x264
PORT=$server_port
SETTINGS
	"$ops/start-server.sh" "$tmp/env" "$server_log" &
	server_pid=$!
	pids="$pids $server_pid"
	wait_for 60 server_settled || {
		cat "$server_log" >&2
		fail "start-server.sh did not get the server listening"
	}
	grep -q EADDRINUSE "$server_log" || break
	# Something else took the port first.
	kill "$server_pid" 2>/dev/null || true
done
grep -q '"event":"listening"' "$server_log" || {
	cat "$server_log" >&2
	fail "the server found its port taken 3 times"
}
loopback_only "$server_port" "the home server" >/dev/null
[ ! -e "$hls/7.1" ] || fail "start-server.sh left a crashed channel's folder behind"
# 401 says the server read the quoted passcode: unquoted, "validate" would be let in.
[ "$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' "http://127.0.0.1:$server_port/channels?passcode=validate")" = 401 ] ||
	fail "the server did not read the passcode from the environment file as written"
# launchd stops a service with SIGTERM. It must reach the server itself.
kill -TERM "$server_pid"
wait_for 20 stopped "$server_pid" || fail "the server did not stop on SIGTERM"
grep -q '"event":"stopping"' "$server_log" || fail "the server was stopped without being told"
kill "$fake_pid"
ok "start-server.sh refuses a placeholder or an HLS_DIR it cannot make, clears what a crash left, starts the server on 127.0.0.1 only, and SIGTERM stops it"

# ---------------------------------------------------------------------------
# update.sh, against a scratch repository and stand-ins
# ---------------------------------------------------------------------------

# GitHub is a bare repository and a stand-in for its API, launchd a loop
# that starts the server again whenever it exits, and the home server a
# stand-in kept in the scratch repository, so that a commit can break it.
# npx is a stand-in that writes down each install.
command -v lsof >/dev/null 2>&1 || fail "update.sh needs lsof, and there is none here"
up=$tmp/update
mkdir -p "$up/bin" "$up/logs"
export GIT_AUTHOR_NAME=validate GIT_AUTHOR_EMAIL=validate@example.com \
	GIT_COMMITTER_NAME=validate GIT_COMMITTER_EMAIL=validate@example.com
git init -q --bare "$up/origin.git"
git -C "$up/origin.git" symbolic-ref HEAD refs/heads/main
git clone -q "$up/origin.git" "$up/dev" 2>/dev/null
git -C "$up/dev" checkout -q -b main
mkdir "$up/dev/ops"
cp "$ops/update.sh" "$ops/rotate-logs.sh" "$up/dev/ops/"
echo '{ "packageManager": "pnpm@11.28.8+sha512.0" }' >"$up/dev/package.json"
echo "nodejs 22.23.2" >"$up/dev/.tool-versions"
echo "example" >"$up/dev/ops/Caddyfile"
# server.cjs VERSION: the stand-in, which says VERSION when it is listening.
stand_in() {
	cat <<STANDIN
const fs = require("node:fs");
const http = require("node:http");
const watching = "$up/watching.json";
const server = http.createServer((request, response) => {
  const expected = "Bearer " + encodeURIComponent(process.env.PASSCODE);
  if (request.url !== "/events" || request.headers.authorization !== expected) {
    response.writeHead(401);
    return response.end();
  }
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const viewers = fs.readFileSync(watching, "utf8").trim();
  response.write('data: {"type":"snapshot","viewers":' + viewers + ',"availability":{"anyChannel":true}}\n\n');
});
server.listen(Number(process.env.PORT), "127.0.0.1", () =>
  console.log(JSON.stringify({ event: "listening", version: "$1" })));
process.on("SIGTERM", () => {
  console.log(JSON.stringify({ event: "stopping" }));
  process.exit(0);
});
// Gone with the check's temporary folder.
setInterval(() => fs.existsSync(watching) || process.exit(0), 500);
STANDIN
}
# commit VERSION [broken]: the scratch repository with the stand-in at
# VERSION, or one that exits at once, on main as "GitHub" has it. Prints the
# commit.
commit() {
	if [ $# -eq 2 ]; then
		echo "process.exit(1);" >"$up/dev/server.cjs"
	else
		stand_in "$1" >"$up/dev/server.cjs"
	fi
	git -C "$up/dev" add -A
	git -C "$up/dev" commit -q -m "$1"
	git -C "$up/dev" push -q origin main 2>/dev/null
	git -C "$up/dev" rev-parse HEAD
}
# passes COMMIT: "GitHub" says CI passed on COMMIT last.
passes() {
	printf '{"workflow_runs":[{"head_sha":"%s","head_branch":"main","event":"push","conclusion":"success"}]}' "$1" >"$up/runs.json"
}
watching() {
	echo "$1" >"$up/watching.json"
}
# installed N: the commits of the last N installs.
installed() {
	tail -n "$1" "$up/installs" | cut -d' ' -f1 | paste -s -d ' ' -
}
v1=$(commit 1)
git clone -q "$up/origin.git" "$up/home" 2>/dev/null
passes "$v1"
watching '{}'

cat >"$up/bin/npx" <<NPX
#!/bin/sh
echo "\$(git rev-parse HEAD) \$*" >>"$up/installs"
# The install of the commit named here fails.
[ "\$(git rev-parse HEAD)" != "\$(cat "$up/install-fails" 2>/dev/null)" ] || exit 1
# Someone starts watching while it installs.
[ ! -e "$up/watch-during-install" ] || cat "$up/watch-during-install" >"$up/watching.json"
NPX
chmod +x "$up/bin/npx"

cat >"$up/github.cjs" <<'GITHUB'
const fs = require("node:fs");
const http = require("node:http");
const [runs] = process.argv.slice(2);
const server = http.createServer((request, response) => {
  const asked = "/repos/rmsy/discord-tv/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1";
  if (request.url !== asked || request.headers.authorization) {
    response.writeHead(404);
    return response.end();
  }
  response.end(fs.readFileSync(runs));
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
GITHUB
node "$up/github.cjs" "$up/runs.json" >"$up/github.port" &
pids="$pids $!"
wait_for 20 test -s "$up/github.port" || fail "the stand-in for GitHub's API did not start"

# Quoted the way a passcode with a # or a space must be.
update_passcode="update # passcode $$"
cat >"$up/env" <<SETTINGS
PASSCODE='$update_passcode'
PORT=$(free_port)
SETTINGS
(
	while [ -d "$up" ]; do
		# Whatever it exits with, as KeepAlive does.
		(cd "$up/home" && exec node --env-file="$up/env" server.cjs) >>"$up/logs/server.log" 2>&1 || true
		sleep 0.2
	done
) &
pids="$pids $!"
listens() {
	grep -c '"event":"listening"' "$up/logs/server.log"
}
running() {
	grep '"event":"listening"' "$up/logs/server.log" | tail -n 1 | grep -q "\"version\":\"$1\""
}
wait_for 30 running 1 || fail "the stand-in for the home server did not start"

update_ran=0
update() {
	update_ran=$((update_ran + 1))
	PATH="$up/bin:$PATH" UPDATE_GITHUB_API="http://127.0.0.1:$(cat "$up/github.port")" UPDATE_WAIT_SECONDS=5 \
		"$up/home/ops/update.sh" "$up/env" "$up/logs/server.log" "$up/logs/update.log" || true
	said=$(tail -n 1 "$up/logs/update.log")
}
at() {
	[ "$(git -C "$up/home" rev-parse HEAD)" = "$1" ]
}
# expect WHAT CONDITION...: fails with the updater's last line unless.
expect() {
	what=$1
	shift
	"$@" || fail "update.sh, run $update_ran, $what. It said: $said"
}
said_has() {
	echo "$said" | grep -qF "$1"
}

update
expect "did not say it was up to date" said_has "up to date at"

v2=$(commit 2)
passes "$v2"
watching '{"7.1":2,"11.1":1}'
update
expect "updated while 3 were watching" at "$v1"
expect "did not say 3 were watching" said_has "3 watching"
[ ! -e "$up/installs" ] || fail "update.sh installed while someone was watching"

watching '{}'
listened=$(listens)
update
expect "did not update when nobody was watching" at "$v2"
expect "did not say it updated" said_has "updated from"
grep -qx "$v2 --yes pnpm@11.28.8 install --frozen-lockfile --config.confirm-modules-purge=false" "$up/installs" ||
	fail "update.sh did not install with the pnpm package.json names, at the new commit: $(cat "$up/installs")"
expect "did not restart the server on the new commit" running 2
[ "$(listens)" -eq $((listened + 1)) ] || fail "update.sh restarted the server more than once"

passes "$v1"
update
expect "moved back to an older commit" at "$v2"
expect "did not say the checkout is ahead" said_has "is ahead of"

# A change to what Isaac copies by hand, even a new service file, is his.
echo "nodejs 24.0.0" >"$up/dev/.tool-versions"
v3=$(commit 3)
passes "$v3"
# A commit of the checkout's own, then a change of its own.
echo "mine" >"$up/home/mine"
git -C "$up/home" add mine
git -C "$up/home" commit -q -m mine
update
expect "moved a checkout that is not on main" said_has "commits that are not on main"
git -C "$up/home" reset -q --hard "$v2"
git -C "$up/home" checkout -q -b other
update
expect "moved a branch other than main" said_has "not on the branch main"
git -C "$up/home" checkout -q main
echo "# mine" >>"$up/home/ops/Caddyfile"
update
expect "moved a checkout with changes of its own" said_has "has changes of its own"
git -C "$up/home" checkout -q ops/Caddyfile
update
expect "updated past a new Node version" at "$v2"
expect "did not name .tool-versions" said_has ".tool-versions (Node)"
git -C "$up/home" merge -q --ff-only "$v3"
echo "changed" >"$up/dev/ops/Caddyfile"
echo "<plist/>" >"$up/dev/ops/me.isaacmoore.discord-tv.new.plist"
echo "# changed" >>"$up/dev/ops/rotate-logs.sh"
v4=$(commit 4)
passes "$v4"
update
expect "updated past changes to files copied by hand" at "$v3"
expect "did not name each file copied by hand, and only those" \
	said_has "by hand: ops/Caddyfile ops/me.isaacmoore.discord-tv.new.plist. Update"
git -C "$up/home" merge -q --ff-only "$v4"

# Someone starts watching while it installs: the checkout goes back, and
# the update waits for a run when nobody is.
v5=$(commit 5)
passes "$v5"
watching '{}'
echo '{"7.1":1}' >"$up/watch-during-install"
listened=$(listens)
update
rm "$up/watch-during-install"
expect "did not say someone started watching" said_has "1 watching after installing"
expect "kept the checkout on a commit the server does not run" at "$v4"
[ "$(installed 2)" = "$v5 $v4" ] || fail "update.sh did not install the commit before again: $(cat "$up/installs")"
[ "$(listens)" -eq "$listened" ] || fail "update.sh restarted the server while someone was watching"
update
expect "updated while someone was still watching" said_has "1 watching before updating"
watching '{}'
update
expect "did not update once nobody was watching" running 5
expect "did not say it updated after waiting" said_has "updated from $(echo "$v4" | cut -c1-12) to"

# A commit whose server never says listening: back to the one before, each
# time, until it has failed 3 times.
v6=$(commit 6 broken)
passes "$v6"
for try in 1 2 3; do
	update
	expect "did not go back to the commit before" at "$v5"
	expect "did not say it is back" said_has "and listening"
	expect "did not restart the server on the commit before" running 5
	[ "$(installed 2)" = "$v6 $v5" ] || fail "update.sh did not install the commit before again: $(cat "$up/installs")"
done
for told in "tried again later (1 of 3)" "tried again later (2 of 3)" "not tried again until a newer commit passes"; do
	grep -qF "did not say listening within 5 seconds. Going back to $(echo "$v5" | cut -c1-12); $(echo "$v6" | cut -c1-12) is $told" "$up/logs/update.log" ||
		fail "update.sh did not say, as it went back, that $v6 is $told"
done
update
expect "tried a commit a fourth time" at "$v5"
expect "did not say why it stays" said_has "failed 3 times"

# A commit whose install fails: back to the one before, and tried again.
v7=$(commit 7)
passes "$v7"
echo "$v7" >"$up/install-fails"
update
rm "$up/install-fails"
expect "did not go back after a failed install" at "$v5"
expect "did not say the install failed" said_has "could not be installed"
update
expect "did not try again after a failed install" running 7

# A run that finds another going does nothing; one left from a power cut is
# taken over.
sh -c 'sleep 30; :' update.sh >/dev/null 2>&1 &
holder=$!
pids="$pids $holder"
ln -s "$holder" "$up/home/.git/discord-tv-update/lock"
update
expect "did not leave a run still going alone" said_has "is still going"
pkill -P "$holder" || true
wait "$holder" || true
update
expect "did not take over a lock left behind" said_has "up to date"

if grep -nF "$update_passcode" "$up/logs/update.log"; then
	fail "update.sh wrote the passcode to its log"
fi
ok "update.sh updates only when nobody is watching, only forward, never over changes or past a file copied by hand, goes back when an install fails or the server does not come back, and waits for a run still going"

# ---------------------------------------------------------------------------
# The Caddyfile
# ---------------------------------------------------------------------------

if ! command -v "$caddy" >/dev/null 2>&1; then
	echo "FAIL  the Caddyfile was NOT checked: no caddy on the PATH. Install Caddy, or name one with CADDY=/path/to/caddy." >&2
	exit 1
fi
# Caddy keeps its own files in the temporary folder too.
export XDG_DATA_HOME="$tmp/caddy-data" XDG_CONFIG_HOME="$tmp/caddy-config"
caddy_logs=$tmp/caddy-logs

# The example as Isaac would have it, with only the log's folder changed.
sed "s|/Users/YOUR_USER/Library/Logs/discord-tv|$caddy_logs|" "$ops/Caddyfile" >"$tmp/Caddyfile"
"$caddy" validate --config "$tmp/Caddyfile" --adapter caddyfile >"$tmp/caddy-validate.out" 2>&1 || {
	cat "$tmp/caddy-validate.out" >&2
	fail "caddy validate refused ops/Caddyfile"
}
ok "caddy validate accepts ops/Caddyfile ($("$caddy" version | cut -d' ' -f1))"

# The same file run for real, changed only so that it can run here: plain
# HTTP on a local port in place of the real name and its certificate,
# listening on 127.0.0.1 only, a stand-in for the home server behind it, and
# no admin port.
cat >"$tmp/upstream.cjs" <<'UPSTREAM'
const http = require("node:http");
const server = http.createServer((request, response) => {
  if (request.url.startsWith("/ok")) return response.end("ok");
  if (request.url.startsWith("/stream")) {
    // Never ends, like /events for as long as a page is open.
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    return response.write("data: open\n\n");
  }
  // Anything else fails, the way a request does while the server restarts.
  request.socket.destroy();
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
UPSTREAM
node "$tmp/upstream.cjs" >"$tmp/upstream.port" &
pids="$pids $!"
wait_for 20 test -s "$tmp/upstream.port" || fail "the stand-in for the home server did not start"
upstream=127.0.0.1:$(cat "$tmp/upstream.port")

passcode="validate-passcode-$$"
status() {
	curl -s --noproxy '*' --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$site_port$1"
}
passes_on() {
	[ "$(status "/ok-never-logged?passcode=$passcode")" = 200 ]
}
caddy_settled() {
	passes_on || grep -q "address already in use" "$caddy_out"
}
for try in 1 2 3; do
	site_port=$(free_port)
	# A site address names the requests the site answers, not where Caddy
	# listens. Without bind, Caddy listens on every address of the machine.
	awk -v site="http://127.0.0.1:$site_port" -v upstream="$upstream" '
		/^\{$/ && !admin { print; print "\tadmin off"; admin = 1; next }
		/^tv-home\.isaacmoore\.me \{$/ { print site " {"; print "\tbind 127.0.0.1"; next }
		{ sub(/reverse_proxy 127\.0\.0\.1:8080/, "reverse_proxy " upstream); print }
	' "$tmp/Caddyfile" >"$tmp/Caddyfile.run"
	for changed in "admin off" "http://127.0.0.1:$site_port {" "bind 127.0.0.1" "reverse_proxy $upstream"; do
		grep -qF "$changed" "$tmp/Caddyfile.run" ||
			fail "could not prepare ops/Caddyfile to run here: \"$changed\" did not go in"
	done
	caddy_out=$tmp/caddy-$try.out
	"$caddy" run --config "$tmp/Caddyfile.run" --adapter caddyfile >"$caddy_out" 2>&1 &
	caddy_pid=$!
	pids="$pids $caddy_pid"
	wait_for 30 caddy_settled || {
		cat "$caddy_out" >&2
		fail "Caddy did not pass a request on to the server behind it"
	}
	grep -q "address already in use" "$caddy_out" || break
	# Something else took the port first.
	kill "$caddy_pid" 2>/dev/null || true
done
if grep -q "address already in use" "$caddy_out"; then
	cat "$caddy_out" >&2
	fail "Caddy found its port taken 3 times"
fi
asked=$(loopback_only "$site_port" Caddy)
# A request that fails behind Caddy gives it an error to write down.
[ "$(status "/events?passcode=$passcode&after=1")" = 502 ] ||
	fail "Caddy did not answer 502 for a request that failed behind it"

# A page that is open holds a stream that never ends. Caddy must stop anyway.
curl -s -N --noproxy '*' --max-time 120 "http://127.0.0.1:$site_port/stream?passcode=$passcode" >"$tmp/stream.out" 2>/dev/null &
pids="$pids $!"
wait_for 20 test -s "$tmp/stream.out" || fail "Caddy did not pass a stream on as it arrived"
kill -TERM "$caddy_pid"
wait_for 20 stopped "$caddy_pid" ||
	fail "Caddy did not stop on SIGTERM while a stream was open"

if grep -rn "$passcode" "$caddy_logs" "$caddy_out"; then
	fail "Caddy wrote the passcode to a log"
fi
grep -rq "/events" "$caddy_logs" "$caddy_out" || {
	cat "$caddy_out" "$caddy_logs"/* >&2
	fail "Caddy wrote nothing about the failed request, so the filter was not put to the test"
}
if grep -rn "ok-never-logged" "$caddy_logs" "$caddy_out"; then
	fail "Caddy keeps an access log"
fi
ok "Caddy, as run here, listens on 127.0.0.1 only (no answer on $asked), logs a failed request without its passcode, keeps no access log, and stops with a stream open"

echo "All of ops/ is in order."
