#!/bin/sh
# Starts the home server the way the launchd service does:
#
#     start-server.sh ENV_FILE LOG_FILE
#
# ENV_FILE holds the settings (ops/discord-tv.env.example). Everything the
# server prints is added to the end of LOG_FILE, which ops/rotate-logs.sh
# keeps from growing without end.
#
# Before the server starts, the HLS folder is deleted. After a crash or a
# power cut it still holds the folders, segments and half-written files of
# channels that are no longer on, and nothing else would ever remove them.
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

# Node reads the file here exactly as it will for the server below.
hls_dir=$(node --env-file="$env_file" -p 'process.env.HLS_DIR ?? ""')
case $hls_dir in
/*/hls)
	rm -rf "$hls_dir"
	;;
*)
	# Not deleting a folder that a slip of the hand could have named.
	echo "start-server.sh: HLS_DIR in $env_file must be a full path to a folder named hls, as in ops/discord-tv.env.example. It is \"$hls_dir\"." >&2
	exit 78
	;;
esac

exec node --env-file="$env_file" --import tsx index.ts
