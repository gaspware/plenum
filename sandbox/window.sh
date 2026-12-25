#!/bin/sh
# plenum-window "<command>": runs a desktop program or game on a virtual screen and serves that screen
# as a web page on $PORT, for Plenum's preview. No GPU and no sound: OpenGL is drawn by the CPU.
set -u
command -v Xvfb >/dev/null || {
  echo "The window view needs Plenum's default sandbox image built with GAMES=1."
  exit 1
}
DIR=/tmp/plenum-window
mkdir -p "$DIR"
rm -f "$DIR/exit" "$DIR/pid" /tmp/.X99-lock /tmp/.X11-unix/X99
: > "$DIR/log"
export DISPLAY=:99 LIBGL_ALWAYS_SOFTWARE=1 SDL_AUDIODRIVER=dummy
Xvfb :99 -screen 0 "${PLENUM_WINDOW_SIZE:-1024x640}x24" -nolisten tcp >/dev/null 2>&1 &
for i in $(seq 50); do [ -e /tmp/.X11-unix/X99 ] && break; sleep 0.1; done
x11vnc -display :99 -localhost -rfbport 5900 -nopw -forever -shared -quiet >/dev/null 2>&1 &
websockify --web /usr/share/novnc "127.0.0.1:${PORT:-6080}" 127.0.0.1:5900 >/dev/null 2>&1 &
server=$!
# Stops by itself, so a forgotten game does not keep a processor busy. The group is this whole app.
(sleep "${PLENUM_WINDOW_SECONDS:-7200}"; kill 0) &
tail -f "$DIR/log" &
sh -c "$*" >> "$DIR/log" 2>&1 &
echo $! > "$DIR/pid"
wait $!
code=$?
echo "$code" > "$DIR/exit"
sleep 1
echo "The program ended with exit code $code. The screen stays up."
wait $server
