import type { Metadata } from "next";

import { getLocale } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n";
import { LocalRelay } from "@/components/local-relay";
import { SearchShortcut } from "@/components/search-shortcut";
import { ServiceWorker } from "@/components/service-worker";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Plenum", template: "%s · Plenum" },
  description: msg("A self-hosted coding agent by Gaspware"),
};

/** Runs before the first paint: the stored theme, else the system's. */
const THEME_SCRIPT = `
const dark = matchMedia("(prefers-color-scheme: dark)");
const apply = () => {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem("plenum:theme")); } catch {}
  document.documentElement.classList.toggle("dark", stored ? stored === "dark" : dark.matches);
};
apply();
dark.addEventListener("change", apply);
`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  return (
    <html lang={locale} className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <I18nProvider locale={locale}>{children}<LocalRelay /><ServiceWorker /><SearchShortcut /></I18nProvider>
      </body>
    </html>
  );
}
