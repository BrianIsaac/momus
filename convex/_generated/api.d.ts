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
import type * as crons from "../crons.js";
import type * as errorCheck from "../errorCheck.js";
import type * as feedback from "../feedback.js";
import type * as health from "../health.js";
import type * as lib_firecrawl from "../lib/firecrawl.js";
import type * as lib_hedraSpeech from "../lib/hedraSpeech.js";
import type * as lib_hedraText from "../lib/hedraText.js";
import type * as lib_owner from "../lib/owner.js";
import type * as lib_paidCall from "../lib/paidCall.js";
import type * as lib_redacted from "../lib/redacted.js";
import type * as lib_report from "../lib/report.js";
import type * as nudges from "../nudges.js";
import type * as prepare from "../prepare.js";
import type * as questions from "../questions.js";
import type * as retention from "../retention.js";
import type * as sessions from "../sessions.js";
import type * as spend from "../spend.js";
import type * as transcription from "../transcription.js";
import type * as voice from "../voice.js";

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
  crons: typeof crons;
  errorCheck: typeof errorCheck;
  feedback: typeof feedback;
  health: typeof health;
  "lib/firecrawl": typeof lib_firecrawl;
  "lib/hedraSpeech": typeof lib_hedraSpeech;
  "lib/hedraText": typeof lib_hedraText;
  "lib/owner": typeof lib_owner;
  "lib/paidCall": typeof lib_paidCall;
  "lib/redacted": typeof lib_redacted;
  "lib/report": typeof lib_report;
  nudges: typeof nudges;
  prepare: typeof prepare;
  questions: typeof questions;
  retention: typeof retention;
  sessions: typeof sessions;
  spend: typeof spend;
  transcription: typeof transcription;
  voice: typeof voice;
}>;
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
