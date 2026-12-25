import type { Amounts, Service } from '../../shared/spend/prices';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import type { Held, Order, Ticket } from '../spend';
import { reportFailedCall } from './report';

/**
 * One request to a provider. It says what was used through `spent`, as soon as it knows and before
 * it throws. If it never says so, the call counts at its worst case.
 */
export type Call<T> = (spent: (used: Amounts) => void) => Promise<T>;

/**
 * Makes one paid call: holds its worst case, calls, and settles at what it cost.
 *
 * This and `heldCall` are the only ways to reach a provider. Right before the request each has the
 * backend look at the cap, at the total of today with this call in it, and at the session.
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
  const ticket = await ctx.runMutation(internal.spend.startCall, order);
  return await reported(order.service, make(ctx, ticket, call));
}

/**
 * Makes one of the calls that `internal.spend.reserve` has made room for. The hold does not stand in
 * for the looks of `paidCall`: they are taken again for every call.
 *
 * @param ctx - The action that is running.
 * @param held - The answer and the service the hold is for.
 * @param call - The request. It is not made when the call is refused.
 * @returns What the request returned.
 * @throws ConvexError when no call is left, the session is over, or today has no cap or no room, and
 * whatever the request throws.
 */
export async function heldCall<T>(
  ctx: Pick<ActionCtx, 'runMutation'>,
  held: Held,
  call: Call<T>,
): Promise<T> {
  const ticket = await ctx.runMutation(internal.spend.startHeldCall, held);
  return await reported(held.service, make(ctx, ticket, call));
}

/**
 * Reports a call that failed, once it has been settled, and lets it fail as it did.
 *
 * @param service - The service that was called.
 * @param made - The call, from its start to its settlement.
 */
async function reported<T>(service: Service, made: Promise<T>): Promise<T> {
  try {
    return await made;
  } catch (error) {
    await reportFailedCall(service, error);
    throw error;
  }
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
