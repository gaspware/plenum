/**
 * Interface text. English is written where it is used and is also the key;
 * each other language is one file that maps the English to its own words.
 */
import { nb } from "./nb";

export const LOCALES = { en: "English", nb: "Norsk (bokmål)" } as const;
export type Locale = keyof typeof LOCALES;
const DICTIONARIES: Record<Locale, Record<string, string>> = { en: {}, nb };

/** What `Intl` calls each language. */
export const DATE_LOCALES: Record<Locale, string> = { en: "en-US", nb: "nb-NO" };

export const isLocale = (value: unknown): value is Locale => typeof value === "string" && Object.hasOwn(LOCALES, value);

export type Vars = Record<string, unknown>;
export type Translate = (text: string, vars?: Vars) => string;

/** Marks text that is translated later, where it is shown. A test reads these. */
export const msg = <S extends string>(text: S) => text;

const PLACEHOLDER = /\{(\w+)\}/g;
export const fill = (text: string, vars?: Vars) =>
  vars ? text.replace(PLACEHOLDER, (all, name) => Object.hasOwn(vars, name) ? String(vars[name]) : all) : text;

const patterns = new Map<Locale, [RegExp, string[], string][]>();

/** Keys with placeholders, to recognise a message the server has already filled in. */
function patternsOf(locale: Locale) {
  let found = patterns.get(locale);
  if (!found) {
    found = Object.entries(DICTIONARIES[locale])
      // A key that is mostly placeholders would match anything.
      .filter(([key]) => key.search(PLACEHOLDER) >= 0 && key.replace(PLACEHOLDER, "").replace(/\W/g, "").length >= 8)
      // The most specific first.
      .sort(([a], [b]) => b.replace(PLACEHOLDER, "").length - a.replace(PLACEHOLDER, "").length)
      .map(([key, value]) => {
        const names: string[] = [];
        const source = key.split(PLACEHOLDER).map((part, i) => {
          if (i % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          names.push(part);
          return "([\\s\\S]*?)";
        }).join("");
        return [new RegExp(`^${source}$`), names, value];
      });
    patterns.set(locale, found);
  }
  return found;
}

export function translate(locale: Locale, text: string, vars?: Vars): string {
  const dictionary = DICTIONARIES[locale];
  if (Object.hasOwn(dictionary, text)) return fill(dictionary[text], vars);
  if (!vars && locale !== "en") {
    for (const [pattern, names, value] of patternsOf(locale)) {
      const match = pattern.exec(text);
      if (match) return fill(value, Object.fromEntries(names.map((name, i) => [name, match[i + 1]])));
    }
  }
  return fill(text, vars);
}

/** The language a browser asks for, for people who have not chosen one. */
export function preferredLocale(accept: string | null): Locale {
  for (const part of (accept ?? "").split(",")) {
    const language = part.split(";")[0].trim().toLowerCase().split("-")[0];
    if (language === "nb" || language === "no" || language === "nn") return "nb";
    if (language === "en") return "en";
  }
  return "en";
}

/** For code in the browser that is not a component. The page's `lang` is the chosen language. */
export const browserT: Translate = (text, vars) => {
  const locale = typeof document === "undefined" ? undefined : document.documentElement.lang;
  return translate(isLocale(locale) ? locale : "en", text, vars);
};
