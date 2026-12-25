import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import { paidCall } from './lib/paidCall';

/** The settings of the deployment. */
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/**
 * Makes one free call that is bound to fail, to see its report arrive in Sentry. The page cannot
 * reach it. Run it with `pnpm exec convex run errorCheck:run`.
 *
 * It costs nothing, but passes the spending cap like every call, so a cap has to be set.
 *
 * @returns What to look for. That Sentry took the report is seen only there and in the log.
 * @throws Error when no `SENTRY_DSN` is set, and ConvexError when the cap refuses the call.
 */
export const run = internalAction({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    if (!process.env.SENTRY_DSN?.trim()) {
      throw new Error('SENTRY_DSN is not set on this deployment, so no failure is reported.');
    }
    const planned = new Error('This call was meant to fail.');
    try {
      await paidCall(ctx, { service: 'nothing', worst: {} }, async (spent) => {
        spent({});
        throw planned;
      });
    } catch (error) {
      if (error !== planned) {
        throw error;
      }
    }
    return 'A call failed as planned. Look in Sentry for "A call to a provider failed." in "nothing".';
  },
});
