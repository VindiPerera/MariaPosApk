/** One step from the top of the option tree to a variant, e.g. ['Size', 'XL']. */
export type OptionPath = [name: string, value: string][];
/** The desktop's stored format: a value may have its own options below it. */
export interface OptionTree { name: string; values: { value: string; sub?: OptionTree }[] }

export const MAX_VARIANTS = 100;
const MAX_LEVELS = 5;

export const pathLabel = (path: OptionPath) => path.map(([, value]) => value).join(' / ');

/** Every combination, e.g. Size (S, M) and Color (Red) gives S / Red and M / Red. */
export function combinations(options: { name: string; values: string }[]): OptionPath[] {
  const names = options.map((o) => o.name.trim());
  if (!names.length || names.some((n) => !n)) throw new Error('Every option needs a name, such as Size.');
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new Error('Each option name can be used once.');
  if (names.length > MAX_LEVELS) throw new Error(`Use at most ${MAX_LEVELS} options.`);
  let paths: OptionPath[] = [[]];
  options.forEach((option, i) => {
    const seen = new Set<string>();
    const values = option.values.split(',').map((v) => v.trim()).filter((v) => {
      const key = v.toLowerCase();
      return v && !seen.has(key) && seen.add(key);
    });
    if (!values.length) throw new Error(`Enter the values for ${names[i]}, separated by commas.`);
    paths = paths.flatMap((path) => values.map((value): OptionPath => [...path, [names[i], value]]));
    if (paths.length > MAX_VARIANTS) throw new Error(`A product can have at most ${MAX_VARIANTS} variants.`);
  });
  return paths;
}

/** Builds the stored tree from the variants that really exist. */
export function buildTree(paths: OptionPath[]): OptionTree {
  if (!paths.length) throw new Error('Add at least one variant.');
  const name = paths[0][0]?.[0];
  if (!name || paths.some((p) => !p.length || p[0][0] !== name)) throw new Error('The variant options do not match.');
  const groups = new Map<string, OptionPath[]>();
  for (const [[, value], ...rest] of paths) groups.set(value, [...(groups.get(value) ?? []), rest]);
  return {
    name,
    values: [...groups].map(([value, rests]) => {
      if (rests.every((r) => r.length)) return { value, sub: buildTree(rests) };
      if (rests.length > 1) throw new Error(`"${value}" is listed twice.`);
      return { value };
    }),
  };
}

/** Puts saved attributes back in the tree's order. JSON key order cannot be relied on after sync. */
export function pathFromAttributes(tree: OptionTree | null, attributes: Record<string, string>): OptionPath {
  const path: OptionPath = [];
  for (let node = tree ?? undefined; node; ) {
    const name: string = node.name;
    const value = attributes[name];
    const match: OptionTree['values'][number] | undefined = node.values.find((v) => v.value === value);
    if (!match) break;
    path.push([name, value]);
    node = match.sub;
  }
  return path.length === Object.keys(attributes).length ? path : Object.entries(attributes);
}

type FlatOptions = { name: string; values: (string | { value: string })[] }[];

/** Also reads the older flat list, which means every combination. */
export function parseTree(json: string | null): OptionTree | null {
  if (!json) return null;
  try {
    const stored = JSON.parse(json) as OptionTree | FlatOptions;
    if (!Array.isArray(stored)) return stored;
    return stored.reduceRight<OptionTree | undefined>((sub, option) => ({
      name: option.name,
      values: option.values.map((v) => ({ value: typeof v === 'string' ? v : v.value, ...(sub ? { sub } : {}) })),
    }), undefined) ?? null;
  } catch {
    return null;
  }
}
