#!/bin/sh
# Keeps the home server on the newest commit of main that passed CI (D34),
# and restarts it only when nobody is watching:
#
#     update.sh ENV_FILE SERVER_LOG LOG_FILE
#
# ENV_FILE is the home server's environment file, SERVER_LOG the log its
# service writes, and LOG_FILE where this script says what it did, one line
# for each check. The launchd service ops/me.isaacmoore.discord-tv.update.plist
# runs it every 5 minutes, from the checkout it updates: this file's own.
#
# What each run does, and when it changes nothing, is in "Updates" in
# docs/deploy.md. The functions below say how.
#
# What it keeps between runs is in the checkout's .git/discord-tv-update/.
# It never logs the passcode.
#
# UPDATE_GITHUB_API and UPDATE_WAIT_SECONDS are for ops/validate.sh, which
# runs it against stand-ins.
set -u

ops=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$ops")
github_api=${UPDATE_GITHUB_API:-https://api.github.com}
wait_seconds=${UPDATE_WAIT_SECONDS:-60}
# How many times one commit is tried before it is left until a newer passes.
max_tries=3

say() {
	echo "$(date '+%Y-%m-%d %H:%M:%S') $*"
}
size_of() {
	if [ -f "$1" ]; then echo $(($(wc -c <"$1"))); else echo 0; fi
}
short() {
	echo "$1" | cut -c1-12
}

# The newest commit of main whose push run of the CI workflow passed.
newest_passed() {
	node -e '
		const [api] = process.argv.slice(1);
		const url = `${api}/repos/rmsy/discord-tv/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1`;
		fetch(url, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "discord-tv-update" },
			signal: AbortSignal.timeout(20_000),
		})
			.then(async (response) => {
				if (!response.ok) {
					const spent = response.headers.get("x-ratelimit-remaining") === "0";
					throw new Error(spent ? "GitHub says too many asks this hour" : `GitHub answered ${response.status}`);
				}
				const run = (await response.json()).workflow_runs?.[0];
				if (!run) throw new Error("GitHub lists no passing CI run on main");
				if (run.head_branch !== "main" || run.event !== "push" ||
					run.conclusion !== "success" || !/^[0-9a-f]{40}$/.test(run.head_sha)) {
					throw new Error("GitHub answered with a run that is not a passing push to main");
				}
				console.log(run.head_sha);
			})
			.catch((error) => {
				console.error(error.message);
				process.exit(1);
			});
	' "$github_api"
}

# How many are watching, across every channel, from the first event of
# /events: a snapshot. Reading it makes no session, so it counts as no
# viewer and keeps no channel on.
watching() {
	node --env-file="$env_file" -e '
		const loopback = ["", "0.0.0.0", "::"].includes(process.env.HOST ?? "");
		const host = loopback ? "127.0.0.1" : process.env.HOST;
		const url = `http://${host.includes(":") ? `[${host}]` : host}:${process.argv[1]}/events`;
		const fail = (why) => {
			console.error(why);
			process.exit(1);
		};
		setTimeout(() => fail("the home server sent nothing on /events for 10 seconds"), 10_000).unref();
		(async () => {
			// In the header, as the page sends it, and so never in a log.
			const response = await fetch(url, {
				headers: { Authorization: `Bearer ${encodeURIComponent(process.env.PASSCODE ?? "")}` },
			});
			if (response.status === 401) fail("the home server refused the passcode in the settings");
			if (!response.ok) fail(`the home server answered ${response.status} on /events`);
			const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
			let text = "";
			while (!text.includes("\n\n")) {
				const { value, done } = await reader.read();
				if (done) break;
				text += value;
			}
			const data = text.split("\n\n")[0].split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trimStart())
				.join("\n");
			let event;
			try {
				event = JSON.parse(data);
			} catch {
				fail("the first event of /events could not be read");
			}
			const counts = Object.values(event?.viewers ?? {});
			if (event?.type !== "snapshot" || !counts.every((count) => Number.isInteger(count) && count >= 0)) {
				fail("the first event of /events was not a snapshot of who is watching");
			}
			console.log(counts.reduce((sum, count) => sum + count, 0));
			process.exit(0);
		})().catch(() => fail(`the home server did not answer at ${url}`));
	' "$port" 2>&1
}

# nobody_watching WHEN: true when nobody is, saying why not otherwise.
nobody_watching() {
	answer=$(watching)
	case $answer in
	0) return 0 ;;
	[1-9]*) say "$answer watching $1: waiting until nobody is." ;;
	*) say "could not tell who is watching $1, so waiting: $answer." ;;
	esac
	return 1
}

# The dependencies of the checkout as it is now, with the pnpm it names, so
# the service needs no pnpm of its own: npx comes with Node.
install() {
	manager=$(node -p 'require("./package.json").packageManager ?? ""' | cut -d+ -f1)
	case $manager in
	pnpm@[0-9]*) ;;
	*)
		say "package.json names no pnpm version, so nothing was installed."
		return 1
		;;
	esac
	if ! npm_config_update_notifier=false npx --yes "$manager" install --frozen-lockfile \
		--config.confirm-modules-purge=false </dev/null >"$state/install.out" 2>&1; then
		say "pnpm install failed at $(short "$(git rev-parse HEAD)"). Its last lines:"
		tail -n 15 "$state/install.out"
		return 1
	fi
}

# Stops the home server, which launchd starts again, and waits for the new
# one's `listening` in its log.
restart() {
	from=$(size_of "$server_log")
	# Whatever of this user's listens on the server's port: the server.
	pids=$(lsof -nP -t -a -u "$(id -u)" -iTCP:"$port" -sTCP:LISTEN 2>/dev/null)
	for pid in $pids; do
		kill -TERM "$pid" 2>/dev/null
	done
	# launchd too gives a service 20 seconds before it kills it.
	for pid in $pids; do
		tries=0
		while kill -0 "$pid" 2>/dev/null && [ "$tries" -lt 100 ]; do
			sleep 0.2
			tries=$((tries + 1))
		done
		if kill -0 "$pid" 2>/dev/null; then
			kill -KILL "$pid"
		fi
	done
	deadline=$(($(date +%s) + wait_seconds))
	while [ "$(date +%s)" -lt "$deadline" ]; do
		# The log was rotated meanwhile: all of it is new.
		[ "$(size_of "$server_log")" -ge "$from" ] || from=0
		if tail -c +$((from + 1)) "$server_log" 2>/dev/null | grep -q '"event":"listening"'; then
			return 0
		fi
		sleep 0.5
	done
	return 1
}

# go_to COMMIT: the checkout at COMMIT, with its dependencies.
go_to() {
	git reset --quiet --keep "$1" && install
}

# How many times COMMIT failed to install or to come back up, in a row.
failures_of() {
	if [ -f "$state/failed" ] && read -r commit count <"$state/failed" && [ "$commit" = "$1" ]; then
		echo "$count"
	else
		echo 0
	fi
}

# go_back BEFORE COMMIT WHY [restart]: after COMMIT failed for WHY, the
# checkout back at BEFORE, and the server restarted on it if asked. COMMIT
# is tried again at a later run, at most max_tries times in all: a device
# that does not answer for a minute can stop a good commit too.
go_back() {
	count=$(($(failures_of "$2") + 1))
	echo "$2 $count" >"$state/failed"
	if [ "$count" -ge "$max_tries" ]; then
		next="not tried again until a newer commit passes"
	else
		next="tried again later ($count of $max_tries)"
	fi
	say "$(short "$2") $3. Going back to $(short "$1"); $(short "$2") is $next."
	if ! go_to "$1"; then
		say "could not go back to $(short "$1") either. Update by hand (docs/deploy.md, \"Update by hand\")."
		return 1
	fi
	[ $# -eq 4 ] || return 0
	if restart; then
		say "back on $(short "$1") and listening."
	else
		say "back on $(short "$1"), and the server still did not say listening. Read $server_log."
	fi
}

# A run that finds one still going does nothing. The lock names the run
# that holds it.
take_lock() {
	lock=$state/lock
	ln -s "$$" "$lock" 2>/dev/null && return 0
	holder=$(readlink "$lock")
	# After a power cut this run can have the id the one that held it had.
	if [ "$holder" != "$$" ] && ps -p "$holder" -o command= 2>/dev/null | grep -q update.sh; then
		say "the run started before (process $holder) is still going: doing nothing."
		return 1
	fi
	# Left by a run that ended without letting go, as at a power cut.
	rm -f "$lock"
	ln -s "$$" "$lock" 2>/dev/null
}

# The whole run is in one function, so the shell has read all of it before
# it starts: a run that moves the checkout replaces this very file.
main() {
	if [ $# -ne 3 ]; then
		echo "usage: update.sh ENV_FILE SERVER_LOG LOG_FILE" >&2
		return 64
	fi
	env_file=$1
	server_log=$2
	log_file=$3

	mkdir -p "$(dirname "$log_file")"
	exec >>"$log_file" 2>&1
	"$ops/rotate-logs.sh" "$log_file"
	cd "$repo" || return 1
	state=$(git rev-parse --absolute-git-dir)/discord-tv-update
	mkdir -p "$state"
	take_lock || return 0
	trap 'rm -f "$state/lock"' EXIT
	trap 'exit 1' INT TERM

	head=$(git rev-parse HEAD)
	# The server's port, read as the server reads it.
	port=$(node --env-file="$env_file" -p 'process.env.PORT || 8080')

	target=$(newest_passed 2>&1) || {
		say "could not ask GitHub for the newest commit that passed: $target."
		return 1
	}
	if [ "$target" = "$head" ]; then
		say "up to date at $(short "$head")."
		return 0
	fi
	if [ "$(failures_of "$target")" -ge "$max_tries" ]; then
		say "$(short "$target") failed $max_tries times: staying on $(short "$head") until a newer commit passes."
		return 0
	fi
	if [ "$(git symbolic-ref --quiet --short HEAD)" != main ]; then
		say "the checkout is not on the branch main: changing nothing. Put it back on main by hand (docs/deploy.md, \"Update by hand\")."
		return 0
	fi

	# Fetched already by a run that then waited for nobody to be watching.
	if ! git cat-file -e "$target^{commit}" 2>/dev/null &&
		! git fetch --quiet origin main; then
		say "could not fetch main from GitHub."
		return 1
	fi
	if ! git merge-base --is-ancestor "$target" origin/main 2>/dev/null; then
		say "$(short "$target") is not on main as fetched: changing nothing."
		return 1
	fi
	if git merge-base --is-ancestor "$target" HEAD; then
		say "the checkout's $(short "$head") is ahead of $(short "$target"): changing nothing until a newer commit passes."
		return 0
	fi
	if ! git merge-base --is-ancestor HEAD "$target"; then
		say "the checkout's $(short "$head") has commits that are not on main: changing nothing. Put it back on main by hand (docs/deploy.md, \"Update by hand\")."
		return 0
	fi
	if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
		say "the checkout has changes of its own: changing nothing until they are gone (git status)."
		return 0
	fi
	# Isaac copies these out of the checkout, so an update cannot reach his
	# copies ("Update by hand" in docs/deploy.md). The scripts in ops/ run from the
	# checkout and need nothing. Quoted, so that git matches the new files.
	changed=$(git diff --name-only "$head" "$target" -- 'ops/*.plist' ops/Caddyfile ops/discord-tv.env.example |
		paste -s -d ' ' -)
	node_was=$(git show "$head:.tool-versions" 2>/dev/null | grep '^nodejs ')
	node_is=$(git show "$target:.tool-versions" 2>/dev/null | grep '^nodejs ')
	[ "$node_was" = "$node_is" ] || changed="${changed:+$changed }.tool-versions (Node)"
	if [ -n "$changed" ]; then
		say "$(short "$target") changes what you copy by hand: $changed. Update by hand (docs/deploy.md, \"Update by hand\"); until then, staying on $(short "$head")."
		return 0
	fi

	nobody_watching "before updating to $(short "$target")" || return 0
	if ! go_to "$target"; then
		go_back "$head" "$target" "could not be installed"
		return 1
	fi
	# Someone started watching while it installed. The checkout goes back
	# too, so that it always holds what the server runs: a server that
	# restarts by itself meanwhile never starts on a commit not yet checked.
	if ! nobody_watching "after installing $(short "$target")"; then
		go_to "$head" || say "could not go back to $(short "$head"). Update by hand (docs/deploy.md, \"Update by hand\")."
		return 0
	fi
	if ! restart; then
		go_back "$head" "$target" "did not say listening within $wait_seconds seconds" restart
		return 1
	fi
	rm -f "$state/failed"
	say "updated from $(short "$head") to $(short "$target"): the server is listening."
}

main "$@"
exit
