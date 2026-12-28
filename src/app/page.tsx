import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXAMPLES } from '../examples/list';
import type { SavedExample } from '../examples/list';
import { readLimitConfig } from '../limits/config';
import { Planner } from '../ui/planner';

/** Built once. The first example is part of the page, so there is something to look at straight away. */
export default async function Home() {
  const { id } = EXAMPLES[0];
  const file = await readFile(join(process.cwd(), 'public', 'examples', `${id}.json`), 'utf8');
  const { LIMIT_MESSAGE_CHARS } = readLimitConfig(process.env);
  return <Planner first={{ id, saved: JSON.parse(file) as SavedExample }} maxChars={LIMIT_MESSAGE_CHARS} />;
}
