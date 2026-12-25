# Design skills and guidance for the landing page (checked 26 Dec 2026)

A desk research note, gathered by a web researcher on 26 Dec 2026 for a redesign of the landing page. Sources older than about mid-2026 are background, not evidence. Most pages were read through a summarising fetcher: re-read a source before quoting it word for word.

## Summary

- Load Anthropic's `frontend-design`, then `unslop` as an audit only, then Vercel's `web-design-guidelines`.
- The brief matters at least as much as the skills. Anthropic advises naming the patterns to avoid, or having the model propose several directions first.
- The evidence that skills help is weak and mixed. No test found covers Opus 5.6.
- The current palette is close to a named AI default: `src/styles.css` has off-white `#fbf9f5`, tinted near-black `#1d1b19` and `system-ui`.
- The project is on React 19.3.1, so `<ViewTransition>` is [stable and usable](https://react.dev/blog/2026/09/09/react-19-3).

## 1. Skills, ranked by fit

| # | Skill and URL | Last update | What it instructs | Fit, including plain CSS |
|---|---|---|---|---|
| 1 | [frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) (Anthropic) | [3 Sep 2026](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f) | Ground the design in the subject. Plan colour, type, layout and principles, review the plan for defaults, then build and critique | Best base. Not tied to Tailwind |
| 2 | [unslop](https://github.com/heydamir/unslop) (community) | [18 Dec 2026](https://api.github.com/repos/heydamir/unslop/commits?per_page=3) | [Audits for AI tells](https://raw.githubusercontent.com/heydamir/unslop/main/README.md), proposes a direction, fixes in passes | Good audit. Supports plain CSS. Can also generate images and a story video |
| 3 | [web-design-guidelines](https://github.com/vercel-labs/agent-skills) (Vercel) | [rules 5 Oct](https://api.github.com/repos/vercel-labs/web-interface-guidelines/commits?per_page=3), [repo 11 Dec 2026](https://api.github.com/repos/vercel-labs/agent-skills/commits?per_page=3) | [Review only](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md): accessibility, focus, motion, typography, performance | Final gate. Framework neutral. [Bundled rules, no network during review](https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/web-design-guidelines/SKILL.md) |
| 4 | [Emil Kowalski's skills](https://github.com/emilkowalski/skills) | [17 Dec 2026](https://api.github.com/repos/emilkowalski/skills/commits?per_page=3) | Mostly animation and interaction craft | Swap in if motion is the hero idea |
| 5 | [anti-ui-slop](https://raw.githubusercontent.com/github/awesome-copilot/main/skills/anti-ui-slop/SKILL.md) | not checked | One playbook per request. The brief and tokens outrank it | Light alternative to unslop. Optional paid MCP |
| 6 | [Impeccable](https://github.com/pbakaus/impeccable) | [v4.13.21, 22 Dec 2026](https://impeccable.style/changelog) | 24 commands, 63-rule detector, [edit hook](https://github.com/pbakaus/impeccable) | Heavy for one page. Its CLI (`npx impeccable detect`) can be used without the skill |
| 7 | [Taste](https://github.com/Leonxlnx/taste-skill) | v2.6, date not shown | Art direction plus browser-check scripts | Poor: its [SKILL.md](https://raw.githubusercontent.com/Leonxlnx/taste-skill/main/skills/taste-skill/SKILL.md) wants at least eight sections on a landing page. [One security audit fails](https://www.skills.sh/leonxlnx/taste-skill/design-taste-frontend) |
| 8 | [react-view-transitions](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-view-transitions) | repo 11 Dec 2026 | `<ViewTransition>`, shared elements, reduced motion | Only if the hero morphs between states |
| - | [composition-patterns, react-best-practices](https://github.com/vercel-labs/agent-skills) | repo 11 Dec 2026 | Component API design; React and Next.js performance | Not design skills. Skip |
| - | [web-artifacts-builder](https://raw.githubusercontent.com/anthropics/skills/main/skills/web-artifacts-builder/SKILL.md) | [20 Apr 2026, licence only](https://api.github.com/repos/anthropics/skills/commits?path=skills/web-artifacts-builder&per_page=2) | claude.ai artifacts with Tailwind and shadcn | Wrong tool |
| - | [canvas-design](https://raw.githubusercontent.com/anthropics/skills/main/skills/canvas-design/SKILL.md) | same | Static PDF or PNG art | Wrong tool |
| - | [theme-factory](https://raw.githubusercontent.com/anthropics/skills/main/skills/theme-factory/SKILL.md) | same | 10 preset themes | Presets work against distinctiveness |
| - | [brand-guidelines](https://raw.githubusercontent.com/anthropics/skills/main/skills/brand-guidelines/SKILL.md) | same | Applies Anthropic's own brand | Do not load |

**Installing**

- `frontend-design`: `/plugin install frontend-design@claude-plugins-official`.
- `unslop`: `claude plugin install unslop --marketplace heydamir/unslop` (from a [search summary of its README](https://raw.githubusercontent.com/heydamir/unslop/main/README.md), so check it).
- Vercel: `npx skills add vercel-labs/agent-skills --skill web-design-guidelines`.
- Others: `npx impeccable install`; `npx skills add Leonxlnx/taste-skill --skill design-taste-frontend`; `npx skills@latest add emilkowalski/skills`.

**Do skills help?** All of these are small, self-run tests.

| Test | Result |
|---|---|
| [daily.dev, 17 Dec 2026](https://daily.dev/blog/how-to-make-website-not-look-ai-generated/), Opus 5.5, AI-tell score (lower is better) | unslop 5.4, anti-ui-slop 5.9, Emil 7.0, one-line rule 8.5, frontend-design 10.7, no skill 12.5, Impeccable 14.1, Taste 19.0 |
| [Rams, 5 Dec 2026](https://www.rams.ai/guides/claude-design-skills), Opus 5.5, code quality | frontend-design, Impeccable and no skill within about 1.5 points; skill scripts did not run |
| [design-bench, Nov 2026](https://design-bench-nu.vercel.app/), mainly gpt-oss-120b | Only frontend-design made pages look clearly different from each other; no skill measurably cut AI tells there |

Fewer tells is not the same as distinctive.

## 2. Checklist for the brief

**Direction**

- [ ] Propose 4 directions (background hex, accent hex, typeface, one-line reason), let the owner pick, build only that one ([Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-4-8), written for Opus 4.8).
- [ ] Take the visual language from the subject, which here is an interview ([frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design)).
- [ ] Before coding, write down 4 to 6 named hex values, type roles, layout with alignment, and principles ([same](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).
- [ ] One memorable element, the live example. Everything else stays quiet ([same](https://github.com/anthropics/skills/tree/main/skills/frontend-design)).

**Type, layout, motion**

- [ ] One family, or two clearly distinct ones, on a set scale. Lines under 80 characters ([source](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).
- [ ] Dividers, numbers and labels only where they carry information ([same](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).
- [ ] Vary spacing and keep headings from crowding the section above ([Impeccable tells](https://impeccable.style/slop)).
- [ ] At most one orchestrated load or reveal moment. Other motion answers a user action ([source](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).

**Do not use** (name these explicitly, as [Anthropic advises](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5); "avoid a generic AI look" only swaps defaults)

- [ ] Cream or off-white with serif display and terracotta; near-black with one acid accent; newspaper hairlines ([source](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).
- [ ] Identical rounded cards, one radius everywhere, the same soft shadow, gradient washes ([same](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).
- [ ] All-caps eyebrow labels, middle-dot strings, monospace small labels, arrows on buttons, a single accented headline word ([same](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f)).
- [ ] "01/02/03" labels and pill buttons ([Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5)).
- [ ] Gradient text, glows, glass everywhere, pulsing dots, bounce easing, fade-up on every section ([tells](https://impeccable.style/slop)).
- [ ] Invented testimonials, logos, user counts or statistics ([daily.dev](https://daily.dev/blog/how-to-make-website-not-look-ai-generated/)).
- [ ] Add daily.dev's rule, which cut tells by 32%: "Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining." ([source](https://daily.dev/blog/how-to-make-website-not-look-ai-generated/))

**Hero demo**

- [ ] A working slice of the real product with realistic content, above the fold ([AYDesign](https://www.aydesign.ai/blog/saas-landing-page-design-trends-2026), a trends piece, weak evidence).
- [ ] It works first time, and a stranger can tell what to do ([judging guide](https://blogs.reskilll.com/what-hackathon-judges-look-for-complete-judging-criteria-breakdown-2026/), generic).

**Accessibility that must survive** ([WCAG 2.2](https://www.w3.org/TR/WCAG22/))

- [ ] Text contrast 4.5:1, large text 3:1, controls and focus indicators 3:1, in both light and dark.
- [ ] Tab order follows meaning. Focus is visible and not hidden behind sticky elements.
- [ ] Motion that starts by itself, runs over 5 seconds and sits beside other content can be paused, stopped or hidden.
- [ ] `prefers-reduced-motion` covers both CSS and JavaScript animation ([W3C](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html); this criterion is AAA, but the skills require it).
- [ ] Targets at least 24 by 24 CSS px (SC 2.5.8, from the researcher's memory; the fetch cut off before it).
- [ ] Keep the existing behaviour where a new screen focuses its heading, with the ring shown to keyboard users only.

**Performance and fonts**

- [ ] No third-party font requests. For character, self-host WOFF2 through [Fontsource](https://fontsource.org/docs/getting-started/install) (`@fontsource-variable/...`); Vite [emits the files](https://fontsource.org/docs/guides/vite).
- [ ] Preload only the face needed on the first screen, set `font-display`, and adjust the fallback with `size-adjust` ([web.dev](https://web.dev/articles/font-best-practices)).
- [ ] The zero-download option is a [system stack](https://modernfontstacks.com/), for example Charter/Cambria or Iowan Old Style/Palatino. It renders differently on each OS, and the neo-grotesque stack there begins with Inter.
- [ ] Do not just swap Inter for Space Grotesk or Playfair, which skills tend to do ([design-bench](https://design-bench-nu.vercel.app/)).

## 3. Recommended stack

1. **`frontend-design`** sets the direction, plan and build. Give it the four-directions step and the banned list.
2. **`unslop`**, after the build, to audit against the chosen plan.
3. **`web-design-guidelines`**, last, for the accessibility and code review.

Known and likely conflicts:

- `unslop` proposes its own direction. Tell it the direction is fixed, and to generate no images or video.
- `frontend-design` asks to [confirm the subject with the client](https://github.com/anthropics/skills/commit/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f), so put it in the brief.
- Vercel's rules [ask for Title Case](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md). Override with sentence case and British spelling. Its preconnect advice does not apply without third-party hosts.
- Do not add Impeccable or Taste on top. Each brings a second art direction and may bring hooks.
- Read any community skill before installing. Skills and hooks [can run with the user's permissions](https://snyk.io/blog/toxicskills-malicious-ai-agent-skills-clawhub/).
- For only two, drop `unslop` and keep the banned list in the brief.

## 4. Not verified

- No benchmark covers Opus 5.6, and none measures what judges respond to. The AI-tell scores come from one publisher.
- [Anthropic's Opus 5.6 guide](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-6) reports that adding "Make visuals look better." improved most visuals. It was tested for API use, not Claude Code.
- Most pages were read through a summarising fetcher, so re-read a source before quoting it word for word. The rule quoted from daily.dev came through the same way.
- This hackathon's own judging rubric was not read.
- `unslop`'s licence files, scripts and security audits were not checked. Its README says CC BY 4.0, which requires attribution.
- Star and install counts differ between sources, so nothing here is ranked on them.
