# PHP, built from the official image with the extensions applications usually need.
FROM php:8.4-cli-bookworm@sha256:eec8e51a94704052a2f2bee0eac0338b2b7c232428c0a6cc5f7d3374165de4bf AS php
RUN apt-get update \
  && apt-get install -y --no-install-recommends libfreetype6-dev libicu-dev libjpeg62-turbo-dev libpng-dev libpq-dev libwebp-dev libzip-dev \
  && docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp \
  && docker-php-source extract \
  && mkdir /usr/src/php/ext/redis \
  && curl -fsSL -o /tmp/redis.tar.gz https://github.com/phpredis/phpredis/archive/refs/tags/6.2.0.tar.gz \
  && echo "470333b27cbf9485d36b610b81300c06491a6575f22c6801a9cefc55285ed123  /tmp/redis.tar.gz" | sha256sum -c \
  && tar -xzf /tmp/redis.tar.gz -C /usr/src/php/ext/redis --strip-components=1 \
  && docker-php-ext-install -j"$(nproc)" bcmath exif gd intl mysqli pcntl pdo_mysql pdo_pgsql pgsql redis zip \
  && rm -rf /usr/local/include/php /usr/local/php /usr/local/bin/phpdbg /usr/local/bin/php-cgi

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
# The second half of the list is what PHP loads, and clients for the services a project can add.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential ca-certificates chromium-headless-shell curl fonts-liberation git python3 python3-pip python3-venv ripgrep unzip \
    libargon2-1 libcurl4 libfreetype6 libicu72 libjpeg62-turbo libonig5 libpng16-16 libpq5 libreadline8 libsodium23 libsqlite3-0 libwebp7 libxml2 libzip4 \
    mariadb-client postgresql-client redis-tools \
  # The browser draws without a GPU, so Mesa's drivers and LLVM (about 160 MB) can go.
  && dpkg --purge --force-depends libgl1-mesa-dri libllvm15 libz3-4 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=php /usr/local/bin/php /usr/local/bin/
COPY --from=php /usr/local/lib/php /usr/local/lib/php
COPY --from=php /usr/local/etc/php /usr/local/etc/php
COPY --from=composer:2.9@sha256:b09bccd91a78fe8a9ab4b33d707b862e8fe54fec17782e32683ad2a69c46867d /usr/bin/composer /usr/local/bin/composer
# A project with its own image takes Plenum's tools from here, so ripgrep is among them.
RUN cp /usr/bin/rg /usr/local/bin/rg
COPY fsop.mjs browser.mjs claude-chat.mjs /usr/local/lib/plenum/
# The editor's code intelligence for TypeScript and Python, and axe-core for the accessibility check.
RUN npm install --prefix /usr/local/lib/plenum/ts --no-audit --no-fund typescript@7.1.2 pyright@1.1.414 axe-core@4.14.1 && npm cache clean --force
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
# Desktop programs and games, only when the operator asks for them: a virtual screen that the preview
# shows (noVNC), input and screenshots for the playtest agent, software OpenGL, and Godot.
COPY --chmod=755 window.sh /usr/local/bin/plenum-window
ARG GAMES
RUN set -e; if [ "$GAMES" = "1" ]; then \
    apt-get update; \
    apt-get install -y --no-install-recommends --fix-broken; \
    apt-get install -y --no-install-recommends xvfb xauth x11vnc novnc websockify xdotool imagemagick \
      libgl1 libgl1-mesa-dri libllvm15 libz3-4 libx11-6 libxcursor1 libxext6 libxi6 libxinerama1 libxrandr2 libxrender1 libfontconfig1; \
    rm -rf /var/lib/apt/lists/*; \
    printf '<meta http-equiv="refresh" content="0;url=vnc.html?autoconnect=1&resize=scale">' > /usr/share/novnc/index.html; \
    curl -fsSL -o /tmp/godot.zip https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_linux.x86_64.zip; \
    echo "df6cc1aa1dab73ae61bfe9607a4cbcd8e9d8312f1c2792bc7234c2c3bb3b8893  /tmp/godot.zip" | sha256sum -c -; \
    mkdir /opt/godot; unzip -q /tmp/godot.zip -d /opt/godot; rm /tmp/godot.zip; \
    ln -s /opt/godot/Godot_v4.8-stable_linux.x86_64 /usr/bin/godot; \
  fi
# Arduino and ESP32 firmware, only when the operator asks for it: several GB of compilers.
ARG HARDWARE
RUN set -e; if [ "$HARDWARE" = "1" ]; then \
    case "$(dpkg --print-architecture)" in \
      amd64) arch=64bit; sum=dfc19ec8da960ac5ab8b527a8964ce1ba9252b29bf025971c496efc3294f24c4 ;; \
      arm64) arch=ARM64; sum=99d1399218d0ff6979356c922a90758829537ca69835dc0cd85244cf6bb985c6 ;; \
      *) echo "arduino-cli has no build for this processor" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/arduino.tar.gz "https://github.com/arduino/arduino-cli/releases/download/v1.6.1/arduino-cli_1.6.1_Linux_$arch.tar.gz"; \
    echo "$sum  /tmp/arduino.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/arduino.tar.gz -C /usr/local/bin arduino-cli; \
    export ARDUINO_DIRECTORIES_DATA=/opt/arduino ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/arduino \
      ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json; \
    arduino-cli core update-index; \
    arduino-cli core install arduino:avr@1.8.8 esp32:esp32@3.3.13; \
    rm -rf /tmp/arduino /tmp/arduino.tar.gz; \
    chown -R node:node /opt/arduino; \
  fi
ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
# Notebooks and charts, only when the operator asks for them.
ARG NOTEBOOKS
RUN if [ "$NOTEBOOKS" = "1" ]; then \
    pip install --break-system-packages --no-cache-dir \
      pandas==3.0.6 numpy==2.4.6 matplotlib==3.11.2 nbconvert==7.18.0 ipykernel==7.4.0; \
  fi
# A new volume copies this ownership.
RUN mkdir /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot \
  && chown node:node /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot
USER node
WORKDIR /workspace
CMD ["sleep", "infinity"]
