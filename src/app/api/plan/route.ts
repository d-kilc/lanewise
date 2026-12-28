import { handlePlan } from '../../../server/plan-handler';
import { getParts } from '../../../server/parts';

export const dynamic = 'force-dynamic';
/** Seconds. A usual request takes 10 to 20, and one on a day when the map server is slow far longer. */
export const maxDuration = 120;

export function POST(request: Request): Promise<Response> {
  return handlePlan(request, getParts());
}
