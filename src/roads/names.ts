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

/** Words found in so many road names that they don't point at any one of them. */
const COMMON = new Set(
  'road street lane hill way avenue drive close main high old new north south east west upper lower the and rue route chemin avenue calle carrer carretera via strasse weg straat laan'.split(' '), // prettier-ignore
);

/** Whether someone's words could mean this road: its whole name, its number, or a word (nearly) from it. */
export function mentions(message: string, label: string): boolean {
  const said = plain(message);
  const words = said.split(' ');
  return parts(label).some((part) => {
    if (part.includes(' ') && ` ${said} `.includes(` ${part} `)) return true;
    return part.split(' ').some((word) => {
      if (COMMON.has(word)) return false;
      if (words.includes(word)) return true;
      // Near enough counts, because people type "landsdown" for Lansdown.
      return !/\d/.test(word) && word.length > 4 && words.some((w) => w.length > 4 && near(w, word));
    });
  });
}

/** The same first letters, and about as long. */
const near = (a: string, b: string): boolean =>
  a.slice(0, 3) === b.slice(0, 3) && Math.abs(a.length - b.length) <= 2;

/** The shortest name that still says which road it is, such as "A366" for "Church Street, A366". */
export function shortRoad(label: string): string {
  const all = label.split(/[,;]/).map((part) => part.trim());
  return all.find((part) => /^\p{Lu}{1,3}[\s-]?\d+[a-z]?$/iu.test(part)) ?? all[0]!;
}
