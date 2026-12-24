# Hackathon log

- **Project:** momus
- **Event:** Build Break
- **What it does:** An AI interview coach: a spoken mock interview for a real job post, with coaching while you answer. So far the repository holds the skeleton, the labelled test answers and the build plan, not the interview itself.
- **Live app:** not deployed
- **Repo:** none
- **Frontend:** not deployed
- **Convex deployment:** not deployed
- **Components:** none
- **Partner stack:** convex
- **Convex features:** schema, tables, indexes, queries, realtime queries
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-24T02:12:31+08:00
- **Last updated:** 2026-12-24T02:41:37+08:00

## Partner evidence

- **Convex:** a schema with one indexed table, and a health query the page subscribes to (`convex/schema.ts`, `convex/health.ts`, `src/BackendStatus.tsx`, `src/renderApp.tsx`)

## Log

Dates and times are Singapore time (UTC+8).

### 2026-12-24 - fa94f65
Started momus as a new app. The page says what the product is and whether its
backend can be reached, or which setting is missing (`src/App.tsx`,
`src/renderApp.tsx`). The backend has a sessions table and a health query, both
tested without a deployment (`convex/schema.ts`, `convex/health.ts`). Added ten
interview answers, written by hand with a time for every word, and labelled with
where each part is said and which pauses should earn a nudge, ready to test the
live coaching before it is built
(`tests/fixtures/nudges/`). Convex features: schema, index, query, realtime query.

### 2026-12-24 - b3e01a7
A backend address the page cannot use no longer leaves it blank. The page now says
what is wrong with the address and which setting holds it (`src/config.ts`,
`src/renderApp.tsx`).
