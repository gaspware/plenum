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
# Android builds are optional, see below. Its JDK comes now: the purge further down leaves apt unable to install.
ARG ANDROID
# The second half of the list is what PHP loads, and clients for the services a project can add.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential ca-certificates chromium-headless-shell curl fonts-liberation git python3 python3-pip python3-venv ripgrep unzip \
    libargon2-1 libcurl4 libfreetype6 libicu72 libjpeg62-turbo libonig5 libpng16-16 libpq5 libreadline8 libsodium23 libsqlite3-0 libwebp7 libxml2 libzip4 \
    mariadb-client postgresql-client redis-tools \
    $([ "$ANDROID" = "1" ] && echo openjdk-17-jdk-headless zip) \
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
# The Android SDK and a JDK, only when the operator asks for them: several gigabytes, x86-64 only.
# Building with it accepts Google's Android SDK License. Gradle fetches whatever else a project asks for.
ENV ANDROID_HOME=/opt/android-sdk
RUN set -e; [ "$ANDROID" = "1" ] || exit 0; \
  curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip; \
  echo "c71a5ad028f8cd0ed744b0876beb0007f93d082a7ba3e215685bb2b6420da9d3  /tmp/tools.zip" | sha256sum -c -; \
  mkdir -p $ANDROID_HOME/cmdline-tools; unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools; \
  mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest; rm /tmp/tools.zip; \
  yes | $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager --licenses > /dev/null; \
  $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1" > /dev/null; \
  ln -s $ANDROID_HOME/build-tools/36.0.0/apksigner $ANDROID_HOME/build-tools/36.0.0/zipalign /usr/local/bin/; \
  mkdir -p /home/node/.gradle; \
  printf '%s\n' org.gradle.jvmargs='-Xmx2g -XX:MaxMetaspaceSize=512m' org.gradle.daemon=false org.gradle.workers.max=2 \
    kotlin.compiler.execution.strategy=in-process reactNativeArchitectures=arm64-v8a > /home/node/.gradle/gradle.properties; \
  chown -R node:node /home/node/.gradle $ANDROID_HOME
COPY android-build.sh /usr/local/bin/android-build
COPY store-kit.mjs /usr/local/bin/store-kit
# A new volume copies this ownership.
RUN mkdir /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot \
  && chown node:node /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot
USER node
WORKDIR /workspace
CMD ["sleep", "infinity"]
