# Frontend Architecture — Next.js 16 App Router

`web-platform/` — Next.js 16 / React 19 / TypeScript 5 / Tailwind CSS 4

## Route Map

All routes are **public** — `middleware.ts` is a no-op passthrough (JWT access control removed; `/access` is a legacy route that redirects to `/dashboard`).

```mermaid
flowchart TD
    subgraph Routes["Routes (all public)"]
        R0["/ — Landing page
        headline, storyline map, source check, scroll scene, briefings, sources"]
        R_INS["**/insights** — Public briefings
        Intelligence analysis open to all"]
        R_INS_D["**/insights/[slug]** — Briefing detail"]
        R_DASH["**/dashboard** — Today
        briefing, latest storylines, archive"]
        R_RPT["**/dashboard/report/[id]** — One briefing
        Index + developments + analysis + sources
        Optional: what changed since another one"]
        R_MAP["**/map** — Tactical map
        Mapbox GL + entities + Tier 3 layers
        ⚠️ temporarily disabled (2026-07-17):
        renders Work-in-Progress banner, components intact"]
        R_ST["**/stories** — Storylines map
        Canvas 2D, zoom from themes to storylines"]
        R_ORC["**/oracle** — Oracle 2.0 chat
        Session management (server-side API key)"]
    end
```

---

## SWR Data Fetching Flow

All backend calls go through the Next.js server-side proxy (`app/api/proxy/[...path]/route.ts`) which adds the `X-API-Key` header — the key is never exposed to the browser.

```mermaid
flowchart LR
    subgraph Browser["Browser (Client Components)"]
        H1["useReports()"]
        H2["useReportDetail(id)"]
        H3["useReportCompare(idA, idB)"]
        H4["useMapData(filters)"]
        H5["useGraphNetwork() — view=browse, refresh 10 min"]
        H6["useStorylineDetail(id)"]
        H7["useOracleChat()"]
    end

    subgraph Proxy["Next.js Proxy (server-side)"]
        P["app/api/proxy/path/route.ts
        + X-API-Key header
        GET timeout: 300s
        POST timeout: 120s
        Path whitelist: dashboard/reports/stories/map/oracle"]
    end

    subgraph Backend["FastAPI Backend :8000"]
        B1["GET /api/v1/reports"]
        B2["GET /api/v1/reports/{id}"]
        B3["GET /api/v1/reports/compare?ids=A,B"]
        B4["GET /api/v1/map/entities"]
        B5["GET /api/v1/stories/graph"]
        B6["GET /api/v1/stories/{id}"]
        B7["POST /api/v1/oracle/chat"]
    end

    H1 --> P --> B1
    H2 --> P --> B2
    H3 --> P --> B3
    H4 --> P --> B4
    H5 --> P --> B5
    H6 --> P --> B6
    H7 --> P --> B7
```

---

## Component Tree

```mermaid
flowchart TD
    subgraph Dashboard
        TODAY["/dashboard"]
        TODAY --> LEAD[TodayLead]
        TODAY --> TMAP["StorylineMap (still, latest marked)"]
        TODAY --> ARCH["ReportArchive\nmonth calendar, preview"]
        DASH["/dashboard/report/[id]"]
        DASH --> IDX["BriefingIndex\nfollows the reading"]
        DASH --> DEV["DevelopmentArticle[]\nfacts, context, sources, storyline"]
        DASH --> TEXT["TextSection[]"]
        DASH --> CMP["CompareBriefing\n(on request)"]
    end

    subgraph Map
        MAPPAGE["/map"]
        MAPPAGE --> MAP_LOAD["MapLoader\n(dynamic import ssr:false)"]
        MAP_LOAD --> TAC[TacticalMap\nMapbox GL]
        TAC --> FP[FilterPanel\nTYPE/SCORE/DAYS/SEARCH]
        TAC --> HUD[HUDOverlay\nZULU clock + coordinates]
        TAC --> GRID[GridOverlay\nCSS tactical grid]
        TAC --> ED[EntityDossier\n450px slide-in\nintelligence score + articles]
    end

    subgraph Stories
        STORPAGE["/stories"]
        STORPAGE --> EXP["StorylinesExplorer\nstate in the address"]
        EXP --> SMAP["StorylineMap\nmapLayout + mapCanvas"]
        EXP --> CARD["StorylinePath\nnumbered steps, StorylineCard each"]
    end

    subgraph Oracle
        ORCPAGE["/oracle"]
        ORCPAGE --> OH[OracleHeader\nfilters + guide]
        OH --> SETTINGS[OracleSettingsPanel\nfilters + date range]
        OH --> GUIDE[OracleGuideModal\nkinds of question]
        ORCPAGE --> EMPTY[OracleEmptyState\nexample questions]
        ORCPAGE --> MSG["OracleMessage[]\nuser + assistant bubbles\ninline citations [N]"]
        ORCPAGE --> THINK[OracleThinkingState\nwaiting message]
        ORCPAGE --> SRCSB[OracleSourcesList]
    end
```

---

## Visualization Libraries

| Component | Library | Rendering | SSR |
|-----------|---------|-----------|-----|
| Intelligence Map | Mapbox GL | WebGL | `ssr: false` (dynamic import) |
| Storylines map | none | Canvas 2D | Server OK (draws after mount) |
| Charts/stats | Inline Tailwind | CSS | Server OK |
| Map animations | Framer Motion | CSS/JS | Server OK |

**Why `ssr: false`:** Mapbox GL requires browser APIs (`window`, `canvas`). Dynamic import with `ssr: false` prevents Next.js SSR crashes.

---

## Storylines map

`components/storylines/mapLayout.ts` places one disc per theme with its storylines inside; `mapCanvas.ts` draws it.

- From afar only themes have names. Past 1.5x storylines get theirs, most followed first, only where there is room.
- Zooming into a disc enters the theme at 1.7x; zooming out leaves it below 1.35x.
- Dot size follows `momentum_score`. Orange marks open storylines and their links; there is no colour per theme.

