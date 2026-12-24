import type { Amounts } from '../../shared/spend/prices';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import type { Held, Order, Ticket } from '../spend';

/**
 * One request to a provider. It says what was used through `spent`, as soon as it knows and before
 * it throws. If it never says so, the call counts at its worst case.
 */
export type Call<T> = (spent: (used: Amounts) => void) => Promise<T>;

/**
 * Makes one paid call: holds its worst case, calls, and settles at what it cost.
 *
 * This and `heldCall` are the only ways to reach a provider.
 *
 * @param ctx - The action that is running.
 * @param order - The service, whom the call is for, and the most it can use.
 * @param call - The request. It is not made when the hold is refused.
 * @returns What the request returned.
 * @throws ConvexError when the hold is refused, and whatever the request throws.
 */
export async function paidCall<T>(
  ctx: Pick<ActionCtx, 'runMutation'>,
  order: Order,
  call: Call<T>,
): Promise<T> {
  return await make(ctx, await ctx.runMutation(internal.spend.startCall, order), call);
}

/**
 * Makes one of the calls that `internal.spend.reserve` has made room for. Between the asking and the
 * request it only counts the call, on the hold itself.
 *
 * @param ctx - The action that is running.
 * @param held - The answer and the service the hold is for.
 * @param call - The request. It is not made when the hold has no call left.
 * @returns What the request returned.
 * @throws ConvexError when no call is left, and whatever the request throws.
 */
export async function heldCall<T>(
  ctx: Pick<ActionCtx, 'runMutation'>,
  held: Held,
  call: Call<T>,
): Promise<T> {
  return await make(ctx, await ctx.runMutation(internal.spend.startHeldCall, held), call);
}

/**
 * Makes a call that has been counted, and writes down what it used.
 *
 * @param ctx - The action that is running.
 * @param ticket - Leave to make the call.
 * @param call - The request.
 */
async function make<T>(
  ctx: Pick<ActionCtx, 'runMutation'>,
  ticket: Ticket,
  call: Call<T>,
): Promise<T> {
  let used: Amounts | undefined;
  try {
    return await call((amounts) => {
      used = amounts;
    });
  } finally {
    if (used) {
      // The reply is paid for, so it is not lost for this: a hold left alone counts in full.
      await ctx.runMutation(internal.spend.finishCall, { ...ticket, used }).catch(() => {
        console.error('A paid call was not settled, so it counts in full.');
      });
    }
  }
}
