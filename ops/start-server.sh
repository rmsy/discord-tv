#!/bin/sh
# Starts the home server the way the launchd service does:
#
#     start-server.sh ENV_FILE LOG_FILE
#
# ENV_FILE holds the settings (ops/discord-tv.env.example). Everything the
# server prints is added to the end of LOG_FILE, which ops/rotate-logs.sh
# keeps from growing without end.
#
# Before the server starts, the HLS folder is deleted and made again. After a
# crash or a power cut it still holds the folders, segments and half-written
# files of channels that are no longer on, and nothing else would ever remove
# them. It stops instead if a setting still holds YOUR_USER.
#
# The server replaces this script (exec), so the signal launchd sends to stop
# the service reaches the server itself, and it stops every stream cleanly.
set -eu

if [ $# -ne 2 ]; then
	echo "usage: start-server.sh ENV_FILE LOG_FILE" >&2
	exit 64
fi
env_file=$1
log_file=$2

mkdir -p "$(dirname "$log_file")"
exec >>"$log_file" 2>&1

# This script is ops/start-server.sh of the checkout it runs.
cd "$(dirname "$0")/../server"

# Node reads the file here exactly as it will for the server below. A
# placeholder left in any setting gives YOUR_USER in place of HLS_DIR.
hls_dir=$(node --env-file="$env_file" -p \
	'Object.values(process.env).some((value) => value.includes("YOUR_USER")) ? "YOUR_USER" : process.env.HLS_DIR ?? ""')
case $hls_dir in
YOUR_USER)
	# It would fail only when a channel starts.
	echo "start-server.sh: $env_file still has YOUR_USER in a setting. Put your user name in its place (docs/deploy.md, install step 2)." >&2
	exit 78
	;;
/*/hls)
	rm -rf "$hls_dir"
	# Made here, so that a folder the server cannot write to stops it now
	# and not at the first channel.
	if ! mkdir -p "$hls_dir"; then
		echo "start-server.sh: could not make HLS_DIR, \"$hls_dir\", from $env_file." >&2
		exit 73
	fi
	;;
*)
	# Not deleting a folder that a slip of the hand could have named.
	echo "start-server.sh: HLS_DIR in $env_file must be a full path to a folder named hls, as in ops/discord-tv.env.example. It is \"$hls_dir\"." >&2
	exit 78
	;;
esac

# instrument.ts starts Sentry before the server loads, when SENTRY_DSN is set.
exec node --env-file="$env_file" --import tsx --import ./instrument.ts index.ts
