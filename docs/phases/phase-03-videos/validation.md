---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-14T22:00:16-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T21:58:06-03:00"
issues:
  - id: IC-1
    status: resolved
    summary: "openapi.json changes vs next-frontend deferred: inherited sync duty"
    resolved_by: clarification
  - id: AMB-1
    status: resolved
    summary: "Video title at draft pre-registration: client input or file name"
    resolved_by: phase-03-videos/TD-03
  - id: AMB-2
    status: resolved
    summary: "Which metadata 'extração de duração e metadados' must persist"
    resolved_by: phase-03-videos/TD-07
  - id: AMB-3
    status: resolved
    summary: "'rascunho' in Phase 03 vs Phase 04 draft→publication boundary"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — Message Queue Technology"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — Object Storage Client and Key Layout"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — Large File Upload Protocol (up to 10GB)"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — Video Status Lifecycle and Failure Handling"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — Processing Trigger"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — Video Worker Runtime"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — FFmpeg Integration and Source Access"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — Thumbnail Frame Selection"
    resolved_by: phase-03-videos/TD-08
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — Unique Video URL Identifier"
    resolved_by: phase-03-videos/TD-09
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — Video Delivery for Streaming and Download"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — Access Policy for Streaming and Download"
    resolved_by: phase-03-videos/TD-11
  - id: OQ-12
    status: resolved
    summary: "TD-12 pending — Test Strategy for Object Storage, Queue and Worker"
    resolved_by: phase-03-videos/TD-12
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **IC-1** _(resolved_by clarification)_ — openapi.json changes vs next-frontend deferred: inherited sync duty. User chose (a): this phase runs `scripts/sync-openapi.sh` and regenerates the `next-frontend` OpenAPI types after the backend contract changes, keeping `next-frontend-openapi-typing/TD-02` and `TD-03` free of drift (mechanical change, no UI).
- **AMB-1** _(resolved_by phase-03-videos/TD-03)_ — Video title at draft pre-registration: optional at initiation, defaults to the uploaded file name without its extension.
- **AMB-2** _(resolved_by phase-03-videos/TD-07)_ — Persisted metadata: duration column plus ffprobe's container format, size, bitrate, width, height, video/audio codecs and frame rate in one structured column.
- **AMB-3** _(resolved_by phase-03-videos/TD-04)_ — Phase 03 lifecycle is upload/processing only (`draft → processing → ready | failed`); publication and visibility stay in Phase 04, `ready` is not published.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 decided: A (BullMQ + Redis via `@nestjs/bullmq`).
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 decided: A (AWS SDK v3, single private bucket, per-video prefix, internal + public endpoints).
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 decided: A (Direct-to-storage S3 multipart with presigned part URLs).
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 decided: A (Status enum + guarded transitions + queue retries).
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 decided: A (API enqueues on the complete-upload request).
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 decided: A (Same codebase, separate worker entrypoint and Compose service).
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 decided: A (ffprobe/ffmpeg reading a presigned GET URL).
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 decided: A (Single frame at 10% of the duration).
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 decided: A (Random 11-char base64url id + unique index).
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 decided: A (302 redirect to a short-lived presigned GET URL).
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 decided: A (Owner only in this phase).
- **OQ-12** _(resolved_by phase-03-videos/TD-12)_ — TD-12 decided: A (Real MinIO + Redis + FFmpeg from Compose with per-test isolation).
