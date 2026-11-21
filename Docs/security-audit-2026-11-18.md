# Dependency audit, 18 November 2026 (Phase 7B)

`npm audit` reports **38 findings (15 moderate, 23 high, 0 critical)**, the same total as after Phase 7A. The one dependency added in Phase 7B, `pdfjs-dist@6.5.438` (pinned exactly), has no advisories. No upgrade was applied: each fix below is a separate decision.

`npm audit --omit=dev` reports 29 of them as "production". That overstates the exposure:
- **CLI tools in `dependencies`:** `shadcn` is a production dependency only because `globals.css` imports its stylesheet.
- **Optional peers counted as production:** `vitest` and `drizzle-kit` count as production because `better-auth` lists them as optional peers.

The classification below follows what the deployed server actually loads.

## 1. Reachable from the deployed server

| Package (path) | Finding | Exposure | Fix |
|---|---|---|---|
| `zod@4.1.11` via `@vercel/functions@3.9.11` / `@vercel/blob@2.8.2` → `@vercel/oidc` → `@vercel/cli-config` | High: memory exhaustion when validating oversized constrained collections (GHSA-mrhx-c7xc-m3w5) | **Low.** `@vercel/functions` is loaded on every request (`attachDatabasePool` in `src/db/index.ts`), but this zod copy only validates Vercel CLI/OIDC configuration, never request data. Blob storage isn't enabled on Vercel yet. | Non-breaking: `@vercel/functions@3.11.3` and `@vercel/blob@2.9.0` (bring `@vercel/oidc@4.0.9`, `@vercel/cli-config@0.4.0`). Do it as its own change, with the photo and resource storage tests. |

**Checked and not affected:**
- `undici@6.29.1` (used by `@vercel/blob`): the undici advisories cover 7.x only.
- The app's own `zod@4.6.7`: already patched.
- `next@16.4.6`, `react`, `better-auth`, `drizzle-orm`, `pg`, `@anthropic-ai/sdk`, `sharp`, `resend`, `fflate`, `pdfjs-dist`: no findings.

## 2. Build and CLI tools installed as production dependencies (not loaded by the app)

| Package (path) | Findings | Exposure | Fix |
|---|---|---|---|
| `shadcn@4.21.4` CLI → `undici@7.30.0` | 8 (TLS validation bypass, cache poisoning, DoS…) | Only when someone runs the shadcn CLI on a developer machine | Non-breaking update (`@shadcn/registry@0.2.1`), or move `shadcn` to `devDependencies` and keep the stylesheet import working |
| `shadcn` → `@modelcontextprotocol/sdk` → `hono`, `@hono/node-server`, `express` → `body-parser`, `qs`, `ajv` → `fast-uri` | 13 (moderate/high) | The CLI's optional MCP server; never started by the app | Same; the registry update drops the MCP SDK |
| `shadcn` → `@dotenvx/dotenvx` → `systeminformation` | Windows command injection | CLI on Windows only | Same |
| `shadcn` → `fast-glob` / `micromatch` / `picomatch`, `ts-morph` → `minimatch` | ReDoS | CLI file scanning | Same |

## 3. Development and test only

| Package | Findings | Note |
|---|---|---|
| `vitest@5.0.4` → `vite`, `tinyglobby`, `fdir` → `picomatch` | ReDoS | Test runner. npm's "fix" is a **downgrade** to vitest 3.1.4; don't apply it. A patch release of vitest 5 is the right fix. |
| `drizzle-kit@0.31.11` → `@esbuild-kit/*` → old `esbuild` | Dev server accepts cross-origin requests | drizzle-kit never starts esbuild's dev server. npm's "fix" is a **downgrade** to 0.18.1; don't. |
| `eslint-config-next@16.4.6` → `@next/eslint-plugin-next` → `fast-glob`; `typescript-eslint` → `minimatch` | ReDoS | Lint only. npm's "fix" is a **downgrade** to eslint-config-next 14; don't. `typescript-eslint` 8.73 is a non-breaking update. |

## Recommendation

1. **Never run `npm audit fix --force`.** Its "fixes" for vitest, drizzle-kit, eslint-config-next and `@vercel/blob` are downgrades.
2. **Production fix:** in a dedicated change, apply the non-breaking production updates (`@vercel/functions`, `@vercel/blob`), then run the full test suite.
3. **Tooling fixes:** separately, update `shadcn`/`@shadcn/registry` and `typescript-eslint`, or move `shadcn` to `devDependencies`.
4. **Re-run before any deployment:** run `npm audit --omit=dev` and re-check the server-reachable set.
