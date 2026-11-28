# Gr8r Studio

A calm, structured project management workspace: home dashboard, inbox, my tasks, projects with
board / list / table / calendar / timeline / files views, members, teams, activity and settings.

Built with plain JavaScript ES modules and CSS, bundled by [Vite](https://vite.dev). There is no
UI framework and no runtime dependency.

![Gr8r Studio home dashboard](docs/preview.png)

## Getting started

Requires [Bun](https://bun.sh) 1.3 or newer. Bun is the package manager and runs Vite.

```bash
bun install
bun run dev       # http://localhost:5173 with hot reload
bun run build     # production build in dist/
bun run preview   # serve the production build locally
bun run lint      # ESLint
bun run format    # Prettier
```

## Project structure

```
index.html              HTML entry; loads src/main.js
public/favicon.svg      brand mark
vite.config.js          Vite config, including the Lucide icon-subset plugin
eslint.config.js        lint rules (ESLint flat config); formatting by Prettier (.prettierrc.json)
.github/workflows/      CI: lint, format check, build, Docker image build
Dockerfile              Bun build stage + unprivileged nginx runtime on port 8080
docker/nginx.conf       static serving, caching, gzip, /healthz
compose.yaml            local/production container; host port from .env (PORT)
docs/preview.png        README screenshot
src/
  main.js               entry: imports styles and modules, then boots the app
  styles/
    index.css           imports every stylesheet in cascade order
    tokens.css          colours, spacing, type, radius, the shared --gutter
    base.css  components.css  shell.css  panels.css  overlays.css  states.css  motion.css  responsive.css
    views/              list, board, table, calendar, timeline, projects & files
    pages/              settings, auth & onboarding
  core/                 utilities, constants, icons, store (state + lookups), theme
  data/seed.js          demo workspace data
  ui/                   shared render helpers, toasts, the select dropdown
  shell/                render loop and router, sidebar/topbar layout, skeletons, view engine
  components/           task list renderer
  pages/                one module per route
  views/                project views: board, table, calendar, timeline, files, overview
  overlays/             task drawer, modals, popovers, context menu, command palette
  features/             teams, subtasks, archive (rendering)
  actions/              user actions, event wiring, keyboard shortcuts, drag and drop
```

### Layers

Dependencies point downward:

1. `core/` and `data/` depend on nothing else in the app.
2. `ui/`, `shell/`, `components/`, `pages/`, `views/`, `overlays/` and `features/` render HTML from state.
3. `actions/` change state and re-render. Each action module registers its handlers on the
   shared action table (`A`) when it loads, so `main.js` imports them after `actions/actions.js`.

## Conventions

- **Rendering:** each page or view is a function that returns an HTML string from the store
  (`S`). `render()` rebuilds the shell and keeps focus and scroll positions.
- **Interactions:** elements declare `data-a="actionName"`. `actions/events.js` delegates the
  click to `A.actionName`. Inputs use `data-in`, blur handlers use `data-blur`.
- **Layout:** every page edge uses `var(--gutter)`, so the breadcrumb, page header, toolbar,
  list, table and board start on the same line.
- **Dropdowns:** write a normal `<select class="select">`. `ui/select.js` renders it as the
  design-system menu and keeps the native element as the source of truth.
- **Icons:** call `ic('name')` with any [Lucide](https://lucide.dev) icon name. The
  `virtual:icons` plugin bundles only the icons the source uses.

## Continuous integration

Every push and pull request runs lint, the format check, a production build and a Docker image
build (`.github/workflows/ci.yml`).

## Deploy

### Docker

The image builds the app with Bun and serves `dist/` from an unprivileged nginx on port 8080
(health check at `/healthz`, long-lived caching for hashed assets).

```bash
cp .env.example .env          # optional: change PORT, the host port
docker compose up -d --build  # http://localhost:8080
```

Or without Compose:

```bash
docker build -t gr8r-studio .
docker run -d -p 8080:8080 gr8r-studio
```

The app is fully static and reads no environment variables at runtime. If build-time settings
are added later, name them `VITE_*`, declare a matching `ARG` in the Dockerfile's build stage
and pass values with `--build-arg` (they are baked into the bundle, so never use them for
secrets).

### Vercel

`vercel.json` installs and builds with Bun and serves `dist/`.

<!-- gr8r:api -->

## Full stack: Next.js 16 API + PostgreSQL 19 on Docker

The app persists to a **Next.js 16** API (`server/`) on **PostgreSQL 19**. Enterprise features:

- SSO (OIDC + SAML) and SCIM provisioning
- TOTP 2FA
- real-time updates
- audit log, GDPR exports and retention policies
- an admin console at `/admin`

```bash
cp .env.example .env          # domain + secrets — see DEPLOY.md
docker compose up -d --build  # caddy (HTTPS) → web + api × N, worker, postgres 19, redis, nightly backups
```

**[DEPLOY.md](DEPLOY.md)** is the production runbook: VM setup, local VM-folder vs S3 media, scaling, upgrades, backups, SSO/SCIM setup and monitoring. To try it locally with demo data, set `DOMAIN=localhost`, `APP_URL=https://localhost`, `SEED_DEMO=true` and `SEED_PASSWORD=gr8r-demo-2026!`, then sign in as **hello@gr8rstudio.com**.

**Development:** run `docker compose -f compose.yaml -f compose.dev.yaml up -d db redis`, then `cd server && npm i && npm run db:migrate && npm run db:seed && npm run dev`, and `bun run dev` in the repo root. Vite proxies `/api` to port 3000.

**Offline demo:** `VITE_API=off bun run dev` runs the original local-only mode on seed data and localStorage. The app also falls back to it automatically when no API is reachable.

Engineering docs (architecture, modules, database, decisions, changelog): [docs/README.md](docs/README.md). See [server/README.md](server/README.md) for the architecture, the permission rules and the REST endpoints.
