---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-14T15:00:27-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T16:41:39-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-14T15:03:59-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-12-14T15:03:59-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-12-14T15:03:59-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-12-14T15:03:59-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-14T15:03:59-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-14T15:03:59-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-14T15:03:59-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-14T15:00:27-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — Phase 03 carries no screen; the video UI (upload screen, player) is planned for Phases 04/05.

**Sequencing notes:** Depends on Fase 01 — Configuração Base do Projeto and Fase 02 — Cadastro, Login e Gerenciamento de Conta.

**Neighbors (for boundary detection only):**

- **Phase 02:** Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha.
- **Phase 04:** Edição das informações do vídeo, fluxo de rascunho e publicação, painel de administração do canal e página pública.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | pending | — | — |
| phase-03-videos/TD-02 | phase | Backend | Object Storage Client and Key Layout | pending | — | — |
| phase-03-videos/TD-03 | phase | Cross-layer | Large File Upload Protocol (up to 10GB) | pending | — | — |
| phase-03-videos/TD-04 | phase | Cross-layer | Video Status Lifecycle and Failure Handling | pending | — | — |
| phase-03-videos/TD-05 | phase | Backend | Processing Trigger | pending | — | — |
| phase-03-videos/TD-06 | phase | Backend | Video Worker Runtime | pending | — | — |
| phase-03-videos/TD-07 | phase | Backend | FFmpeg Integration and Source Access | pending | — | — |
| phase-03-videos/TD-08 | phase | Backend | Thumbnail Frame Selection | pending | — | — |
| phase-03-videos/TD-09 | phase | Cross-layer | Unique Video URL Identifier | pending | — | — |
| phase-03-videos/TD-10 | phase | Cross-layer | Video Delivery for Streaming and Download | pending | — | — |
| phase-03-videos/TD-11 | phase | Cross-layer | Access Policy for Streaming and Download in Phase 03 | pending | — | — |
| phase-03-videos/TD-12 | phase | Backend | Test Strategy for Object Storage, Queue and Worker | pending | — | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-02, phase-03-videos/TD-12 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-06, phase-03-videos/TD-12 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-03 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-03, phase-03-videos/TD-04 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-12 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-12 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-09 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-10, phase-03-videos/TD-11 |
| Download do vídeo pelo usuário | phase-03-videos/TD-10, phase-03-videos/TD-11 |

## Decisions Detail

_No decided TDs yet._

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** @nestjs/config — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS.
**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Joi — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Env config is validated once at startup, DTOs are validated per-request.
**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Namespaced/grouped with registerAs — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability.
**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Shared registerAs factory — `data-source.ts` imports the factory, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.
**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. OWASP minimum: 19MiB memory, 2 iterations.
**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** @nestjs/passport — The plugin architecture costs little and future phases may add social login.
**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards with `@nestjs/jwt` only were preferred to keep the dependency surface smaller.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Refresh Token Rotation — Strongest security model with automatic theft detection; PostgreSQL is already in the stack, so no new infrastructure needed.
**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Random Opaque Tokens in DB — Revocable tokens for confirmation/reset, decoupled from the JWT auth system.
**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** @nestjs-modules/mailer — Best NestJS integration with minimal boilerplate; SMTP with Mailpit for local development.
**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** class-validator + class-transformer — class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI).
**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Custom Domain Exception Filter — Machine-readable error codes that the Next.js frontend can switch on; a simple `{ statusCode, error, message }` format with domain codes.
**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** @nestjs/throttler — Native NestJS integration; rate limiting scoped to `AuthModule` via module-level `APP_GUARD`; in-memory storage is sufficient for a single instance.
**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Opaque — Since DB lookup is mandatory (TD-03), JWT signature adds no security value.
**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`).
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** `[a-z0-9_]` allowlist with `user_<random>` fallback — URL-safe, predictable channel handles with no extra dependencies.
**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Custom BFF cookie-based session — the strict-BFF model nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match.
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** `iron-session` encrypted container — single httpOnly encrypted cookie carrying access/refresh tokens and minimal user metadata.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** Transparent BFF refresh on upstream 401 with per-request single-flight.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** `react-hook-form` + `@hookform/resolvers/zod` — decoupled from the submission pathway and aligned with shadcn's form primitive.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Route Handler POST + client `fetch` — keeps every mutation visible under `app/api/**` (strict BFF).
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Server-rendered session + React Context Provider in the RSC layout — no first-render flicker, no extra BFF endpoint.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** RSC processes email-link tokens server-side; Client form below for reset's input.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` — preserves `class-validator` (phase-02-auth/TD-06); the CLI plugin with `classValidatorShim: true` infers schemas from existing decorators, keeping boilerplate low.
**Libraries:** @nestjs/swagger

### openapi-docs-nestjs/TD-02

**Recommendation:** Ambos (runtime UI + `openapi.json` exportado) — the marginal cost is one npm script and it gives a correct foundation for frontend codegen without losing the interactive UI used in dev/QA.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Apenas em dev/staging via env flag — aligns with the defensive posture of phase 02; the committed `openapi.json` serves as the consultable spec outside the UI.
**Libraries:** —

### next-frontend-openapi-typing/TD-01

**Recommendation:** `openapi-typescript` + `openapi-fetch` — strict BFF makes a generated SDK valueless on the client; `paths` types are the single contract anchor, also reused by MSW handlers.
**Libraries:** openapi-typescript, openapi-fetch

### next-frontend-openapi-typing/TD-02

**Recommendation:** Committed local copy at `next-frontend/openapi.json` + repo-root sync script — preserves compose-stack independence; drift is eliminated when paired with TD-03's freshness check, which runs the sync script and asserts no diff on `openapi.json` or `types.gen.ts`.
**Libraries:** —

### next-frontend-openapi-typing/TD-03

**Recommendation:** Committed + CI freshness check covering `openapi.json` and `types.gen.ts` — makes contract drift visible in PR diffs and impossible to merge accidentally.
**Libraries:** —

### next-frontend-openapi-typing/TD-04

**Recommendation:** Single `lib/api/contracts.ts` with explicit aliases — one grep target for the shape the BFF exposes; the only file importing `paths` from `types.gen.ts`.
**Libraries:** —

### next-frontend-openapi-typing/TD-05

**Recommendation:** Hand-written MSW handlers typed via `paths` — deterministic fixtures with a single "spec ↔ handler ↔ assertion" type chain.
**Libraries:** —

### next-frontend-config-base/TD-01

**Recommendation:** Zod 4 — type inference matches the FE's strict-TS culture and enables `@t3-oss/env-nextjs`.
**Libraries:** zod

### next-frontend-config-base/TD-02

**Recommendation:** `@t3-oss/env-nextjs` — type-level `NEXT_PUBLIC_` prefix enforcement plus runtime leak detection in a single import path.
**Libraries:** @t3-oss/env-nextjs

### next-frontend-config-base/TD-03

**Recommendation:** Strict BFF — single server-only `API_URL`; Route Handlers are the only NestJS caller, no public exposure of the backend URL.
**Libraries:** —

### next-frontend-msw-foundation/TD-01

**Recommendation:** Per-domain handler modules under `mocks/handlers/<domain>.ts` + barrel — domain ownership tracks the codebase; each phase adds one file plus one barrel line.
**Libraries:** —

### next-frontend-msw-foundation/TD-02

**Recommendation:** Test-only `setupServer` at the foundation; browser worker deferred until a real FE-offline-dev consumer exists.
**Libraries:** —

### next-frontend-msw-foundation/TD-03

**Recommendation:** Hand-written deterministic defaults + opt-in seeded faker for bulk collections only.
**Libraries:** —

### next-frontend-msw-foundation/TD-04

**Recommendation:** Universal handler set loaded into `setupServer` + per-test `server.use(...)` overrides + `onUnhandledRequest: "error"`.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

_(informational-only; plan-validate does NOT fire issues based on unaddressed entries)_

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — reset-password destination screen absent from Figma; delivered by a later phase. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | umbrella bullet deferred to the phase that lands the missing confirmação and reset-password screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

_(from `testing-guide-nestjs-project` § 3 — Feature Implementation Checklist)_

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — no unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Exception Filter | Unit + E2E |
| Queue consumer / processor (`artifacts/future-types.md`) | Unit (mock deps) when it has business logic + Integration (real DB/storage) |
