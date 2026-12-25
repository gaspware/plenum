#!/bin/bash
# Builds an Android app in the background, since a first build outlasts a single command.
#   android-build start [apk|aab]   from the app's folder
#   android-build wait              up to 9 minutes; exit 3 means still building
# The result is copied to outputs/android/. It is not signed for release: that happens in Plenum.
state=/tmp/plenum-android
case "$1" in
start)
  kind=${2:-apk}
  case "$kind" in apk) task=assembleRelease ;; aab) task=bundleRelease ;; *) echo "usage: android-build start [apk|aab]" >&2; exit 2 ;; esac
  if [ -s $state/pid ] && [ ! -e $state/exit ] && kill -0 "$(cat $state/pid)" 2>/dev/null; then echo "A build is already running: android-build wait" >&2; exit 1; fi
  mkdir -p $state && rm -f $state/exit
  setsid bash -c '
    set -e
    trap "echo \$? > '"$state"'/exit" EXIT
    app=$PWD
    if [ ! -e android/gradlew ] && [ -e package.json ] && grep -q "\"expo\"" package.json; then
      [ -d node_modules ] || npm install --no-audit --no-fund
      CI=1 npx expo prebuild --platform android
    fi
    if [ -e android/gradlew ]; then cd android; elif [ ! -e gradlew ]; then echo "No Android project here (no gradlew)."; exit 1; fi
    [ ! -e ../package.json ] || [ -d ../node_modules ] || (cd .. && npm install --no-audit --no-fund)
    touch '"$state"'/started
    NODE_ENV=production bash ./gradlew '"$task"'
    mkdir -p "$app/outputs/android"
    find . -path "*/build/outputs/*" -name "*.'"$kind"'" -newer '"$state"'/started -exec cp {} "$app/outputs/android/" \;
    ls -l "$app/outputs/android"
  ' > $state/log 2>&1 < /dev/null &
  echo $! > $state/pid
  echo "Building. Run: android-build wait" ;;
wait)
  [ -s $state/pid ] || { echo "Nothing was started." >&2; exit 2; }
  for _ in $(seq 108); do
    [ -e $state/exit ] || ! kill -0 "$(cat $state/pid)" 2>/dev/null && break
    sleep 5
  done
  tail -c 6000 $state/log
  [ -e $state/exit ] && exit "$(cat $state/exit)"
  if kill -0 "$(cat $state/pid)" 2>/dev/null; then echo "Still building: run android-build wait again."; exit 3; fi
  echo "The build stopped without finishing, most likely out of memory."; exit 1 ;;
*) echo "usage: android-build start [apk|aab] | wait" >&2; exit 2 ;;
esac
