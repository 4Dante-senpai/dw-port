#!/bin/sh
# Prints the job environment (cgroup throttling and pressure, CPU, shm, Chromium build) so runs on
# different hosts can be compared. Missing data prints "unknown"; always exits 0.
# Usage: env_report.sh <label>
label=${1:-report}
cg=/sys/fs/cgroup
val() { cat "$1" 2>/dev/null | tr '\n' ' ' || true; }
show() { v=$(val "$2"); echo "$1: ${v:-unknown}"; }
echo "== env_report $label =="
echo "date_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo unknown)"
echo "image: ${CI_JOB_IMAGE:-unknown}"
echo "nproc: $(nproc 2>/dev/null || echo unknown)"
show cpu.max $cg/cpu.max
show cpu.stat $cg/cpu.stat
show cpu.pressure $cg/cpu.pressure
show memory.pressure $cg/memory.pressure
show io.pressure $cg/io.pressure
echo "dev_shm: $(df -kP /dev/shm 2>/dev/null | awk 'NR==2{print $2" KiB"}' | grep . || echo unknown)"
if [ -e /dev/dri ]; then echo "dev_dri: present"; else echo "dev_dri: absent"; fi
echo "cpu_model: $(awk -F: '/model name/{print $2; exit}' /proc/cpuinfo 2>/dev/null | grep . || echo unknown)"
echo "cpu_mhz: $(awk -F: '/cpu MHz/{n++; s+=$2; if(!m||$2<m)m=$2; if($2>x)x=$2} END{if(n)printf "avg %.0f min %.0f max %.0f over %d", s/n, m, x, n}' /proc/cpuinfo 2>/dev/null | grep . || echo unknown)"
echo "loadavg: $(cat /proc/loadavg 2>/dev/null || echo unknown)"
echo "chromium: $(ls "${PLAYWRIGHT_BROWSERS_PATH:-/nonexistent}" 2>/dev/null | grep chromium | tr '\n' ' ' | grep . || echo unknown)"
exit 0
