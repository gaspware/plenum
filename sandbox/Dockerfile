FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential ca-certificates chromium-headless-shell curl fonts-liberation git python3 python3-pip python3-venv ripgrep unzip \
  # The browser draws without a GPU, so Mesa's drivers and LLVM (about 160 MB) can go.
  && dpkg --purge --force-depends libgl1-mesa-dri libllvm15 libz3-4 \
  && rm -rf /var/lib/apt/lists/*
COPY fsop.mjs browser.mjs claude-chat.mjs /usr/local/lib/plenum/
# The editor's code intelligence for TypeScript and Python.
RUN npm install --prefix /usr/local/lib/plenum/ts --no-audit --no-fund typescript@7.1.2 pyright@1.1.414 && npm cache clean --force
# Office Scripts: Microsoft's ExcelScript types (MIT), pinned, for `office-check`.
COPY office-globals.dts /usr/local/lib/plenum/office-globals.d.ts
COPY office-check.sh /usr/local/bin/office-check
RUN curl -fsSL -o /usr/local/lib/plenum/office-scripts.d.ts https://raw.githubusercontent.com/OfficeDev/office-scripts-docs-reference/62ece5e91853e28c8266f1c0ab307032ddceef8f/generate-docs/script-inputs/office-scripts-docs.d.ts \
  && echo "76e9d9bb7bed539185ef8e92f91000c042fb1731f7f6d449f5d207b5d2542eaf  /usr/local/lib/plenum/office-scripts.d.ts" | sha256sum -c - \
  && chmod 644 /usr/local/lib/plenum/office-scripts.d.ts
# Claude Code, only when the operator asks for it. The published package, unmodified.
ARG CLAUDE_CODE
RUN if [ "$CLAUDE_CODE" = "1" ]; then npm install -g --no-audit --no-fund @anthropic-ai/claude-code@2.1.356 && npm cache clean --force; fi
# Other terminal agents, only those the operator names: codex, vibe, opencode, copilot. Published packages, unmodified.
ARG TERMINAL_AGENTS
RUN set -e; agents=" $(echo "$TERMINAL_AGENTS" | tr 'A-Z,' 'a-z ') "; \
  case "$agents" in *" codex "*) npm install -g --no-audit --no-fund @openai/codex@0.180.0 ;; esac; \
  case "$agents" in *" opencode "*) npm install -g --no-audit --no-fund opencode-ai@1.19.6 ;; esac; \
  case "$agents" in *" copilot "*) npm install -g --no-audit --no-fund @github/copilot@1.0.129 ;; esac; \
  case "$agents" in *" vibe "*) \
    pip install --break-system-packages --no-cache-dir uv==0.14.0; \
    UV_TOOL_DIR=/opt/uv/tools UV_PYTHON_INSTALL_DIR=/opt/uv/python UV_TOOL_BIN_DIR=/usr/local/bin \
      uv tool install --no-cache --python 3.13 mistral-vibe==3.2.9 ;; esac; \
  npm cache clean --force
# A new volume copies this ownership.
RUN mkdir /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot \
  && chown node:node /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot
USER node
WORKDIR /workspace
CMD ["sleep", "infinity"]
