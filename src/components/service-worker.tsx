"use client";

import { useEffect } from "react";

/** The installed app needs the worker to receive what other apps share, not only for alerts. */
export function ServiceWorker() {
  useEffect(() => {
    void navigator.serviceWorker?.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
