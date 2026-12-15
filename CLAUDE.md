# CLAUDE.md

## Project Overview

StreamTube — a video sharing platform (YouTube-like). Users can upload, manage, and publish videos. Anonymous users can watch freely; social features (comments, subscriptions, likes) require authentication.

More info in the project overview: [docs/project-plan.md](docs/project-plan.md)

## Repository Structure

This is a monorepo with two main areas:

- `nestjs-project/` — Backend API (NestJS 11, TypeScript, Express) and the video worker. Modules: `auth`, `users`, `channels`, `mail`, `videos`, `storage`, `video-processing`.
- `docs/` — Project documentation, architecture diagrams, and planning.
- `next-frontend/` — Frontend (Next.js 16, BFF model). Covers the Phase 02 auth screens; it has no video screens yet.

## Architecture (C4 Container Diagram)

See `docs/diagrams/software-arch.mermaid` for the full diagram. Key containers:

- **Frontend** (Next.js) → calls API via REST, uploads video parts and streams straight from Object Storage through presigned URLs
- **API** (Nest.js) → business rules, auth, reads/writes DB, signs storage URLs and controls multipart uploads, publishes jobs to queue, sends emails
- **Video Worker** (Nest.js application context + FFmpeg, Compose service `video-worker`) → consumes jobs from queue, extracts duration/metadata and thumbnail, updates DB and storage
- **Database** (PostgreSQL) → users, channels, videos
- **Object Storage** (MinIO locally, S3 in production) → video files and thumbnails
- **Message Queue** (BullMQ on Redis) → video processing job queue
- **Email Service** (SMTP) → account confirmation and password recovery

## Docker Networking

This project runs entirely in Docker containers. When configuring connections between services (database, cache, queue, etc.), **always use the Docker Compose service name** as the host — never `localhost` or `127.0.0.1`.

Inside a container, `localhost` refers to the container itself, not the host machine or other containers. Services communicate through the Docker Compose network using their service names (e.g., `db`, `nestjs-api`).

- **Correct:** `DB_HOST=db` (the Compose service name)
- **Wrong:** `DB_HOST=localhost`

This applies to all environment variables, configuration files, and code that references service hosts.

The one browser-facing exception is `S3_PUBLIC_ENDPOINT` (`http://localhost:9000` in development): it is never used to connect between containers, only to sign the URLs the API hands to clients, because a presigned URL is valid only for the host it was signed for. Server-side storage calls use `S3_ENDPOINT=http://minio:9000`. Tests that run inside a container execute those public URLs with `nestjs-project/src/test/presigned-request.ts`, which connects to `minio:9000` and keeps the signed `Host` header.

## Videos (Phase 03)

Plan and decisions: `docs/phases/phase-03-videos/` and `docs/decisions/technical-decisions-phase-03-videos.md`.

**Upload (10GB, no bytes through the API).** `POST /videos` pre-registers the video as `draft` in the caller's channel and opens an S3 multipart upload; the client asks `POST /videos/{slug}/upload/part-urls` for presigned part URLs, `PUT`s each part straight to storage, can resume with `GET /videos/{slug}/upload` (parts already stored), and finishes with `POST /videos/{slug}/upload/complete`, which checks parts and total size, completes the multipart, moves the video to `processing` and enqueues it. `DELETE /videos/{slug}/upload` cancels. Limits: `VIDEO_MAX_UPLOAD_BYTES` (10 GiB) and `VIDEO_UPLOAD_PART_SIZE_BYTES` (64 MiB).

**Status lifecycle.** `videos.status`: `draft → processing → ready | failed`, changed only by conditional updates in `VideosRepository` (`UPDATE … WHERE status = expected`). `failed` carries `failure_reason`: `INVALID_MEDIA` (no retry) or `PROCESSING_FAILED` (3 attempts with exponential backoff exhausted). Publication and visibility are Phase 04 — `ready` is not published.

**Queue and worker.** BullMQ queue `video-processing`, job `process-video` with `{ videoId }` and `jobId = videoId` (dedup). Producer: `VideoProcessingQueue` in the API. Consumer: `VideoProcessingProcessor` in the `video-worker` service (`src/worker.ts`, `WorkerModule`), which runs `ffprobe`/`ffmpeg` over a presigned GET URL (range reads, no full download), stores the thumbnail (frame at 10% of the duration) and marks the video `ready`.

**Storage.** One private bucket (`S3_BUCKET`): `videos/{id}/source` and `videos/{id}/thumbnail.jpg`. Client: `StorageService` (`@aws-sdk/client-s3`).

**Unique URL, streaming and download.** Each video has an 11-character base64url `slug` (unique index). `GET /videos/{slug}` returns the video and its status; `GET /videos/{slug}/stream`, `/download` and `/thumbnail` answer `302` to a short-lived presigned URL, and the storage serves `Range` requests with `206 Partial Content`. In this phase every `/videos` endpoint is owner-only: other users get `404 VIDEO_NOT_FOUND`.

## Working Principles

- **Single Responsibility:** each module, service, and function should have a clear, focused responsibility. Re-evaluate adherence at every step — when a module starts owning logic or entities that are not its own (e.g., a service creating an entity from another domain), extract it immediately into the proper module instead of deferring to a later corrective task.
- **Type Safety:** Strict TypeScript usage across all layers.
- **Testing:** Strong emphasis on pyramid testing at all levels to ensure reliability and maintainability.
- **Code Quality:** Use ESLint and Prettier for consistent code style. Code reviews should focus on readability, maintainability, and adherence to best practices.
- **Documentation:** Comprehensive docs for architecture, setup, and troubleshooting in `docs/`.

## Definition of Done (Technical)

A change is only considered complete when **all** of the following pass:

1. The relevant test suite passes (unit + integration + e2e affected by the change).
2. The full test suite passes before finishing the task.
3. TypeScript compiles cleanly: `npx tsc --noEmit` exits with code 0. Compilation errors must never be left as debt for future tasks.
4. Lint passes: `npm run lint`.

If any of these fails, the task is not done — fix the underlying issue before declaring completion.


## Git Conventions

- **Main branch:** `main` — never commit directly to it
- Branches: `feature/*`, `bugfix/*`, `hotfix/*`, `docs/*`
- **Commits:** short, descriptive messages focused on the "why" of the change
- **Workflow:** Git Flow conventions. Two long-lived branches:
  - `main` — stable, production-ready code 
  - `dev` — integration branch; all feature/bugfix/hotfix branches start from `dev` and merge back into `dev`
  - When `dev` is stable, it is merged into `main`

## Testing Policy

Every change must be tested. During development, run only the tests related to the modified code. Before finishing, always run the full test suite to ensure nothing is broken.

## Scope Limits

- Work on **one feature, fix, or refactoring at a time** — do not mix scopes
- Do not include cosmetic changes (formatting, renaming) alongside functional changes
- If something out of scope comes up during work, note it as a separate task instead of acting on it
- Focus on the defined scope for each task to ensure clarity and maintainability of the codebase.
- If you identify a necessary change that is out of scope, create a new issue or task for it instead of including it in the current work.

## Agent Skill Usage

When working on any task (planning, implementing, debugging, refactoring, 
reviewing, etc.), decompose the request into its underlying subtasks and 
concerns, then identify which available skills match any of them and activate 
those skills.

## Library Documentation Lookup

Before implementing any feature, you MUST use the **context7** MCP tool to look up the relevant library APIs and official documentation.

Always:

- Check the installed library version in the project manifest
- Retrieve the corresponding documentation using context7
- Cross-reference APIs to avoid deprecated or incompatible patterns
- Follow the official documentation over training data

Skip documentation lookup only for trivial operations such as:

- Variable declarations
- Basic control flow
- Simple CRUD using established project patterns

If a library is involved and there is uncertainty, documentation lookup is mandatory.
If the documentation returned does not match the installed version, flag the discrepancy before proceeding.