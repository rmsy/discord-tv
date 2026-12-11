#!/bin/sh
# Keeps the logs from growing without end:
#
#     rotate-logs.sh LOG_FILE...
#
# A log larger than MAX_BYTES (10 MiB unless set) is copied to LOG_FILE.1.gz
# and then emptied where it is. Older copies move up a number, and only KEEP
# of them (5 unless set) are kept.
#
# The log is emptied in place, not renamed, because the service writing it
# holds it open and would follow a renamed file. Both services add to the end
# of their file, so they carry on from the new, empty end. A line written
# between the copy and the emptying is lost.
#
# Caddy rolls caddy.log by itself (ops/Caddyfile), and ops/update.sh runs
# this on update.log at each check, so neither is listed in the service file.
set -u

max_bytes=${MAX_BYTES:-10485760}
keep=${KEEP:-5}
failed=0

rotate() {
	log=$1
	# The new copy is made first, so a rotation that cannot finish costs no
	# old copy.
	cp "$log" "$log.new" || return 1
	# In a subshell: a ":" that cannot open its file would end the script.
	if ! (: >"$log"); then
		rm -f "$log.new"
		return 1
	fi
	gzip -f "$log.new" || return 1

	n=$keep
	rm -f "$log.$n.gz" || return 1
	while [ "$n" -gt 1 ]; do
		older=$n
		n=$((n - 1))
		if [ -f "$log.$n.gz" ]; then
			mv "$log.$n.gz" "$log.$older.gz" || return 1
		fi
	done
	mv "$log.new.gz" "$log.1.gz"
}

for log in "$@"; do
	[ -f "$log" ] || continue
	# The arithmetic drops the spaces macOS puts in front of the count.
	size=$(($(wc -c <"$log")))
	[ "$size" -gt "$max_bytes" ] || continue
	if ! rotate "$log"; then
		echo "rotate-logs.sh: could not rotate $log" >&2
		failed=1
	fi
done

exit "$failed"
