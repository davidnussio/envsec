/**
 * How secret keys become environment variable names.
 *
 * Keys may hold dots, hyphens and a leading digit, none of which a shell
 * accepts in a variable name: `export API-KEY=…` is an error. Every character
 * outside `[A-Z0-9_]` becomes `_`, and a name starting with a digit gets a
 * leading `_`: `api.token` → `API_TOKEN`, `api-key` → `API_KEY`,
 * `1pw.token` → `_1PW_TOKEN`.
 *
 * The mapping is lossy (`api-key`, `api_key` and `api.key` all give
 * `API_KEY`), so callers exporting a whole context check for collisions.
 */

const NOT_ALLOWED = /[^A-Z0-9_]/gu;
const LEADING_DIGIT = /^[0-9]/u;

export const toEnvName = (key: string): string => {
  const name = key.toUpperCase().replaceAll(NOT_ALLOWED, "_");
  return LEADING_DIGIT.test(name) ? `_${name}` : name;
};

export interface EnvNameCollision {
  /** The keys that all map to `name`, in the order given. */
  readonly keys: string[];
  readonly name: string;
}

/** The environment variable names that more than one of `keys` maps to. */
export const findEnvNameCollisions = (
  keys: readonly string[]
): EnvNameCollision[] => {
  const byName = new Map<string, string[]>();
  for (const key of keys) {
    const name = toEnvName(key);
    byName.set(name, [...(byName.get(name) ?? []), key]);
  }
  return [...byName]
    .filter(([, sharing]) => sharing.length > 1)
    .map(([name, sharing]) => ({ keys: sharing, name }));
};
