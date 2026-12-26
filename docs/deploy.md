# Deploying momus

The backend runs on Convex and the page on Vercel. One command publishes both: Vercel runs it for
every change to the production branch. This page says how to set that up, where each key goes and how
to check the result.

**It starts from nothing.** The repository is on no git host, and momus has no hosting account. The
account on a git host, the repository and the Vercel account are made in part 1, and the Convex account in
part 3.

**Until the redaction work has been read and is on the production branch, give the page's address to
nobody and leave `DAILY_SPEND_CAP_CENTS` unset.** That work takes the names and contact details that momus finds
out of a text before a text model gets it. It is on `main` now, so the first push of part 1 carries it, and it is
live once the first deployment of part 4 has succeeded. Part 6 says what you see until then, and the order after
it: the deployment, the check, the limit, and the address last.

Each step is marked. **Run** means it was run on a copy of this repository with no key set. **Not run**
means it needs an account or reaches a deployment: what you should see is then taken from the
command's own source or from the documentation named beside it. The commands are for bash or zsh, one a
line. Words in capitals, such as YOUR-PAGE, are yours to replace before you press Enter. A line with one left
in does not do its work, and the step says how you can tell.

## Which folder

| Part | Where its commands are run |
|---|---|
| 1 | The folder that holds `main` |
| 2 | It starts in the folder that holds `main`, and makes a copy beside it, `momus-build` |
| 3 and 5 | `momus-build` |
| 4 | Nowhere: it has no commands |
| 6 and 7, and part 5 when they send you back to it | The folder that holds `main`, but for one line that says so |

The copy is there to try the build. Nothing is pushed from it. A new terminal opens in neither folder, so go
to the right one first.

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
| `VITE_VERCEL_GIT_COMMIT_SHA` | Nowhere: Vercel gives it to the build, once system variables are allowed (part 4) | The page's build, to name the release in a report. Public |
| `CONVEX_DEPLOYMENT` | Only in `.env.local` on a developer's machine, by the Convex command line | The Convex command line |

The page's build reads the three names that start with `VITE_` and no other.

Where the values come from. The page can be deployed and checked with none of the provider settings:
what needs a missing one then does not work.

- **`HEDRA_API_KEY`**: the [developer console](https://www.hedra.com/develop/api-keys) of your Hedra
  account.
- **`HEDRA_TEXT_MODEL`**: the `model` of `HEDRA_TEXT` in `shared/spend/prices.ts`, letter for letter.
  Today that is `glm-5.3-flash`. momus refuses a model that has no price there.
- **`HEDRA_VOICE_ID`**: the id of one voice in the list that Hedra gives for your key. The end of part 3
  has the command. momus has the questions spoken with that voice. Without the setting, the browser reads
  them with a voice of the device, where it has one.
- **`ASSEMBLYAI_API_KEY`** and **`FIRECRAWL_API_KEY`**: the page of API keys in your account with each.
- **`SENTRY_DSN`** and **`VITE_SENTRY_DSN`**: the DSN of a Sentry project for the backend and of one for
  the page. Without them nothing is reported.
- **`DAILY_SPEND_CAP_CENTS`**: your own choice, in part 6 and not before.

## 1. The git host and the hosting account

In the folder that holds `main`. **Not run**, apart from the first two commands and what git answers, which
were run on a stand-in for the git host. These steps are yours, in this order.

1. Look at what is about to be pushed.

   ```sh
   git status --short --branch
   ```

   You should see `## main` and no line below it. After the first push it is `## main...origin/main`.

2. Look for env files in all that `main` has ever held, because a push publishes the past as well.

   ```sh
   git log main --format= --name-only -- '.env*' '*/.env*' | sort -u
   ```

   You should see `.env.example` and nothing else.

3. Make an account on a git host that Vercel can import from ([the list](https://vercel.com/docs/git)), or
   sign in to the one you have. You should see your own page there.

4. In that account, make a **public** repository, without a README, a licence or a `.gitignore`. You should
   see an empty repository, marked public, and its address.

5. Tell git that address. Use one with no password or token in it.

   ```sh
   git remote add origin YOUR-REPOSITORY-ADDRESS
   ```

   You should see nothing, even with the words in capitals still in it. A second run answers
   `error: remote origin already exists.` To put a wrong address right:

   ```sh
   git remote set-url origin YOUR-REPOSITORY-ADDRESS
   ```

   You should see nothing.

   ```sh
   git remote -v
   ```

   You should see the address twice, once for `fetch` and once for `push`.

6. Push `main` for the first time. The host asks who you are:

   - With an address that starts with `https://`, git asks for a `Username` and a `Password`, unless a helper
     on your machine answers for you. GitHub refuses the password of your account there. Paste a
     [personal access token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
     that may write the contents of this repository. Nothing is shown while you paste.
   - With an address that starts with `git@`, it takes an SSH key that
     [your account knows](https://docs.github.com/en/authentication/connecting-to-github-with-ssh), and no
     password of the account.

   ```sh
   git push -u origin main
   ```

   You should see `[new branch]` and `main -> main`. The page of the repository then shows the files. If you
   see `does not appear to be a git repository`, the address is wrong: go back to step 5. On a second run you
   see `Everything up-to-date`.

7. [Sign in to Vercel](https://vercel.com/login) with your account on that git host, or
   [make an account](https://vercel.com/signup) with it. You should see a dashboard with no project for
   momus.

## 2. Try the build on your own machine

In the folder that holds `main`, until the copy is made. **Run**, with the packages taken from a store on the
machine instead of the network. It needs git, pnpm 9.15.0, and Node `^22.22.2 || ^24.15.0 || ^26.0.0`, as
`package.json` says.

```sh
node --version
```

You should see `v22.22.2` or a later 22, `v24.15.0` or a later 24, or any 26.

```sh
git clone . ../momus-build
```

You should see `Cloning into '../momus-build'` and `done.` This copy has no `.env.local`, so nothing below
can read a key of yours. If you see `already exists and is not an empty directory`, an older copy is there:
the end of part 7 removes it.

```sh
cd ../momus-build
```

You should see nothing. Stay in this folder for parts 3 to 5. Its `origin` is the folder it was copied from
and not the git host.

```sh
pnpm --version
```

You should see `9.15.0`. If the command is not found, install it:

```sh
npm install --global pnpm@9.15.0
```

You should see `added 1 package`.

```sh
pnpm install --frozen-lockfile
```

You should see `Done in` and a time as the last line. This fetches the packages, so it needs the network.

```sh
pnpm check
```

You should see `Test Files` and `Tests` near the end, each with a number `passed` and none `failed`.

```sh
pnpm build
```

You should see a list of files under `dist/`, then `built in` and a time. Between them may stand a warning that
some chunks are larger than 500 kB. It stops nothing.

Then look for the name of every secret in what was built. The names come from `.env.example` and from
what the code reads, never from an env file.

```sh
names=$({ grep -oE '^[A-Z][A-Z0-9_]+' .env.example; grep -rhoE "(env\.|readSetting\(.)[A-Z][A-Z0-9]*_[A-Z0-9_]+" convex harness shared src vite.config.ts | grep -oE '[A-Z][A-Z0-9_]+$'; } | grep -v '^VITE_' | sort -u)
```

You should see nothing.

```sh
test -f dist/index.html && { grep -rlwF -e "$names" dist; test $? -eq 1; } && echo 'No secret is named in dist/'
```

You should see `No secret is named in dist/`. If a file is printed instead, it names a secret. If nothing
is printed, nothing has been built.

## 3. The backend, on Convex

**Not run.** The steps are done in the browser. In `momus-build`, only the commands below them.

1. Sign in to the [Convex dashboard](https://dashboard.convex.dev), or make an account there, and make a
   project. You should see the project and its deployments.
2. Open its production deployment, and make one if there is none. You should see `Production` beside its
   name. Its address ends in `.convex.cloud`: without its `https://`, that is YOUR-BACKEND in part 5. The first
   part of it, up to the first dot, is YOUR-DEPLOYMENT below.
3. In the settings of that deployment, under Environment Variables, add the settings that the table gives
   to Convex and that you have. Leave `DAILY_SPEND_CAP_CENTS` out. You should see each name in the list.
4. In the same settings, under General, make a **production deploy key** that may deploy
   (`deployment:deploy`)
   ([documentation](https://docs.convex.dev/production/hosting/vercel#connecting-your-convex-project-to-vercel)).
   You should see the key. It goes to Vercel in part 4 and nowhere else.

**From a terminal instead of step 3.** It needs the folder of part 2, with its packages installed, and
that you are signed in:

```sh
pnpm exec convex login
```

You should see it ask for a device name and whether to open the browser: press Enter for each. Then your browser
opens, and after you agree you see `Saved credentials to` and the path of a file in your home folder.

Then, for each setting, do the next three lines. First take its value without showing it. Paste it and press
Enter:

```sh
read -rs VALUE
```

You should see nothing, not even what you paste. Now put the name of the setting in place of `HEDRA_API_KEY`:
as it stands, the line writes what you pasted over the key of Hedra.

```sh
printf '%s' "$VALUE" | pnpm exec convex env set HEDRA_API_KEY --deployment YOUR-DEPLOYMENT
```

You should see `Successfully set`, the name of the setting and the name of the production deployment. With
YOUR-DEPLOYMENT still in it you do not see that, and nothing is set on that deployment. Without the part
before the bar, `convex env set` asks for the value and shows it while you type.

```sh
unset VALUE
```

You should see nothing. When all are set, look at the names:

```sh
pnpm exec convex env list --names-only --deployment YOUR-DEPLOYMENT
```

You should see the name of each setting and no value, but not with YOUR-DEPLOYMENT still in the line. Without
`--names-only` it prints the values too.

**The voices of your Hedra key**, for `HEDRA_VOICE_ID`
([documentation](https://www.hedra.com/docs/pages/developer/v3/generate-audio.md)). This needs a Hedra
account and its key. Paste the key and press Enter:

```sh
read -rs VALUE
```

You should see nothing.

```sh
printf 'header = "Authorization: Key %s"\n' "$VALUE" | curl -sS -K - https://api.hedra.com/v3/models/elevenlabs-v3/voices
```

You should see the voices of your account, each with an id. The key is on no command line.

```sh
unset VALUE
```

You should see nothing.

## 4. The page, on Vercel

**Not run.** No folder is needed: all of it is done in the browser. It needs the repository of part 1 and the
deploy key of part 3.

1. [Import the repository](https://vercel.com/new) of part 1 as a new project. If it is not in the list,
   let Vercel see it on the git host. You should see a form for the new project, with Vite as its
   framework. `vercel.json` gives the build command, the output folder, the fallback and the headers, so
   change none of them in the dashboard.
2. Under Environment Variables, add `CONVEX_DEPLOY_KEY` for **Production only** and as a Secret, and
   `VITE_SENTRY_DSN`, if you have one, for Production. You should see those names and no other.
3. Deploy. You should see the log of the build, with the build command in it, and at its end that the
   deployment is ready.
4. In the project's settings, open Domains. You should see one address for production: without an
   `https://`, that is YOUR-PAGE in part 5. The other addresses, one for each deployment, ask for a Vercel
   sign-in unless you change that ([documentation](https://vercel.com/docs/deployment-protection)).
5. Under the project's Environment Variables, allow access to the system environment variables, so that a
   report names its release
   ([documentation](https://vercel.com/docs/environment-variables/system-environment-variables)). You
   should see the box ticked. It counts from the next deployment.

The build command of `vercel.json` is
`pnpm exec convex deploy --cmd 'pnpm build' --cmd-url-env-var-name VITE_CONVEX_URL`. You do not type it. It
builds the page with the address of the backend, then publishes the backend. If either fails, the build
fails and Vercel keeps the page it had.

**A build of any other branch fails, on purpose.** It has no `CONVEX_DEPLOY_KEY`, and the command stops
before it builds anything. **Run**, with no key and no network. To try branches out, give Vercel a
Convex *preview* deploy key for its Preview environment
([documentation](https://docs.convex.dev/production/hosting/vercel#preview-deployments)). Never give
Preview the production key.

## 5. Check it

In `momus-build` the first time. When part 6 or 7 sends you back here, stay in the folder that holds `main`,
because the check compares the page with the files beside it. **Not run** on live addresses, **run** against
stand-ins on one machine. It needs the deployments of parts 3 and 4 and the Node of part 2. It needs no
packages, no account and no key:

```sh
node harness/deployCheck.ts https://YOUR-PAGE https://YOUR-BACKEND
```

You should see four lines that start with `ok`, then `PASSED`. A line that starts with `WRONG` says what is
wrong, and the last line is then `FAILED`. With YOUR-PAGE or YOUR-BACKEND still in the line, it says
`cannot be reached (ENOTFOUND)`.

- **What it tells**: whether the page loads, and the code and styles that its first file names, each read
  to its end; whether the backend is ready; whether the page was built for that backend and carries the
  policy of `shared/policy/`; and whether the host sends the headers of `vercel.json`.
- **What it asks for**: the files that the page's first file names as code or styles, and no others. The
  pictures, the font, the face engine, its model and any code that is loaded later are not asked for. It
  reads the code and does not run it: code that the host itself cut short, and sends uncompressed as if it
  were all, can pass.
- **What to compare yourself**: it prints the host that the page reports its failures to. Any address under
  `sentry.io` passes, another project's too, so compare that host with the one in your `VITE_SENTRY_DSN`.
- It gives up after 20 seconds in all, reads no key and sends none. After a failure the shell may add
  "Killed": that is how the command ends when a host name is still being looked up.

Three things it does not look at. **Not run.** With YOUR-PAGE still in it, each of these lines prints
nothing at all. The large files of the face engine come compressed:

```sh
curl -s -o /dev/null -D - -H 'Accept-Encoding: br, gzip' https://YOUR-PAGE/mediapipe/vision_wasm_internal.wasm
```

You should see `200` in the first line, and a line for `content-encoding` and one for `etag`.

A browser can keep them. Send back that etag, with its quotation marks:

```sh
curl -s -o /dev/null -D - -H 'If-None-Match: THE-ETAG' https://YOUR-PAGE/mediapipe/vision_wasm_internal.wasm
```

You should see `304` in the first line. With THE-ETAG still in it you should see `200`.

An address that is no file gives the page:

```sh
curl -s -o /dev/null -D - https://YOUR-PAGE/interview
```

You should see `200` in the first line, and `text/html` for `content-type`.

## 6. The spending limit, and who may have the address

In the folder that holds `main`. **Not run**, apart from the two commands. If you are still in `momus-build`,
this takes you back to the folder it was copied from:

```sh
cd "$(git remote get-url origin)"
```

You should see nothing. If it says that there is no such file or directory, you were not in `momus-build`. If it
says `not a git repository`, you are in neither folder: go to the folder you pushed from in part 1. Then ask
where you are:

```sh
git remote -v
```

You should see the address of the repository on the git host. If it is a folder of your own machine, you are
still in `momus-build`.

**Give the page's address to nobody, and leave `DAILY_SPEND_CAP_CENTS` unset, until the redaction work has
been read and is on the production branch.** That work is on `main` now. If you pushed `main` with it in part 1,
there is nothing more to push, and step 1 begins with the wait. Then, in this order:

1. Push it as part 7 says. Wait for its deployment to succeed. On the branch is not yet live: after a failed
   build the old code still answers, and the limit would open paid calls to it. On Vercel, under Deployments,
   you should see the deployment of the newest commit of `main`, ready and marked as current.
2. Run the check of part 5, in this folder. You should see `PASSED`.
3. Set `DAILY_SPEND_CAP_CENTS` on the production deployment in the Convex dashboard, where the other settings
   are: an amount in US cents for one day in UTC, such as `12.5`, without a sign. You should see its name in
   the list. It counts from the next call, with no new deployment.
4. Only then give the address to anybody.

Until then:

- **While it is unset, every paid call is refused.** The page opens, and consent can be given. On the
  set-up screen, "Write my questions" then answers
  `momus cannot use its paid services, because the most it may spend in a day has not been set.` It does so
  for a link to a job post and for a pasted one. The log of the production deployment, in the Convex dashboard,
  names the setting. That is the limit at work and not a fault. If a provider's setting is missing too, or the text
  model has no price, you may be told of that first.
- **The address can be found without you.** GitHub, for one, shows the deployments of a public repository
  to everybody who can read it
  ([documentation](https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/viewing-deployment-activity-for-your-repository)).
  Until you set the limit, that refusal is what keeps a visitor's words from the paid services.

## 7. Do it again, or undo it

In the folder that holds `main`, the one you pushed from in part 1. Not in `momus-build`: what you push there
goes to the folder it was copied from and never to the git host. git refuses it, or answers
`Everything up-to-date`, which there does not mean that the git host has your change.
From `momus-build`, the first command of part 6 takes you there.
From anywhere else, such as a new terminal, `cd` to the folder you pushed from in part 1. `git remote -v` then
shows the address on the git host. **Not run** on a git host or on Vercel. The git commands were **run** on a
stand-in for the git host.

### Publish a change

Once the change is on `main`:

```sh
git push
```

You should see two short names with `..` between them, and `main -> main`. `Everything up-to-date` means that
there was nothing new to push.

Vercel then runs the build command, which publishes the backend and the page. On Vercel, under Deployments,
you should see a new deployment, and at the end that it is ready. Then run the check of part 5, in this
folder. You should see `PASSED`.

A changed setting on Convex counts from the next call. A changed setting on Vercel needs a new deployment.

### Undo a change

1. Find the change.

   ```sh
   git log --first-parent --oneline -10
   ```

   You should see the last ten changes of `main`, the newest first. The short name in front of each is COMMIT
   in the next line.

2. Undo it on `main`. `-m 1` is there for a change that came as a merge, and does nothing to any other.

   ```sh
   git revert --no-edit -m 1 COMMIT
   ```

   You should see `[main`, a new short name, and `Revert` with the title of the change. With the word in
   capitals still in it you see `fatal: bad revision 'COMMIT'`. If you see `CONFLICT`, a later change stands in
   the way, and this puts everything back:

   ```sh
   git revert --abort
   ```

   You should see nothing. Undo the later change first, and then this one.

3. Publish it.

   ```sh
   git push
   ```

   You should see `main -> main`.

4. On Vercel, under Deployments, look for the new deployment. You should see the build command in its log, and
   at the end that it is ready. Then go on with step 5.

   If there is no new deployment, the backend has not been put back. Look at the deployment that is marked as
   current, and first at its commit. The list of step 1 shows whether that commit is older than the change.

   - **It is older than the change you undid.** Redeploy that deployment
     ([documentation](https://vercel.com/docs/deployments/managing-deployments#redeploy-a-project)). You should
     see the build command in the log of the new one.
   - **It is the change you undid, or a later one.** Then do not redeploy it: that publishes the change again.
     Your push has started no build. In the project's settings, under Git, look whether the repository of part 1
     is still connected
     ([documentation](https://vercel.com/docs/project-configuration/git-settings)), and connect it if it is not.
     Then make something to push, and do step 3 again:

     ```sh
     git commit --allow-empty -m "chore: build again"
     ```

     You should see `[main`, a new short name and `chore: build again`.

5. Run the check of part 5, in this folder. You should see `PASSED`.

**To bring the change back later**, do step 2 with the short name of the commit that undid it, and then the steps
after it. Merging the same branch again does not bring it back: git counts that branch as merged.

### Vercel's own rollback

It puts back the page alone and not the backend. Until it is undone, a new push does not replace the page that
was put back ([documentation](https://vercel.com/docs/instant-rollback)). But the build command of
`vercel.json` publishes the backend. So a later push that Vercel builds publishes the backend, while the page
stays the old one.

Undo a change by the steps above instead. If you have rolled back already, take those steps, and then undo the
rollback as well: in the project's overview, choose Manage on the production deployment, pick the newest
deployment and confirm. You should see the newest deployment as the one in production.

### Not proven

Neither of these was seen on a live project:

- that Vercel goes on building what is pushed after a rollback;
- that Vercel builds the push that undoes a change. Its documentation says that the deployment before it is
  made available at once
  ([documentation](https://vercel.com/docs/git/vercel-for-github#updating-the-production-domain)), and not
  whether the build command runs.

One command shows each of them, in `momus-build` with its packages installed and `pnpm exec convex login` done. It
needs a change that adds a function to the backend or takes one away. For the first, roll back, push such a change,
run the command, and then undo the rollback as above. For the second, push such a change, push the commit that
undoes it, and run the command:

```sh
pnpm exec convex function-spec --deployment YOUR-DEPLOYMENT
```

You should see the functions of the live backend, but not with YOUR-DEPLOYMENT still in the line. If they are
those of your last push, that push published the backend.

### The copy, once `main` has moved

`momus-build` stays as it was made. It does not follow `main`, so a build in it is a build of the old page, and
the check run from it can say `WRONG` of a good page. From the folder that holds `main`, delete it:

```sh
rm -rf ../momus-build
```

You should see nothing. Nothing is lost: part 2 makes it again when you need it.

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
- **Nothing is said about caching.** By Vercel's documented default a browser asks at each load whether
  a file has changed; that was not seen on a live host. The face engine keeps its file names from one
  version to the next, so a longer rule could pair an old half with a new one.
- **Encryption** is not named either: Vercel sends `Strict-Transport-Security` by itself
  ([documentation](https://vercel.com/docs/cdn-security/encryption)).
