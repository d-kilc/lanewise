import { handlePlan } from '../../../server/plan-handler';
import { getParts } from '../../../server/parts';

export const dynamic = 'force-dynamic';
/** Seconds. A usual request takes about 10. */
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return handlePlan(request, getParts());
}
