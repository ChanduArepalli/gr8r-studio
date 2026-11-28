/* global console */
// One-time integration of the SPA with the Next.js API. Idempotent: safe to run twice.
// Usage (from the repo root): node scripts/patch-frontend.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MARK = '/* gr8r:api */';
let changed = 0;

function edit(file, fn) {
  const before = readFileSync(file, 'utf8');
  if (before.includes(MARK) || before.includes('gr8r:api')) {
    console.log(`= ${file} (already patched)`);
    return;
  }
  const after = fn(before);
  if (after === before) throw new Error(`${file}: nothing changed`);
  writeFileSync(file, after);
  changed++;
  console.log(`✓ ${file}`);
}
function replaceOnce(src, find, repl, file) {
  const i = src.indexOf(find);
  if (i < 0) throw new Error(`${file}: anchor not found:\n${find}`);
  if (src.indexOf(find, i + find.length) >= 0) throw new Error(`${file}: anchor is not unique:\n${find}`);
  return src.slice(0, i) + repl + src.slice(i + find.length);
}

/* ---------------- src/core/store.js ---------------- */
edit('src/core/store.js', s => {
  const f = 'src/core/store.js';
  s = replaceOnce(
    s,
    "export const STORE_KEY = 'gr8r.v2';",
    `export const STORE_KEY = 'gr8r.v2';
${MARK}
/* Set by core/sync.js and actions/server.js when the app runs against the API. */
export const hooks = { afterSave: null, upload: null };`,
    f,
  );
  s = replaceOnce(s, 'if (j && j.data && j.data.tasks) return j;', 'if (j && ((j.data && j.data.tasks) || j.server)) return j;', f);
  s = replaceOnce(
    s,
    'localStorage.setItem(STORE_KEY, JSON.stringify({ data: S.data, prefs: S.prefs, views: S.views, collapsed: S.ui.collapsed }));',
    `// with the API on, workspace data lives in Postgres; only UI preferences stay in the browser
      const server = S.ui.mode === 'server';
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ data: server ? undefined : S.data, server: server || undefined, prefs: S.prefs, views: S.views, collapsed: S.ui.collapsed }),
      );`,
    f,
  );
  s = replaceOnce(
    s,
    `  }, 150);
}`,
    `  }, 150);
  hooks.afterSave?.();
}`,
    f,
  );
  return s;
});

/* ---------------- src/actions/actions.js: real uploads ---------------- */
edit('src/actions/actions.js', s => {
  const f = 'src/actions/actions.js';
  s = `import { hooks as syncHooks } from '../core/store.js'; ${MARK}\n` + s;
  s = replaceOnce(
    s,
    `export function handleFiles(files, ctx) {
  if (!files || !files.length) return;`,
    `export function handleFiles(files, ctx) {
  if (!files || !files.length) return;
  if (syncHooks.upload && syncHooks.upload(files, ctx)) return;`,
    f,
  );
  return s;
});

/* ---------------- src/main.js: boot against the API ---------------- */
edit('src/main.js', s => {
  const f = 'src/main.js';
  s = replaceOnce(
    s,
    "import { ROUTE_NAMES, render, go } from './shell/render.js';",
    `import { ROUTE_NAMES, render, go } from './shell/render.js';
${MARK}
import { handleEmailLinks, openSecurity, requireMfaSetup } from './actions/server.js';
import { API_ENABLED } from './core/api.js';
import { boot } from './core/boot.js';
import { configureSync } from './core/sync.js';
import { toast } from './ui/toast.js';`,
    f,
  );
  s = replaceOnce(s, '(function init() {', '(async function init() {', f);
  s = replaceOnce(
    s,
    `  const h = (location.hash || '').slice(1);
  const authRoutes = ['login', 'signup', 'forgot', 'reset', 'verify', 'onboarding'];
  if (authRoutes.includes(h)) S.ui.auth = h;
  else if (h && ROUTE_NAMES[h]) S.ui.route = h;
  else S.ui.route = S.prefs.home || 'home';
  render();
})();`,
    `  const h = (location.hash || '').slice(1).split('?')[0];
  const authRoutes = ['login', 'signup', 'forgot', 'reset', 'verify', 'onboarding'];
  if (authRoutes.includes(h)) S.ui.auth = h;
  else if (h && ROUTE_NAMES[h]) S.ui.route = h;
  else S.ui.route = S.prefs.home || 'home';
  if (API_ENABLED) {
    configureSync({ render, toast, openSecurity });
    S.ui.loading = true;
    render();
    await handleEmailLinks();
    const r = await boot().catch(() => 'local');
    S.ui.mode = r === 'local' ? 'local' : 'server';
    S.ui.loading = false;
    if (r === 'signed-out' && !S.ui.auth) S.ui.auth = 'login';
    if (r === 'ready' && ['login', 'signup'].includes(S.ui.auth)) S.ui.auth = null;
    if (r === 'mfa-required') requireMfaSetup();
    if (r === 'no-workspace') {
      S.ui.auth = 'onboarding';
      S.ui.onb = 1;
    }
    if (r === 'local') setTimeout(() => toast("Can't reach the server — showing local demo data", { kind: 'err' }), 300);
  }
  render();
})();`,
    f,
  );
  return s;
});

/* ---------------- vite.config.js: proxy /api to the Next.js dev server ---------------- */
edit('vite.config.js', s => {
  const f = 'vite.config.js';
  const proxy = `server: { proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } } }, ${MARK}`;
  if (/\bserver\s*:\s*\{/.test(s)) {
    return s.replace(/\bserver\s*:\s*\{/, `server: { proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } }, ${MARK}\n`);
  }
  const m = s.match(/defineConfig\(\s*\{/);
  if (m) return s.replace(m[0], `${m[0]}\n  ${proxy}`);
  const m2 = s.match(/export default\s*\{/);
  if (m2) return s.replace(m2[0], `${m2[0]}\n  ${proxy}`);
  throw new Error(`${f}: could not find the config object`);
});

/* ---------------- keep the API out of the SPA's lint/format/build ---------------- */
function appendLine(file, line) {
  const s = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (s.split(/\r?\n/).includes(line)) return console.log(`= ${file}`);
  writeFileSync(file, s + (s && !s.endsWith('\n') ? '\n' : '') + line + '\n');
  changed++;
  console.log(`✓ ${file}`);
}
appendLine('.dockerignore', 'server');
appendLine('.prettierignore', 'server');
appendLine('.gitignore', 'server/uploads');
appendLine('.gitignore', 'data/');
appendLine('.gitignore', '.env');
appendLine('.dockerignore', 'data');
appendLine('.dockerignore', '.env');
appendLine('.prettierignore', 'data');

edit('eslint.config.js', s => {
  const f = 'eslint.config.js';
  const m = s.match(/ignores\s*:\s*\[/);
  if (m) return s.replace(m[0], `${m[0]}'server/**', ${MARK} `);
  const e = s.match(/export default\s*\[/);
  if (e) return s.replace(e[0], `${e[0]}\n  { ignores: ['server/**'] }, ${MARK}`);
  throw new Error(`${f}: could not find the config array`);
});

/* ---------------- CI: build + smoke-test the API against Postgres 19 ---------------- */
edit('.github/workflows/ci.yml', s => {
  if (!/\njobs:\s*\n/.test(s)) throw new Error('ci.yml: no jobs block');
  return (
    s.replace(/\s*$/, '\n') +
    `
  api: # gr8r:api
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:19-alpine
        env:
          POSTGRES_USER: gr8r
          POSTGRES_PASSWORD: gr8r
          POSTGRES_DB: gr8r
        ports: ['5432:5432']
        options: >-
          --health-cmd "pg_isready -U gr8r" --health-interval 5s --health-timeout 3s --health-retries 20
      redis:
        image: redis:8-alpine
        ports: ['6379:6379']
    env:
      DATABASE_URL: postgres://gr8r:gr8r@localhost:5432/gr8r
      REDIS_URL: redis://localhost:6379/0
      JWT_SECRET: ci-secret-ci-secret-ci-secret-ci-secret-0123456789
      ENCRYPTION_KEY: q1mY0n0b3xQ0sRrJ3xJ0J2l5gS8tq4yF8o1qv0ZQk1Y=
      APP_URL: http://localhost:3000
      SIGNUP_MODE: open
    defaults:
      run:
        working-directory: server
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
          cache-dependency-path: server/package-lock.json
      - run: npm ci
      - run: npm run typecheck
      - run: npm run build
      - run: npm run db:migrate && npm run db:seed
      - run: (npm start &) && npx wait-on -t 60000 http://localhost:3000/api/health
      - run: npm run test:smoke
      - run: npx tsx scripts/seed.ts --force && redis-cli -h localhost FLUSHALL || true
      - run: npm run test:enterprise

  stack:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: docker build -t gr8r-studio-api:ci server
      - run: docker build -t gr8r-studio-web:ci .
      - run: cp .env.example .env && sed -i 's/=change-me/=ci-value-ci-value-ci-value-ci-value-0123/' .env && docker compose config -q
`
  );
});

/* ---------------- user menu + command palette: link to the security & admin console ---------------- */
edit('src/overlays/popovers.js', s => {
  const anchor = '<button class="mi" data-a="signOut">';
  if (!s.includes(anchor)) throw new Error('popovers.js: sign-out menu item not found');
  return s.split(anchor).join(`<button class="mi" data-a="openAdmin">\${ic('settings', 15)}Security & admin<!-- gr8r:api --></button>` + anchor);
});
edit('src/overlays/palette.js', s =>
  replaceOnce(
    s,
    "{ id: 'c-out', name: 'Sign out', icon: 'log-out', run: () => A.signOut() },",
    "{ id: 'c-admin', name: 'Security & admin console', icon: 'settings', run: () => A.openAdmin() }, /* gr8r:api */\n    { id: 'c-out', name: 'Sign out', icon: 'log-out', run: () => A.signOut() },",
    'src/overlays/palette.js',
  ),
);

/* ---------------- README ---------------- */
{
  const f = 'README.md';
  const s = existsSync(f) ? readFileSync(f, 'utf8') : '';
  if (!s.includes('gr8r:api')) {
    writeFileSync(
      f,
      s.replace(/\s*$/, '\n') +
        `
<!-- gr8r:api -->
## Full stack: Next.js 16 API + PostgreSQL 19 on Docker

The app persists to a **Next.js 16** API (\`server/\`) on **PostgreSQL 19**. Enterprise features:
- SSO (OIDC + SAML) and SCIM provisioning
- TOTP 2FA
- real-time updates
- audit log, GDPR exports and retention policies
- an admin console at \`/admin\`

\`\`\`bash
cp .env.example .env          # domain + secrets — see DEPLOY.md
docker compose up -d --build  # caddy (HTTPS) → web + api × N, worker, postgres 19, redis, nightly backups
\`\`\`

**[DEPLOY.md](DEPLOY.md)** is the production runbook: VM setup, local VM-folder vs S3 media, scaling, upgrades, backups, SSO/SCIM setup and monitoring. To try it locally with demo data, set \`DOMAIN=localhost\`, \`APP_URL=https://localhost\`, \`SEED_DEMO=true\` and \`SEED_PASSWORD=gr8r-demo-2026!\`, then sign in as **hello@gr8rstudio.com**.

**Development:** run \`docker compose -f compose.yaml -f compose.dev.yaml up -d db redis\`, then \`cd server && npm i && npm run db:migrate && npm run db:seed && npm run dev\`, and \`bun run dev\` in the repo root. Vite proxies \`/api\` to port 3000.

**Offline demo:** \`VITE_API=off bun run dev\` runs the original local-only mode on seed data and localStorage. The app also falls back to it automatically when no API is reachable.

See [server/README.md](server/README.md) for the architecture, the permission rules and the REST endpoints.
`,
    );
    changed++;
    console.log('✓ README.md');
  }
}

console.log(changed ? `\nDone — ${changed} file(s) updated.` : '\nNothing to do.');
