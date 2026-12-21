const MARK = "[redacted]";

const SECRET_NAME = String.raw`(?:password|passwd|secret|token(?!s)|api[_-]?key|access[_-]?key|private[_-]?key)`;

const RULES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, MARK],
  // Provider token formats.
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{20,}|npm_[A-Za-z0-9]{36})/g, MARK],
  [/\b(?:sk-[\w-]{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[abprs]-[A-Za-z0-9-]{10,})/g, MARK],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, MARK],
  // Password inside a connection string.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]*:)(?![${<[])[^\s/'"]+@/gi, `$1${MARK}@`],
  [/\b(authorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)[\w.~+/=-]{8,}/gi, `$1${MARK}`],
  // Quoted literal assigned to a secret-sounding name.
  [new RegExp(String.raw`(${SECRET_NAME}\w*["']?\s*[:=]\s*)(["'])(?![$<{[])[^"'\n]{4,}\2`, "gi"), `$1$2${MARK}$2`],
  // Unquoted env style: DB_PASSWORD=value. Code such as `const token = read()` is left alone.
  [/\b([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN(?!S)|API_?KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*=)(?![$<["'])[^\s'"();]+(?=\s|$)/g, `$1${MARK}`],
  // Unquoted YAML: `password: hunter22`. A digit is required, so type annotations are left alone.
  [new RegExp(String.raw`^(\s*[\w.-]*${SECRET_NAME}[\w.-]*:[ \t]+)(?=\S*\d)[^\s'"(){}\[\]$<]{6,}[ \t]*$`, "gim"), `$1${MARK}`],
];

/** Removes values that look like tokens, passwords, private keys, and connection strings. */
export function redact(text: string) {
  return RULES.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

const SECRET_KEY = new RegExp(`${SECRET_NAME}$`, "i");

/** `redact` over every string in a JSON-like value. Binary data and URLs pass through. */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redact(value) as T;
  if (Array.isArray(value)) return value.map(redactDeep) as T;
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, typeof v === "string" && SECRET_KEY.test(k) ? MARK : redactDeep(v)]),
  ) as T;
}
