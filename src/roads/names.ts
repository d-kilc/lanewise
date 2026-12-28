/**
 * Road names arrive in several shapes: "Wells Road, A 367" from the routing engine, "A367" as typed,
 * "B 294;B 3" in OpenStreetMap, "the Wells road" from a visitor.
 */
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/^\s*the\s+/, '')
    .replace(/[’']/g, '')
    // "A 367" and "A367" are the same road.
    .replace(/\b(\p{L}{1,3})[\s-]*(\d+)/gu, '$1$2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Each name and number in a label, on its own. */
const parts = (label: string): string[] => label.split(/[,;/]/).map(plain).filter(Boolean);

/** Whether two labels share a name or a number. */
export function sameRoad(a: string, b: string): boolean {
  const others = parts(b);
  return parts(a).some((part) => others.includes(part));
}

/** The shortest name that still says which road it is, such as "A366" for "Church Street, A366". */
export function shortRoad(label: string): string {
  const all = label.split(/[,;]/).map((part) => part.trim());
  return all.find((part) => /^\p{Lu}{1,3}[\s-]?\d+[a-z]?$/iu.test(part)) ?? all[0]!;
}
