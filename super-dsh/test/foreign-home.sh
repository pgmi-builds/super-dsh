#!/usr/bin/env bash
# Test launcher only. This is path/environment isolation, not an OS sandbox.
# Caller must run the application through env -i "${FOREIGN_ENV[@]}".
foreign_home_prepare() {
  local repo="$1" requested="$2" tests home path resolved
  local -a dirs
  repo="$(realpath -e -- "$repo")" || return 1
  tests="$(realpath -e -- "$repo/.tests")" || return 1
  if [ "$tests" != "$repo/.tests" ] || [[ "$requested" != /* ]]; then
    echo 'refusing foreign home: invalid test tree or non-absolute path' >&2; return 1
  fi
  home="$(realpath -m -- "$requested")" || return 1
  case "$home" in "$tests"/*) ;; *) echo 'refusing foreign home outside test tree' >&2; return 1 ;; esac
  dirs=("$home" "$home/.omp" "$home/.omp/agent/sessions" "$home/.codex" "$home/.claude" "$home/.pi/agent" "$home/.pi/sessions" "$home/.config" "$home/.local/share" "$home/.cache" "$home/.gemini")
  # Validate every existing symlink before any mkdir, then recheck each path.
  for path in "${dirs[@]}"; do
    resolved="$(realpath -m -- "$path")" || return 1
    [ "$resolved" = "$path" ] || { echo 'refusing foreign home symlink' >&2; return 1; }
  done
  for path in "${dirs[@]}"; do
    mkdir -p -- "$path" || return 1
    resolved="$(realpath -e -- "$path")" || return 1
    [ "$resolved" = "$path" ] || { echo 'refusing foreign home symlink' >&2; return 1; }
  done
  FOREIGN_ENV=("HOME=$home" "OMP_HOME=$home/.omp" "OMP_NATIVE_HOME=$home/.omp" "OMP_SESSIONS_ROOT=$home/.omp/agent/sessions" "CODEX_HOME=$home/.codex" "CLAUDE_CONFIG_DIR=$home/.claude" "PI_CODING_AGENT_DIR=$home/.pi/agent" "PI_CODING_AGENT_SESSION_DIR=$home/.pi/sessions" "XDG_CONFIG_HOME=$home/.config" "XDG_DATA_HOME=$home/.local/share" "XDG_CACHE_HOME=$home/.cache")
}
