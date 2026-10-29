#!/bin/zsh
# Separate environments keep experimental packages out of production speech workers.
set -euo pipefail
umask 077
REPO_ROOT=${0:A:h:h}
TOOLS_ROOT=${YTS_RESEARCH_TOOLS_ROOT:-$HOME/.local/share/ytstudio}
PYTHON_BIN=${YTS_RESEARCH_BOOTSTRAP_PYTHON:-$HOME/.local/bin/python3.12}
for entry in 'research-venv:reference-tools.txt' 'research-whisperx-venv:reference-whisperx.txt' 'research-vlm-venv:reference-vlm.txt'; do
  VENV_NAME=${entry%%:*}
  REQUIREMENTS_NAME=${entry#*:}
  if [[ ! -x "$TOOLS_ROOT/$VENV_NAME/bin/python" ]]; then uv venv --python "$PYTHON_BIN" "$TOOLS_ROOT/$VENV_NAME"; fi
  uv pip install --python "$TOOLS_ROOT/$VENV_NAME/bin/python" -r "$REPO_ROOT/scripts/$REQUIREMENTS_NAME"
done
