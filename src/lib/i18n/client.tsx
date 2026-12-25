"use client";

import { cloneElement, createContext, Fragment, useCallback, useContext, type ReactElement, type ReactNode } from "react";

import { translate, type Locale, type Translate } from "./index";

const LocaleContext = createContext<Locale>("en");

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export const useLocale = () => useContext(LocaleContext);

export function useT(): Translate {
  const locale = useLocale();
  return useCallback((text, vars) => translate(locale, text, vars), [locale]);
}

const PARTS = /<(\d+)>([\s\S]*?)<\/\1>|<(\d+)\/>|\{(\w+)\}/g;

/**
 * A sentence with values and elements in it, so a translation can move them:
 * `{name}` is taken from `v`, and `<0>words</0>` wraps words in `c[0]`.
 */
export function T({ k, v, c }: { k: string; v?: Record<string, ReactNode>; c?: ReactElement[] }) {
  const locale = useLocale();
  const text = translate(locale, k);
  const render = (part: string): ReactNode[] => {
    const nodes: ReactNode[] = [];
    let last = 0;
    for (const match of part.matchAll(PARTS)) {
      const [all, wrapped, inner, alone, name] = match;
      nodes.push(part.slice(last, match.index));
      if (wrapped !== undefined) nodes.push(cloneElement(c![Number(wrapped)], {}, ...render(inner)));
      else if (alone !== undefined) nodes.push(c![Number(alone)]);
      else nodes.push(v && name in v ? v[name] : all);
      last = match.index + all.length;
    }
    nodes.push(part.slice(last));
    return nodes.map((node, i) => <Fragment key={i}>{node}</Fragment>);
  };
  return v || c ? <>{render(text)}</> : text;
}
