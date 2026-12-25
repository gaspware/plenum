import { cookies, headers } from "next/headers";
import { cache } from "react";

import { getCurrentUser } from "@/lib/auth/current-user";

import { isLocale, preferredLocale, translate, type Locale, type Translate } from "./index";

/** The signed-in person's language, else what the browser asks for. */
export const getLocale = cache(async (): Promise<Locale> => {
  const user = await getCurrentUser();
  if (isLocale(user?.locale)) return user.locale;
  const chosen = (await cookies()).get("plenum_locale")?.value;
  return isLocale(chosen) ? chosen : preferredLocale((await headers()).get("accept-language"));
});

export async function getT(): Promise<Translate> {
  const locale = await getLocale();
  return (text, vars) => translate(locale, text, vars);
}
