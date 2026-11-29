/* global console, process */
// Makes the SPA's branding dynamic (super-admin controlled) and sets the Avengers Portal defaults.
// Idempotent. Usage: node scripts/patch-branding.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MARK = 'gr8r:brand';
const report = [];
function edit(file, fn) {
  if (!existsSync(file)) return report.push(`! ${file} missing`);
  const before = readFileSync(file, 'utf8');
  if (before.includes(MARK)) return report.push(`= ${file}`);
  const after = fn(before);
  if (after === before) return report.push(`! ${file} unchanged`);
  writeFileSync(file, after);
  report.push(`✓ ${file}`);
}
const must = (s, re, to, label) => {
  const out = s.replace(re, to);
  if (out === s) throw new Error(`anchor not found: ${label}`);
  return out;
};
const addImport = (s, line) => `${line} /* ${MARK} */\n${s}`;

/* icons.js — logo + square mark come from branding */
edit('src/core/icons.js', s => {
  s = must(s, /export const LOGO = \(h = 22\) =>[\s\S]*?`;\n/, 'export const LOGO = (h = 22) => brandLogo(h);\n', 'LOGO');
  s = must(s, /export const MARK = [\s\S]*?`;\n/, 'export const MARK = (px = 22) => brandMark(px);\n', 'MARK');
  return addImport(s, "import { brandLogo, brandMark } from './brand.js';");
});

/* auth.js — footer, prefilled email, onboarding copy and workspace URL host */
edit('src/pages/auth.js', s => {
  s = must(s, /<span class="faint">©[^<]*<\/span>/, '${brandFooter()}', 'auth footer');
  s = s.replace("email: 'hello@gr8rstudio.com'", "email: ''");
  s = s.replace(/placeholder="e\.g\. Gr8r Studio"/g, 'placeholder="e.g. ${esc(BRAND.companyName)}"');
  s = s.replace(/'gr8rstudio\.com\/'/g, 'appHost()');
  s = s.replace(/gr8rstudio\.com\//g, '${appHost()}');
  s = s.replace(/placeholder="gr8rstudio"/g, 'placeholder="your-team"');
  s = s.replace(/Gr8r works best/g, '${esc(BRAND.productName)} works best');
  s = s.replace(/Sign in to Gr8r Studio/g, 'Sign in to ${esc(BRAND.productName)}');
  return addImport(s, "import { BRAND, brandFooter, appHost } from '../core/brand.js';");
});

/* render.js — document title */
edit('src/shell/render.js', s => {
  s = must(s, /'Gr8r Studio'/g, 'BRAND.productName', 'title');
  return addImport(s, "import { BRAND } from '../core/brand.js';");
});

/* actions.js — copied links use this installation's address */
edit('src/actions/actions.js', s => s.replace(/https:\/\/gr8rstudio\.com\//g, '${location.origin}/').replace(/^/, `/* ${MARK} */\n`));

/* design-system page — product name in copy */
edit('src/pages/design-system.js', s => {
  s = s.replace(/<button>Gr8r Studio<\/button>/g, '<button>${esc(BRAND.productName)}</button>');
  s = s.replace(/make up Gr8r\./g, 'make up ${esc(BRAND.productName)}.');
  s = s.replace(/throughout Gr8r\./g, 'throughout ${esc(BRAND.productName)}.');
  s = s.replace(/hello@gr8rstudio\.com/g, 'name@company.com');
  const uses = s.includes('BRAND.');
  if (
    uses &&
    !/\besc\b/.test(
      s
        .split('\n')
        .filter(l => l.startsWith('import'))
        .join(' '),
    )
  )
    s = addImport(s, "import { esc } from '../core/utils.js';");
  return uses ? addImport(s, "import { BRAND } from '../core/brand.js';") : `/* ${MARK} */\n` + s;
});

/* main.js — load branding before the first render */
edit('src/main.js', s => {
  s = must(s, / {2}if \(API_ENABLED\) \{\n {4}configureSync\(/, '  await loadBranding();\n  if (API_ENABLED) {\n    configureSync(', 'main init');
  return addImport(s, "import { loadBranding } from './core/brand.js';");
});

/* index.html + default favicon */
edit('index.html', s =>
  s
    .replace(/<title>[^<]*<\/title>/, `<title>Avengers Portal</title><!-- ${MARK} -->`)
    .replace(
      /<meta name="description" content="[^"]*"/,
      '<meta name="description" content="Avengers Portal — a calm, structured project management workspace."',
    ),
);
if (!readFileSync('public/favicon.svg', 'utf8').includes(MARK)) {
  writeFileSync(
    'public/favicon.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><!-- ${MARK} --><rect width="64" height="64" rx="14" fill="#4F46E5"/><text x="32" y="44" text-anchor="middle" font-family="ui-sans-serif,system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif" font-size="36" font-weight="700" fill="#fff">A</text></svg>\n`,
  );
  report.push('✓ public/favicon.svg');
}

/* deployment config */
edit('compose.yaml', s =>
  must(
    s,
    / {2}TOTP_ISSUER: \$\{TOTP_ISSUER:-[^}]*\}\n/,
    `  TOTP_ISSUER: \${TOTP_ISSUER:-} # empty = product name from branding (${MARK})\n  SUPERADMIN_EMAILS: \${SUPERADMIN_EMAILS:-}\n`,
    'compose TOTP',
  ),
);
edit('.env.example', s =>
  must(
    s,
    /TOTP_ISSUER=.*\n/,
    `TOTP_ISSUER=                         # empty = product name from Platform → Branding\n# Platform super admins (comma-separated). On a fresh install the first account is super admin anyway.\nSUPERADMIN_EMAILS=                   # ${MARK}\n`,
    'env TOTP',
  ).replace(
    '# ---------- email (invites, resets) ----------\n# Outgoing mail is POSTed as JSON to this URL (your mail service, n8n, Zapier...). Unset → links are logged.',
    '# ---------- email (invites, resets) ----------\n# Configure SMTP in the admin console (Platform → Email). This webhook is only a fallback until then.',
  ),
);

console.log(report.join('\n'));
if (report.some(r => r.startsWith('!'))) process.exitCode = 1;
