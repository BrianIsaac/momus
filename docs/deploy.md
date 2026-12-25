# Deploying momus

The backend runs on Convex and the page on Vercel. One command publishes both: Vercel runs it for
every change to the production branch. This page says how to set that up, where each key goes and how
to check the result.

Every command below is marked. **Run** means it was run on a copy of this repository with no key set.
**Not run** means it needs an account or reaches a deployment. Its options were checked against the
command's own help, or against the documentation named beside it.

## Where each setting goes

The provider keys and the spending limit belong to the Convex deployment and to nothing else. Never
give one to Vercel, and never put one behind a name that starts with `VITE_`: the build writes those
into files that anybody can read.

| Setting | Where it is set | Read by |
|---|---|---|
| `HEDRA_API_KEY` | Convex, production deployment | The backend |
| `HEDRA_TEXT_MODEL` | Convex, production deployment | The backend |
| `HEDRA_VOICE_ID` | Convex, production deployment | The backend |
| `ASSEMBLYAI_API_KEY` | Convex, production deployment | The backend |
| `FIRECRAWL_API_KEY` | Convex, production deployment | The backend |
| `SENTRY_DSN` | Convex, production deployment | The backend |
| `DAILY_SPEND_CAP_CENTS` | Convex, production deployment | The backend. While it is empty, every paid call is refused |
| `CONVEX_DEPLOY_KEY` | Vercel, for Production only | The Convex command that publishes the backend. The page never reads it |
| `VITE_SENTRY_DSN` | Vercel, for Production | The page's build. Public |
| `VITE_CONVEX_URL` | Nowhere: the Convex command gives it to the page's build | The page's build. Public |
| `VITE_VERCEL_GIT_COMMIT_SHA` | Nowhere: Vercel gives it to the build, once system variables are allowed (step 3) | The page's build, to name the release in a report. Public |
| `CONVEX_DEPLOYMENT` | Only in `.env.local` on a developer's machine, by the Convex command line | The Convex command line |

The page's build reads the three names that start with `VITE_` and no other.

## 1. Try the build on your own machine

**Run.** In a fresh copy with no `.env.local`:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
```

Then look for the name of every secret in what was built. The names come from `.env.example` and from
what the code reads, never from an env file. **Run**, from the root of the repository:

```sh
names=$(
  {
    grep -oE '^[A-Z][A-Z0-9_]+' .env.example
    grep -rhoE "(env\.|readSetting\(.)[A-Z][A-Z0-9]*_[A-Z0-9_]+" convex harness shared src vite.config.ts |
      grep -oE '[A-Z][A-Z0-9_]+$'
  } | grep -v '^VITE_' | sort -u
)
test -f dist/index.html && { grep -rlwF -e "$names" dist; test $? -eq 1; } &&
  echo 'No secret is named in dist/'
```

It prints the sentence and exits 0 when none is there. It prints the file and exits 1 when one is, and
it exits 1 when nothing has been built.

## 2. The backend, on Convex

1. Make a project in the [Convex dashboard](https://dashboard.convex.dev) and open its production
   deployment.
2. Under its deployment settings, add the settings that the table gives to Convex. Leave
   `DAILY_SPEND_CAP_CENTS` out of the first deployment: nothing can then be spent.
3. In the project's settings, make a **production deploy key** that may deploy
   (`deployment:deploy`). It goes to Vercel in step 3 and nowhere else.

A setting can also be added from a terminal in which `CONVEX_DEPLOYMENT` names the project. With no
value on the line the command asks for it, so the value stays out of the shell's history. **Not run**
(`convex env set --help`, `convex env list --help`):

```sh
pnpm exec convex env set HEDRA_API_KEY --prod
pnpm exec convex env list --names-only --prod
```

## 3. The page, on Vercel

1. [Import the repository](https://vercel.com/new) as a new project. `vercel.json` gives the build
   command, the output folder, the fallback and the headers, so change none of them in the
   dashboard.
2. Under Environment Variables, add `CONVEX_DEPLOY_KEY` for **Production only** and as a Secret, and
   `VITE_SENTRY_DSN` for Production.
3. On the same page, allow access to the system environment variables, so that a report names its
   release ([documentation](https://vercel.com/docs/environment-variables/system-environment-variables)).
4. Deploy.

Vercel then runs the build command of `vercel.json`. **Not run** (`convex deploy --help`):

```sh
pnpm exec convex deploy --cmd 'pnpm build' --cmd-url-env-var-name VITE_CONVEX_URL
```

It builds the page with the address of the backend, then publishes the backend. If either fails, the
build fails and Vercel keeps the page it had.

**A build of any other branch fails, on purpose.** It has no `CONVEX_DEPLOY_KEY`, and the command stops
before it builds anything. **Run**, with no key and no network. To try branches out, give Vercel a
Convex *preview* deploy key for its Preview environment
([documentation](https://docs.convex.dev/production/hosting/vercel#preview-deployments)). Never give
Preview the production key.

## 4. Check it

From a machine that is signed in to nothing. **Not run** on live addresses, **run** against stand-ins
on one machine:

```sh
node harness/deployCheck.ts https://YOUR-PAGE https://YOUR-BACKEND
```

The backend's address is the one that ends in `.convex.cloud`. The command says whether the page and
its code load, whether the backend is ready, whether the page was built for that backend and carries
the policy of `shared/policy/`, and whether the host sends the headers of `vercel.json`. It exits 0
only when all of that holds, and gives up after 20 seconds in all. It reads no key and sends none.
After a failure the shell may add "Killed": that is how the command ends when a host name is still being
looked up.

Three things it does not look at. **Not run:**

```sh
# The large files of the face engine come compressed: look for content-encoding.
curl -s -o /dev/null -D - -H 'Accept-Encoding: br, gzip' https://YOUR-PAGE/mediapipe/vision_wasm_internal.wasm
# They are kept by the browser: send back the etag of the first answer, and look for HTTP 304.
curl -s -o /dev/null -D - -H 'If-None-Match: THE-ETAG' https://YOUR-PAGE/mediapipe/vision_wasm_internal.wasm
# An address that is no file gives the page: look for HTTP 200 and text/html.
curl -s -o /dev/null -D - https://YOUR-PAGE/interview
```

## 5. Do it again

Push to the production branch. Vercel runs the same command, and step 4 checks the result. A changed
setting on Convex counts from the next call. A changed setting on Vercel needs a new deployment.

## What `vercel.json` says, and why

- **The policy is sent twice.** The page carries the whole content security policy, written in when it
  is built. The host repeats every part that is the same in every build and adds `frame-ancestors`,
  which a browser ignores inside a page. A browser holds a page to both. The host leaves out
  `connect-src` and `media-src`, because they name the backend, which `vercel.json` cannot know, and
  `default-src`, because a browser would use it in their place and cut the page off from its backend.
  Those three rest on the page alone.
- **Code files carry a policy of their own, which allows nothing.** Code started as a worker follows the
  headers of its file and not the policy of the page, so without this it could send to any host. momus
  starts no worker. If one is ever added, it needs a rule here first.
- **The camera and the microphone** are allowed to momus itself. Recording the screen and asking for
  the place are switched off.
- **An address with no dot in it gives the page.** One with a dot is a file, and a missing file is
  not found rather than answered with the page.
- **Nothing is said about caching.** Vercel's own rule makes a browser ask each time whether a file has
  changed. The face engine keeps its file names from one version to the next, so a longer rule could
  pair an old half with a new one.
- **Encryption** is not named either: Vercel sends `Strict-Transport-Security` by itself
  ([documentation](https://vercel.com/docs/cdn-security/encryption)).
