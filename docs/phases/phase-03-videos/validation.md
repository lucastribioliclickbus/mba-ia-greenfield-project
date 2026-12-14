---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 16
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-14T16:45:15-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T16:41:39-03:00"
issues:
  - id: IC-1
    status: open
    summary: "openapi.json changes vs next-frontend deferred: inherited sync duty"
  - id: AMB-1
    status: open
    summary: "Video title at draft pre-registration: client input or file name"
  - id: AMB-2
    status: open
    summary: "Which metadata 'extração de duração e metadados' must persist"
  - id: AMB-3
    status: open
    summary: "'rascunho' in Phase 03 vs Phase 04 draft→publication boundary"
  - id: OQ-1
    status: open
    summary: "TD-01 pending — Message Queue Technology"
  - id: OQ-2
    status: open
    summary: "TD-02 pending — Object Storage Client and Key Layout"
  - id: OQ-3
    status: open
    summary: "TD-03 pending — Large File Upload Protocol (up to 10GB)"
  - id: OQ-4
    status: open
    summary: "TD-04 pending — Video Status Lifecycle and Failure Handling"
  - id: OQ-5
    status: open
    summary: "TD-05 pending — Processing Trigger"
  - id: OQ-6
    status: open
    summary: "TD-06 pending — Video Worker Runtime"
  - id: OQ-7
    status: open
    summary: "TD-07 pending — FFmpeg Integration and Source Access"
  - id: OQ-8
    status: open
    summary: "TD-08 pending — Thumbnail Frame Selection"
  - id: OQ-9
    status: open
    summary: "TD-09 pending — Unique Video URL Identifier"
  - id: OQ-10
    status: open
    summary: "TD-10 pending — Video Delivery for Streaming and Download"
  - id: OQ-11
    status: open
    summary: "TD-11 pending — Access Policy for Streaming and Download"
  - id: OQ-12
    status: open
    summary: "TD-12 pending — Test Strategy for Object Storage, Queue and Worker"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

- **IC-1** — Scope lists `next-frontend/` as **Deferred subproject**, but the inherited `next-frontend-openapi-typing/TD-02` ("committed local copy at `next-frontend/openapi.json` + repo-root sync script") and `next-frontend-openapi-typing/TD-03` ("freshness check covering `openapi.json` and `types.gen.ts`") make every backend contract change a sync duty, and this phase adds HTTP endpoints that change `nestjs-project/openapi.json` (`openapi-docs-nestjs/TD-02`). Explicit choice: (a) run `scripts/sync-openapi.sh` and regenerate `next-frontend` types in this phase (mechanical, no UI change), keeping the inherited freshness contract; (b) keep `next-frontend/` untouched and record the drift as a known, deferred sync for the phase that brings the video UI.

### Ambiguities

- **AMB-1** — "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload" does not say where the draft's title comes from; editing title/description/category is a Phase 04 capability ("Edição das informações do vídeo"). Explicit choice: (a) title is required in the upload-initiation request; (b) title is optional at initiation and defaults to the uploaded file name without extension.
- **AMB-2** — "Processamento automático do vídeo após upload (extração de duração e metadados)" does not list which metadata must be persisted. Explicit choice: (a) duration in its own column plus the technical metadata from ffprobe (container format, size, bitrate, width, height, video/audio codecs, frame rate) in one structured column; (b) duration only, metadata kept out of the database.
- **AMB-3** — "rascunho" appears in Phase 03 ("Pré-cadastro … como rascunho") and in the neighbor Phase 04 ("Fluxo de rascunho → publicação"); the boundary does not say whether a processed (`ready`) video is considered published. Explicit choice: (a) Phase 03's lifecycle is upload/processing only (`draft → processing → ready | failed`) and publication/visibility stays entirely in Phase 04 as a separate concern; (b) Phase 03 treats `ready` as published.

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

- **OQ-1** — TD-01 pending — Message Queue Technology. Resolution: fill the **Decision:** field of TD-01 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-2** — TD-02 pending — Object Storage Client and Key Layout. Resolution: fill the **Decision:** field of TD-02 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-3** — TD-03 pending — Large File Upload Protocol (up to 10GB). Resolution: fill the **Decision:** field of TD-03 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-4** — TD-04 pending — Video Status Lifecycle and Failure Handling. Resolution: fill the **Decision:** field of TD-04 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-5** — TD-05 pending — Processing Trigger. Resolution: fill the **Decision:** field of TD-05 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-6** — TD-06 pending — Video Worker Runtime. Resolution: fill the **Decision:** field of TD-06 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-7** — TD-07 pending — FFmpeg Integration and Source Access. Resolution: fill the **Decision:** field of TD-07 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-8** — TD-08 pending — Thumbnail Frame Selection. Resolution: fill the **Decision:** field of TD-08 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-9** — TD-09 pending — Unique Video URL Identifier. Resolution: fill the **Decision:** field of TD-09 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-10** — TD-10 pending — Video Delivery for Streaming and Download. Resolution: fill the **Decision:** field of TD-10 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-11** — TD-11 pending — Access Policy for Streaming and Download in Phase 03. Resolution: fill the **Decision:** field of TD-11 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.
- **OQ-12** — TD-12 pending — Test Strategy for Object Storage, Queue and Worker. Resolution: fill the **Decision:** field of TD-12 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate phase-03-videos.

### UI Coverage Gaps

_None._

## Resolved Issues

_No issues resolved yet._
