/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import type * as answers from "../answers.js";
import type * as health from "../health.js";
import type * as lib_owner from "../lib/owner.js";
import type * as lib_paidCall from "../lib/paidCall.js";
import type * as questions from "../questions.js";
import type * as sessions from "../sessions.js";
import type * as spend from "../spend.js";

/**
 * A utility for referencing Convex functions in your app's API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
declare const fullApi: ApiFromModules<{
  answers: typeof answers;
  health: typeof health;
  "lib/owner": typeof lib_owner;
  "lib/paidCall": typeof lib_paidCall;
  questions: typeof questions;
  sessions: typeof sessions;
  spend: typeof spend;
}>;
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
