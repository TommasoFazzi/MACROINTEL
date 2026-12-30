# Web Platform Context

## Purpose
Next.js/React frontend: a landing page and the application (Today, briefings, storylines map, Oracle, public briefings). The tactical map is switched off. Consumes data from the FastAPI backend.

## Architecture Role
Advanced visualization layer consuming data from `src/api/` REST endpoints. Provides interactive exploration of geopolitical entities (map), **narrative storyline network** (graph), and intelligence reports (dashboard). Separate from the Streamlit HITL dashboard.

## Key Files

### App Structure
- `app/layout.tsx` - Root Next.js layout (Google Analytics gated by Consent Mode v2, GSC verification, renders `<CookieConsent />`)
- `app/globals.css` - Global styles with animations
- `app/page.tsx` - **Front page**: today's headline, the map of open storylines, new articles, sentences checked against their source, the scroll scene, long storylines, latest briefings, Oracle, sources, questions. One server call, `loadFrontPage()`; a block whose data is missing is left out, never filled with made-up content. 4 JSON-LD blocks from `lib/landing/schema.ts`.
- `app/about/page.tsx` - **About page (`/about`)**: RSC, full metadata + JSON-LD `AboutPage`, usa `SiteHeader` e `SiteFooter` della landing. Sezioni: `AboutHero`, `MissionVision`, `WhoItsFor` (6 persona dedicate diverse dalla landing), `Coverage` (8 topic 4×2), `AboutCTA`. Reference design: `about.html` alla root del repo.
- `app/map/page.tsx` - **DISABLED (2026-07-17)**: renders a full-page "Work in Progress" banner (MacroIntel tactical style, `robots: noindex`) instead of the map — section is stale and not maintained. `components/IntelligenceMap/` is untouched; to restore, revert this file to the previous Suspense + MapLoader version. Links to `/map` (dashboard, landing footer/CTA, StorylineDossier deep-links) intentionally left in place — they land on the banner.
- `app/dashboard/page.tsx` - **Today**: market strip, sections bar that stays in view (`TodaySections`), day's briefing beside the latest weekly and monthly ones, latest storylines beside the map that marks them, earlier briefings by month
- `app/dashboard/report/[id]/page.tsx` - **One briefing**: header, sticky index that follows the reading, developments with sources and storyline beside them, analysis sections, cited articles, the briefings behind a weekly or a recap, compare on request. `#dN` / `#sN` anchors link to a part
- `app/access/page.tsx` - Legacy route — redirects to `/dashboard` (platform is now fully public).
- `app/insights/page.tsx` - **Public briefings list** (SEO): from `/api/v1/insights`
- `app/insights/[slug]/page.tsx` - **Public briefing**: joins the two halves the API returns and drops the generated cover
- `lib/features.ts` - `ROMANIA_ENABLED` (false since 2026-12-24): hides the Romania links and makes `/romania/*` return 404 via `app/romania/layout.tsx`. Keep in step with `config/verticals.yaml` (tested)
- `app/romania/page.tsx` - **Romania Intelligence vertical** (`/romania`): public page with macro dashboard (5 indicator cards with sparklines) + briefing list (Daily/Weekly tab). Server component layout + client SWR components. No auth.
- `app/romania/[id]/page.tsx` - **Single Romania briefing** (`/romania/{id}`): server-side fetch + full content render as pre-formatted text. Shows macro header summary bar when available. No auth.
- `middleware.ts` - **Sets a per-request nonce CSP** on every non-static route (matcher excludes `_next/static`, `_next/image`, and static asset extensions). No authentication: the platform is fully public and no route is gated. Emits `Content-Security-Policy` + `x-nonce`; `script-src` needs `'unsafe-eval'` for mapbox-gl's WebGL shader compilation. `frame-ancestors` and `form-action` are set explicitly because they do not inherit from `default-src`. **Note:** the nonce makes every matched route dynamic (`cache-control: private, no-cache, no-store`), so the landing page's full route cache is off and its RSC fetches run on every request — the fetch-level `revalidate` is the only cache in play.
- `lib/oracleCitations.ts` - `preprocessCitations(text, offset)` for Oracle answers (pure; no frontend test runner yet — verify with a `node` one-off)
- `lib/communityColors.ts` - **Shared 15-color palette**: used by `TacticalMap` (COLOR: COMM toggle). `buildCommunityColorMap(ids)` gives each theme id `id % 15`, or the next free slot when taken, so persistent theme ids above 15 never share a colour.
- `app/stories/page.tsx` - Storylines map (server metadata + `StorylinesExplorer`). Address: `?theme=ID`, `?storyline=1,2,3` = path followed, in order, `&at=2` = the step being read when it is not the last (`highlight` is the older name and still works)
- `lib/connections.ts` - Neighbours of a storyline by link strength, why two are linked, and the shortest chain between two
- `lib/reports.ts` - Report type names and calendar arithmetic (UTC)
- `lib/fonts.ts`, `lib/landing/fonts.ts`, `lib/editorialFont.ts` - Fonts of the app, of the public pages and of long texts. Files in `fonts/` (`extended.css` holds accented and Cyrillic letters); do not use `next/font/google`, a build must not depend on Google
- `lib/briefing.ts` - Turns a report into `developments`, `tracked` storylines and other `sections` (`readBriefing`), and prepares pipeline markdown for reading (`readableMarkdown`: numbered links for `[Article N]`, dated links for `[Briefing DATE]` / `[Weekly DATE]`)
- `lib/storylines.ts` - Plain-language reading of storyline fields: themes, days, summary points, search
- `lib/oracleQuestions.ts` - What Oracle can answer, for its opening screen and guide
- `app/sitemap.ts` - Sitemap XML server-side: `/` (priority 1.0), `/insights` (0.9), dynamic insight slugs. Protected routes excluded to avoid redirect signals to Google.
- `app/robots.ts` - robots.txt con riferimento a sitemap.xml

### Components

#### Map Components (`components/IntelligenceMap/`)
- `TacticalMap.tsx` - Main Mapbox GL component with clustering and **Tier 3 layer toggles**: HEATMAP (intelligence_score weighted), ARCS (entity co-occurrence LineStrings, lazy-fetched), PULSE (animated ring for recent entities), COLOR:COMM (community-based coloring)
- `FilterPanel.tsx` - **Entity filter panel**: TYPE checkboxes (GPE/ORG/PERSON/LOC), SCORE slider (0–1 min intelligence_score), DAYS lookback, SEARCH text — all applied server-side via query params to `/api/v1/map/entities`
- `MapLoader.tsx` - Client wrapper for dynamic import (ssr: false)
- `MapSkeleton.tsx` - Loading skeleton for map
- `GridOverlay.tsx` - Tactical grid visualization
- `HUDOverlay.tsx` - HUD elements (ZULU clock, coordinates)
- `EntityDossier.tsx` - Entity detail panel with intelligence_score, storyline_count, top_storyline

#### Storylines Components (`components/storylines/`)
- `mapLayout.ts` - Pure, deterministic layout: one disc per theme, storylines inside it, thick lines between related themes
- `mapCanvas.ts` - Framework-free canvas controller: drawing, camera, gestures, names that never overlap. Zooming into a disc enters the theme (1.7x), zooming out leaves it (1.35x). With `lit` it is a still picture (Today) While a path is followed the map unfolds around the current storyline (steps before on the left, connections on the right).
- `StorylineMap.tsx` - React wrapper; keeps the last layout so Today and `/stories` share it
- `StorylinesExplorer.tsx` - `/stories`: map plus panel. State lives in the address; opening a storyline adds it to the path, also across themes. Escape removes the current step
- `StorylinePath.tsx` - The path: numbered steps, what joins each to the next (or the storylines in between), where the current one leads
- `StorylineCard.tsx` - One step: figures, summary, context, latest articles. Several can stay expanded
- `StorylineLink.tsx` - Row that links to a storyline, with a preview on hover or focus

#### Report Components (`components/report/`)
- `ReportSections.tsx` - `DevelopmentArticle`, `TextSection`, `TrackedStorylines`, `CitedArticles`
- `BasedOn.tsx` - The dailies behind a weekly or the weeklies behind a recap, with their cited articles on request
- `MarketStrip.tsx` - Market figures at the time of the briefing, one line under the top bar
- `CompareBriefing.tsx` + `ComparisonDelta.tsx` - What changed since another briefing of the same type. Runs only when one is chosen: it costs an LLM call
- `BriefingNeighbours.tsx` - Links to the briefing before and after, of the same type

#### Dashboard Components (`components/dashboard/`)
- `TodayLead.tsx` - Headline, first sentence and the developments of the day
- `TodaySections.tsx` - Links to the parts of the page, always in view
- `ReportArchive.tsx` - Earlier briefings one month at a time: `BriefingCalendar.tsx`, titles, and `BriefingPreview.tsx` (wide screens) of the one pointed at
- `ErrorState.tsx` - Error states (whole page or one part)

#### Shared UI Components
- `components/HelpModal.tsx` - Generic help modal (reuses OracleGuideModal UI pattern). Props: `open, onClose, title, subtitle, intro?, sections: HelpSection[]`. Used by TacticalMap. No Oracle-specific `onQuerySelect` prop.
- **`components/CookieConsent.tsx`** (`'use client'`, 2026-07-17) — Google Consent Mode v2 banner. On mount: if `localStorage['mi_cookie_consent']` is `granted`/`denied`, silently replays that choice via `gtag('consent','update',...)`; otherwise shows the banner. Accept/Reject buttons call `gtag('consent','update',...)` + persist to `localStorage`. Also listens for a global `open-cookie-preferences` `window` event (dispatched by Footer's "Manage cookies" button) to reopen itself for consent revocation. Rendered once in `app/layout.tsx`, after `{children}`. Inside the application it sits under the top bar (`shell/app.css`): at the bottom it covered Oracle's Send button.

#### Oracle Chat Components (`components/oracle/`)
`app/oracle/page.tsx` wires the state.

- `OracleHeader.tsx` - Filters, guide, sources (small screens), new conversation
- `OracleEmptyState.tsx`, `OracleGuideModal.tsx` - Opening screen and guide, both from `lib/oracleQuestions.ts`
- `OracleMessage.tsx` - Question and answer. `preprocessCitations()` (`lib/oracleCitations.ts`) turns `[1]` into the code span `__CITE__1__`, drawn as a button that points to the source; `readableMarkdown` must leave that marker alone
- `OracleThinkingState.tsx` - Waiting message; the API reports no progress, so it shows none
- `OracleSourcesList.tsx` - Numbered sources, in a side panel or a dialog
- `OracleSettingsPanel.tsx` - Filters: texts, matching, period, countries

#### Insights Components (`components/insights/`)
- `WaitlistInline.tsx` - Email waitlist signup form embedded in insights pages

#### Romania Components (`components/romania/`)
- `MacroMiniDashboard.tsx` (`'use client'`) — SWR-fetches `/api/proxy/romania/macro`, renders 5 `MacroIndicatorCard` in a responsive grid; 3 distinct error states: network error (red) / no indicators (gray+setup hint) / all-null values (amber). Skeleton on loading.
- `MacroIndicatorCard.tsx` (`'use client'`) — single indicator card with formatted value, delta vs previous, SVG sparkline; **staleness-aware**: amber border + `is_stale` prop shows "Xg fa" badge and grayed value when data is old relative to its cadence; frequency label ("mensile", "giornaliero") shown top-right. Props: `expectedFrequency`, `isStale`, `stalenessDays` (fed by `/romania/macro` API extension).
- `BriefingList.tsx` (`'use client'`) — tabs Daily/Weekly, SWR-fetches `/api/v1/romania/briefings?type=...&limit=20`, renders `BriefingCard` list; shows command hint when empty.
- `BriefingCard.tsx` (`'use client'`) — single briefing item with date, type badge (Giornaliero/Settimanale), excerpt (3-line clamp), and link to `/romania/{id}`.

#### Landing Components (`components/landing/`)
Spec and approved prototype: OpenSpec change `landing-front-page`. Styles live in `landing.module.css` and do not use the tokens of `globals.css`; the fonts (IBM Plex, `lib/landing/fonts.ts`) load only on the public pages.

- `SiteHeader.tsx`, `SiteFooter.tsx` - shared by `/` and `/about`. The footer holds "Manage cookies" (`CookieButton.tsx`)
- `FrontPageHero.tsx` - date line, headline (split at the first ";"), one button to the briefing
- `ThemeMap.tsx` (`'use client'`) - opening map: discs are themes, dots are storylines, orange dots were updated in the last run. Hover, tap or focus a theme to see its links
- `MapScene.tsx` (`'use client'`) - scrolling pulls the camera back from one storyline to its theme, then to the whole map, where first the storyline's links and then the links between themes appear. The camera never moves in again; names and lines appear only once it is still, and lines stop at the names (`keepClear`). It reads the size of the opening map so that both end on the same positions. With reduced motion it shows the final map and all four texts
- `SourceCheck.tsx` (`'use client'`) - briefing sentences with exactly one source, and that source
- `sections.tsx` - the sections without browser code: new articles, long storylines, briefings, Oracle, sources, questions

**Data** in `lib/landing/`:
- `live.ts` - server-only reads (6 s limit, 15 min cache); on failure each gives this server's last good answer, or `null`
- `frontPage.ts` - `loadFrontPage()` turns those reads into the blocks. "Today's lead" is the updated storyline with at least two of the articles the briefing cites and more than any other; otherwise there is no tag
- `mapLayout.ts` - deterministic positions computed on the server from the storyline links (about 0.2 s, kept until the graph changes)
- `drawMap.ts` - canvas helpers, disc and label placement without overlaps
- `content.ts` - fixed copy: source list, example questions, FAQ (also used by `schema.ts`). Keep the source list and `lib/constants.ts` in step with `config/feeds.yaml`

#### App Shell (`components/shell/`)
Chrome delle route applicative — sostituisce l'intestazione della landing su **tutte** le route interne (`/dashboard`, `/insights`, `/romania`, `/oracle`, `/stories` + le tre route di dettaglio articolo). Una top-bar marketing con "Open Platform" non ha senso quando il lettore è già dentro la piattaforma, e costava 60px di altezza sulle due route che hanno bisogno del viewport intero. `SiteHeader` resta solo su `/` e `/about`.

- `AppShell.tsx` (`'use client'`) — top bar (navigation, search, look) and, on phones, a bottom tab bar. `fullBleed` gives the page exactly the height left (`--app-h`) for `/stories` and `/oracle`
- `navigation.ts` — the sections, shared by the bars and the palette
- `app.css` — **look of the application**: colour tokens for Navy (default) and Graphite, and the shared pieces `.hit` (every clickable row), `.action`, `.field`, `.context`, `.copy`, `.cite`. Tokens apply only while the shell is mounted, so they never reach the public pages. Orange = where you are and what you can press; blue (`--next`) = where a storyline leads. Order of importance in text: `.page-title`, `.part`, `.item`, `.heading-2/3`, `.lead`, body, notes
- `LookToggle.tsx` — Navy/Graphite, stored in `localStorage.look`; a `beforeInteractive` script in `app/layout.tsx` applies it before the first paint
- Panels that scroll must be `relative`: `sr-only` labels are absolutely positioned and would otherwise stretch the page
- `CommandPalette.tsx` (`'use client'`) — ⌘K/Ctrl+K. Tre sorgenti in ordine di priorità: route (sempre disponibili, funzionano offline) → storyline per titolo (dallo stesso grafo di `/stories`) → fallthrough "Ask Oracle" che instrada su `/oracle?q=…`, così del testo digitato non è mai un vicolo cieco. `Escape` chiude e **restituisce il focus** all'elemento che ce l'aveva all'apertura. L'hotkey è registrata su `window` con `preventDefault`, quindi scatta anche con una textarea a fuoco senza inserire il carattere (è il caso di `/oracle`). Il grafo viene fetchato solo dopo la prima apertura — la shell monta su ogni route e il payload (~0,5 MB, polling 60 s) non serve finché nessuno cerca. Il gate è `useGraphNetwork(everOpened)` (chiave SWR `null` → nessun fetch): fino al 2026-10-04 il flag nascondeva solo i dati e ogni pagina dell'app scaricava comunque il grafo ogni minuto

#### UI Components (`components/ui/`)
- `Row.tsx` — the one clickable row: link, external link or button
- `Emphasis.tsx` — text with its key figures in bold
- `Mark.tsx` — the brand mark
- `HoverLink.tsx` — link that prepares its page on hover or focus instead of on sight; use it instead of `next/link` to keep requests low
- `Copy.tsx` — markdown written by the pipeline or Oracle, styled by `.copy`
- `Dialog.tsx` — modal or side panel on the native `<dialog>` (focus and Escape handled by the browser)
- `Skeleton`
- `MarkdownContent.tsx` — older renderer, now used only by `/romania/[id]`, together with the serif in `lib/fonts.ts`

