import { v } from 'convex/values';
import { query } from './_generated/server';

/**
 * Reports that the backend is deployed and answering.
 *
 * @returns The name of the service and a flag that is true whenever it can reply.
 */
export const check = query({
  args: {},
  returns: v.object({ service: v.string(), ready: v.boolean() }),
  handler: async () => ({ service: 'momus', ready: true }),
});
