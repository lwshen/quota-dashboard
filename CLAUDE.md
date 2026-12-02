# CLAUDE.md

Use Node.js 26 and the pinned pnpm version in [package.json](./package.json). Run commands from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm setup:env
pnpm dev
```

The setup script creates `apps/web/.env` with local credentials and `AUTH_DISABLED=true`. It preserves existing settings. Use `pnpm run setup:env -- --force` only when you want to regenerate the file and back up the previous copy.

CI runs `pnpm check:boundaries`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Tests use synthetic credentials and temporary databases. Core protocol tests live in `packages/core/tests/`, and Web regression tests live in `apps/web/tests/`. Reuse `apps/web/tests/helpers/load-web.cjs` for isolated Web fixtures.

## Working in this repository

- Keep provider protocols and the usage model in `packages/core`. Next.js compiles Core directly from TypeScript source. Read `packages/core/src/model.ts` before changing an adapter.
- Keep browser-safe logic in `apps/web/shared/`, Edge-compatible configuration and session code in `runtime/`, and Node-only code in `server/`. Preserve the public read-only and administrator-only API boundaries.
- Keep the dashboard account ID, provider type, and upstream ChatGPT Account ID distinct. Preserve encrypted data and historical records across migrations, including the legacy Codex slots.
- Write code comments in English and use them to explain decisions.
- The UI is bilingual (Simplified Chinese and English). Put every user-facing string in `apps/web/shared/i18n.ts` with both `zh` and `en` entries, and read it through `useI18n()`. The language follows the `qd-lang` cookie, then the browser language; `zh` is the default outside the provider, so server renders and tests stay Chinese. Server-side API errors and provider descriptor texts are Chinese; translate them at display time in `apps/web` rather than changing the stored strings.

The [architecture and maintenance guide](./docs/architecture.zh-CN.md) documents data flow, API access, provider registration, and storage compatibility. Use the [English README](./README.md) or [Chinese README](./README.zh-CN.md) for usage and deployment. Environment variables are documented in [apps/web/.env.example](./apps/web/.env.example).
