import 'server-only';
import { z } from 'zod';
import { CLAUDE_MODELS } from '../assistant/pricing';
import { readLimitConfig } from '../limits/config';

const optional = z.string().trim().min(1).optional();

const Env = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ORS_API_KEY: optional,
  ANTHROPIC_API_KEY: optional,
  CLAUDE_MODEL: z.enum(CLAUDE_MODELS).default('claude-haiku-5-5'),
  /** Set to `stand-in` to run without Claude on purpose, such as in browser tests. */
  ASSISTANT: z.enum(['claude', 'stand-in']).default('claude'),
  /** Other addresses for these services: your own servers, or the fakes used in browser tests. */
  ROUTING_URL: z.url().optional(),
  GEOCODING_URL: z.url().optional(),
  ROADS_URL: z.url().optional(),
  WIKIMEDIA_URL: z.url().optional(),
  UPSTASH_REDIS_REST_URL: z.url({ protocol: /^https$/ }).optional(),
  UPSTASH_REDIS_REST_TOKEN: optional,
  VISITOR_HASH_SECRET: z.string().min(32).optional(),
});

/** Settings from the environment, checked once. Error messages name the setting but never its value. */
export function readEnv(source: Record<string, string | undefined> = process.env) {
  const filled = Object.fromEntries(Object.entries(source).filter(([, value]) => value?.trim()));
  const parsed = Env.safeParse(filled);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))].join(', ');
    throw new Error(`These settings are missing or not valid: ${names}`);
  }
  return { ...parsed.data, limits: readLimitConfig(source) };
}
