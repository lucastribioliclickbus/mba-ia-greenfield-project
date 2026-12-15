---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-14
scope_description: "Backend foundation for video upload and processing: message queue technology, object storage usage (S3/MinIO), direct-to-storage upload of files up to 10GB, video status lifecycle and processing trigger, video worker runtime, FFmpeg integration and thumbnail policy, unique video URL, streaming/download delivery and its access policy, and the test strategy for the new infrastructure."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives the `videos` module (entity, migration, HTTP endpoints), the object storage and queue integrations, the video worker entrypoint and the new Compose services (object storage, queue broker, worker). Every TD below covers it.
- `next-frontend/` — no open decision in this document: Phase 03 has no screen among its capabilities and the challenge keeps the video UI out of this phase (upload screen and player arrive in Phases 04/05). The `Cross-layer` TDs (TD-03, TD-04, TD-09, TD-10, TD-11) fix the HTTP contract the frontend BFF will consume later.

Already decided and **not reopened** here: object storage is S3-compatible (MinIO locally, S3 in production — project plan and challenge statement); error envelope `{ statusCode, error, message }` (`phase-02-auth/TD-07`); global JWT guard with `@Public()` opt-out (`phase-02-auth/TD-02`); class-validator DTOs (`phase-02-auth/TD-06`); config via `registerAs` + Joi (`phase-01-configuracao-base/TD-01..TD-04`); OpenAPI via `@nestjs/swagger` with a committed `openapi.json` (`openapi-docs-nestjs/TD-01..TD-02`).

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The project plan and the architecture diagram leave the queue as "TBD". Video processing (ffprobe + thumbnail) is slow and CPU-bound, so the API must hand it to a background consumer. The queue must support retries with backoff, deduplication (the same video must not be processed twice in parallel), run as a real service in Docker Compose, and integrate with NestJS 11.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Redis-backed job queue. Producer is an injectable `Queue`; consumer is a `@Processor` class extending `WorkerHost`. Official NestJS integration.
- **Pros:** Built-in `attempts` + exponential `backoff`, `UnrecoverableError` to fail fast without retries, `jobId` deduplication, concurrency per worker, job state inspection (useful in tests). Redis 7 is a ~10MB container. Same TypeScript stack on both sides.
- **Cons:** Adds Redis as new infrastructure. Redis persistence must be configured (AOF) if jobs must survive a broker restart. Node-centric (fine for this stack).

### Option B: RabbitMQ (AMQP)
- Classic message broker; NestJS integration via `@nestjs/microservices` (RMQ transport) or `@golevelup/nestjs-rabbitmq`.
- **Pros:** Protocol-level standard, language-agnostic consumers, strong delivery guarantees (acks, durable queues), dead-letter exchanges.
- **Cons:** Retries with backoff need manual DLX/TTL topology; no job-state API. Heavier container and more moving parts. NestJS microservices transport is message-oriented, not job-oriented — progress/attempt tracking would be hand-written.

### Option C: pg-boss (PostgreSQL-backed queue)
- Job queue stored in PostgreSQL tables using `SKIP LOCKED`.
- **Pros:** No new infrastructure — reuses the existing `db` service. Transactional enqueue (job and video row in the same transaction).
- **Cons:** Queue load competes with the application database. No official NestJS module. The challenge explicitly expects a queue service running in Compose; a queue living inside Postgres weakens that separation.

**Recommendation:** **BullMQ + Redis** — It covers the processing needs out of the box (retries with exponential backoff, fail-fast for corrupt media, `jobId = videoId` deduplication) through the official `@nestjs/bullmq` module, keeps queue load off PostgreSQL and adds only a small Redis container to Compose. RabbitMQ would require hand-building retry topology for a single job type.

**Decision:** A (BullMQ + Redis via `@nestjs/bullmq`)
**Libraries:** bullmq, @nestjs/bullmq

---

## TD-02: Object Storage Client and Key Layout

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** Storage itself is decided (S3 API: MinIO in development, S3 in production). Open points: which client library the API and the worker use, how buckets/keys are organized for source videos and thumbnails, and how presigned URLs stay reachable by a browser while the services talk to storage through the Compose network (`minio:9000` inside containers, `localhost:9000` on the host). Environment constraint found during research: MinIO no longer publishes its community Docker images (`minio/minio` and `minio/mc` return 404 on Docker Hub; `quay.io/minio/*` requires login), so Compose uses the maintained `cgr.dev/chainguard/minio` and `cgr.dev/chainguard/minio-client` images — same MinIO server and `mc` binaries, distroless (no shell).

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`), single private bucket, per-video prefix
- One private bucket; keys derived from the video id: `videos/{videoId}/source` and `videos/{videoId}/thumbnail.jpg`. Two endpoint settings: an internal endpoint for server-side calls and a public endpoint used only to presign URLs handed to clients (`forcePathStyle: true` for MinIO).
- **Pros:** Same code works against MinIO and AWS S3. Full multipart and presign support. Keys never contain user-supplied names (no path traversal, no collisions). One bucket = one lifecycle/CORS policy.
- **Cons:** Modular SDK adds a few packages. Two endpoint settings must be kept consistent in `.env`, Joi schema and Compose.

### Option B: `minio` JS client, single bucket
- MinIO's own SDK (`minio` npm) for both MinIO and S3.
- **Pros:** Compact API (`presignedPutObject`, `presignedGetObject`), smaller install.
- **Cons:** Presigning individual multipart parts is not a first-class API; production would run against S3 with a third-party client. Less documentation for S3-specific features.

### Option C: AWS SDK v3 with two buckets (`videos`, `thumbnails`)
- Same SDK, separate buckets per artifact type.
- **Pros:** Different policies per bucket (e.g., thumbnails cacheable/public later).
- **Cons:** Two buckets to provision and configure for every environment; per-video cleanup touches two places. The policy split is not needed in this phase (no public assets yet).

**Recommendation:** **Option A** — The AWS SDK v3 is the reference client for the S3 API that production will use and it presigns `UploadPart`, `GetObject` and `PutObject` directly; a single private bucket with keys derived from the video id keeps ownership and cleanup trivial. The internal/public endpoint split is what makes presigned URLs valid for the browser while the API and worker use the Compose service name.

**Decision:** A (AWS SDK v3, single private bucket with per-video prefix, internal + public endpoints)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

---

## TD-03: Large File Upload Protocol (up to 10GB)

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** Files up to 10GB must be uploaded without blocking the API, and the project plan's "Pontos de Atenção" asks the upload to resume after a connection failure. A single presigned `PUT` is not an option: S3 caps a single PUT at 5GB. The handshake sequence lives on both sides (frontend uploader and backend endpoints), so this is decided once for both.

**Options:**

### Option A: Direct-to-storage S3 multipart with presigned part URLs
- `POST /videos` creates the draft video and the multipart upload; the client asks for presigned URLs for part numbers, `PUT`s each part straight to storage, and calls a complete endpoint. The API never touches the bytes. Resuming = list the parts already stored and upload only the missing ones.
- **Pros:** Zero video bytes through the API (no event-loop or memory pressure). Parallel parts. Resumable by design (`ListParts`). Works identically on MinIO and S3. Pre-registration of the draft happens naturally at initiation.
- **Cons:** More endpoints (initiate, sign parts, upload status, complete, abort). Presigned part URLs cannot enforce part size, so the real size must be verified at completion. Abandoned uploads need cleanup (abort endpoint + storage lifecycle rule).

### Option B: tus resumable protocol
- A tus server (`@tus/server` with `@tus/s3-store`, or the `tusd` container) receives `PATCH` chunks and forwards them to S3.
- **Pros:** Open standard with mature clients (tus-js-client, Uppy); byte-offset resumption.
- **Cons:** Every byte passes through the tus server — if embedded in the API it is exactly the load the capability forbids; as a separate `tusd` service it is one more container plus hooks to create the draft video and trigger processing.

### Option C: Streaming `multipart/form-data` through the API
- The API streams the request body (busboy) into an S3 managed upload.
- **Pros:** Simplest client (single form POST). No presigned URLs.
- **Cons:** The API holds a connection for the whole 10GB transfer and proxies every byte; no resumption; long requests are fragile behind proxies.

**Recommendation:** **Option A** — It is the only option where the API never carries video bytes, and S3 multipart already provides resumption and parallelism that tus would add with an extra hop. Limits to enforce: declared size ≤ 10 GiB (10737418240 bytes) and a `video/*` content type at initiation; a server-defined part size (64 MiB → at most 160 parts for 10 GiB, inside the S3 5 MiB–5 GiB part range and 10,000-part cap); part URLs signed on demand with a short TTL; at completion the stored object size is checked against the declared size.

**Decision:** A (Direct-to-storage S3 multipart with presigned part URLs) — the draft title is optional at initiation and defaults to the uploaded file name without its extension (resolves AMB-1).

---

## TD-04: Video Status Lifecycle and Failure Handling

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** A video goes through upload, processing and a final outcome, and the API, the worker and (later) the frontend read that state. The challenge asks for draft → processing → ready/error and a defined behaviour on processing failure. Concurrent or repeated events (double "complete", job retries) must not corrupt the state.

**Options:**

### Option A: Single `status` enum column with guarded transitions + queue retries
- `status` ∈ `draft | processing | ready | failed`. Transitions are conditional updates (`UPDATE ... WHERE id = :id AND status = :expected`). Transient processing errors are retried by the queue (3 attempts, exponential backoff); invalid media fails fast; after the last attempt the video becomes `failed` with a `failure_reason`.
- **Pros:** One column answers "where is this video?"; conditional updates make transitions idempotent and race-safe without locks; failure reason is visible to the owner.
- **Cons:** No history of past transitions (only current state + timestamps).

### Option B: Status column + `video_status_history` audit table
- Same as A, plus an append-only row per transition.
- **Pros:** Full audit trail for debugging.
- **Cons:** Second table and write per transition with no consumer in this phase.

### Option C: State machine library (e.g., XState)
- Transitions declared as a machine and interpreted at runtime.
- **Pros:** Explicit, visualizable transition graph.
- **Cons:** New dependency and abstraction for four states and four transitions; persistence and concurrency still have to be solved in SQL.

**Recommendation:** **Option A** — Four states with a handful of transitions are expressed safely by conditional updates, and BullMQ's attempts/backoff plus `UnrecoverableError` give the failure policy for free. An audit table can be added if a later phase needs history.

**Decision:** A (Single `status` enum column with guarded transitions + queue retries) — this lifecycle covers upload and processing only (`draft → processing → ready | failed`); publication and visibility stay in Phase 04 as a separate concern, so `ready` does not mean published (resolves AMB-3).

---

## TD-05: Processing Trigger

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Something must detect that the upload is finished and start processing. Depends on TD-01 (queue) and TD-03 (upload protocol).

**Options:**

### Option A: API enqueues on the complete-upload request
- The complete endpoint finishes the multipart upload, moves the video to `processing` and adds a job `{ videoId }` with `jobId = videoId`.
- **Pros:** Single orchestrator (the API); deterministic and testable; identical on MinIO and S3; deduplication by `jobId` makes a retried "complete" safe.
- **Cons:** If the client never calls complete, nothing is processed (mitigated by the abandoned-upload cleanup from TD-03).

### Option B: Storage event notifications
- MinIO bucket notification (or S3 → SQS/EventBridge) publishes "object created" events consumed by the worker.
- **Pros:** Processing starts even if the client crashes after the last part.
- **Cons:** Event wiring differs between MinIO and S3; multipart completion still has to be called by someone; extra broker configuration in Compose.

### Option C: Worker polls the database
- The worker periodically looks for videos waiting to be processed.
- **Pros:** No producer code.
- **Cons:** Latency and constant DB load; makes the queue (TD-01) pointless.

**Recommendation:** **Option A** — The API already owns the multipart handshake, so completing it and enqueueing in the same request keeps one orchestrator and works the same on every S3 implementation.

**Decision:** A (API enqueues on the complete-upload request)

---

## TD-06: Video Worker Runtime

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The architecture diagram has a dedicated Video Worker container. The worker needs the `Video` entity, the database/storage/queue configuration and FFmpeg binaries; it must not compete for CPU with the HTTP API.

**Options:**

### Option A: Same NestJS codebase, separate entrypoint and Compose service
- `src/worker.ts` bootstraps `NestFactory.createApplicationContext(WorkerModule)` (no HTTP server). Compose runs it as a `video-worker` service built from an image that includes FFmpeg.
- **Pros:** Reuses entity, config namespaces and Joi validation with zero duplication. Separate process/container, scaled independently. Processor is testable with the existing Jest setup.
- **Cons:** API and worker share one `package.json` (the worker image carries API dependencies too).

### Option B: Separate subproject (`video-worker/`)
- Independent Node project with its own manifest and Dockerfile.
- **Pros:** Smallest worker image; independent release cycle.
- **Cons:** Entity, config and queue contract duplicated across two projects (or a shared package that the monorepo does not have yet).

### Option C: Processor inside the API process
- Register the `@Processor` in the API's `AppModule`.
- **Pros:** No extra container.
- **Cons:** FFmpeg work steals CPU from HTTP requests — exactly what the phase forbids; contradicts the architecture diagram.

**Recommendation:** **Option A** — A second entrypoint in the same project gives a real, separately scaled worker container while reusing the entity, config and queue contract already in `nestjs-project/`; a separate subproject would duplicate them for no benefit at this stage.

**Decision:** A (Same NestJS codebase, separate `src/worker.ts` entrypoint and `video-worker` Compose service)

---

## TD-07: FFmpeg Integration and Source Access

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker extracts duration/metadata (ffprobe) and a frame (ffmpeg) from objects up to 10GB stored in the bucket. How FFmpeg is invoked and how it reaches the bytes drives memory, disk and time per job.

**Options:**

### Option A: Spawn `ffprobe`/`ffmpeg` binaries reading a presigned GET URL
- `child_process.execFile` with argument arrays (no shell); `ffprobe -print_format json -show_format -show_streams <url>`; FFmpeg's HTTP input issues range requests, so only the container header and the frames around the seek point are read.
- **Pros:** No full download of 10GB; no temp disk; no wrapper dependency; JSON output parsed with types.
- **Cons:** Needs FFmpeg installed in the image; presigned URL must outlive the job (short TTL refreshed per attempt).

### Option B: Download the object to a temp volume, then run the binaries on the file
- Stream `GetObject` to disk, process locally, delete.
- **Pros:** Works for formats whose index sits at the end of the file without extra range requests.
- **Cons:** Up to 10GB of disk and transfer per job before any work starts.

### Option C: `fluent-ffmpeg` wrapper
- Fluent API over the same binaries.
- **Pros:** Familiar API, many examples.
- **Cons:** The package is deprecated and its repository archived (no maintenance); adds an abstraction over two commands.

**Recommendation:** **Option A** — Range reads through a presigned URL keep per-job cost independent of file size (no 10GB download), and calling the two binaries directly avoids depending on a deprecated wrapper.

**Decision:** A (Spawn `ffprobe`/`ffmpeg` reading a presigned GET URL) — persisted metadata: duration in its own column plus ffprobe's container format, size, bitrate, width, height, video/audio codecs and frame rate in one structured column (resolves AMB-2).
**Libraries:** ffmpeg

---

## TD-08: Thumbnail Frame Selection

**Scope:** Backend

**Capability:** Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The thumbnail must come from a frame of the video. Frame choice affects quality (black intros, fades) and cost (seeking vs decoding many frames). Depends on TD-07.

**Options:**

### Option A: Single frame at 10% of the duration
- Input seek (`-ss` before `-i`) to `duration × 0.1`, `-frames:v 1`, scaled to at most 1280px wide, JPEG.
- **Pros:** One seek, one decoded frame — constant cost; skips most intros/black openings.
- **Cons:** May still land on a transition frame.

### Option B: Fixed offset (e.g., 1 second)
- Same command with a constant timestamp.
- **Pros:** Simplest.
- **Cons:** Often hits fade-ins/black frames; meaningless for very long videos.

### Option C: FFmpeg `thumbnail` filter
- Decode a batch of frames and let the filter pick the most representative one.
- **Pros:** Better visual pick.
- **Cons:** Decodes N frames (slower, more bandwidth through range reads); output less predictable for tests.

**Recommendation:** **Option A** — A relative seek gives a representative frame at constant cost and a deterministic result; very short videos fall back to the first frame. Output stored as `videos/{videoId}/thumbnail.jpg` (TD-02).

**Decision:** A (Single frame at 10% of the duration)

---

## TD-09: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a short public identifier for its URL (e.g., `/watch/{id}`) that never collides with another video ("Pontos de Atenção": short and unique). The frontend builds routes with it; the backend resolves it.

**Options:**

### Option A: Random 11-character base64url id from `crypto.randomBytes`
- 8 random bytes → 11 URL-safe chars (YouTube-like), stored in a `slug` column with a unique index; regenerate on the (astronomically rare) unique violation.
- **Pros:** Short, opaque, not enumerable; no dependency (Node `crypto`); the unique index is the hard guarantee of no conflict.
- **Cons:** Needs a retry path on collision (trivial).

### Option B: `nanoid`
- Library generating random ids with a custom alphabet/length.
- **Pros:** Well-known API.
- **Cons:** Extra dependency for a one-liner `crypto` already provides; recent major versions are ESM-only, awkward in this CommonJS build.

### Option C: Expose the UUID primary key
- Use `id` (uuid) in the URL.
- **Pros:** No extra column.
- **Cons:** 36-character URLs; couples the public URL to the internal key.

### Option D: Sqids/hashids from a sequence
- Encode a numeric sequence into a short string.
- **Pros:** Very short.
- **Cons:** Reversible/enumerable (reveals volume and order); needs a numeric sequence beside the uuid PK.

**Recommendation:** **Option A** — 64 random bits encoded in 11 base64url characters are short and non-enumerable, and the unique index plus retry turns "practically unique" into "guaranteed unique" without any new dependency.

**Decision:** A (Random 11-character base64url id from `crypto.randomBytes` + unique index)

---

## TD-10: Video Delivery for Streaming and Download

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Playback must start without downloading the whole file (HTTP `Range` → `206 Partial Content`), and the user must be able to download the original file. The architecture diagram says the frontend streams from Object Storage. The frontend uses a BFF (`next-frontend-config-base/TD-03`), so the browser reaches the API only through it.

**Options:**

### Option A: API authorizes, then redirects (302) to a short-lived presigned GET URL
- `GET /videos/{slug}/stream` → 302 to a presigned URL with the video content type; `GET /videos/{slug}/download` → 302 to a presigned URL with `response-content-disposition=attachment`. Storage answers `Range` requests natively with 206.
- **Pros:** API does no byte transfer; seeking, partial content and resumable downloads come from S3/MinIO; same model in production (S3/CDN).
- **Cons:** URLs are bearer-like until they expire (short TTL); the BFF must forward the 302 instead of following it.

### Option B: API proxies the bytes honouring `Range`
- The API parses `Range`, calls `GetObject` with that range and pipes the stream with 206 headers.
- **Pros:** Storage never exposed to clients; full control of headers.
- **Cons:** Every byte of every view goes through the API — the load profile the phase tries to avoid; Range edge cases re-implemented by hand.

### Option C: Adaptive streaming (HLS/DASH)
- Transcode into segments + playlists and serve the manifest.
- **Pros:** Adaptive bitrate, best playback experience.
- **Cons:** Requires transcoding (not a Phase 03 capability), multiplies storage and processing time.

**Recommendation:** **Option A** — Storage already implements byte ranges and 206 correctly, so the API only authorizes and signs; streaming and download differ by one response header. HLS can come later as a separate capability.

**Decision:** A (302 redirect to a short-lived presigned GET URL)

---

## TD-11: Access Policy for Streaming and Download in Phase 03

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Publication (draft → published, public/unlisted visibility) is a Phase 04 capability and anonymous viewing is a Phase 05 capability. Phase 03 must decide who may stream/download a video before those rules exist. Depends on TD-10.

**Options:**

### Option A: Owner only (authenticated channel owner) in this phase
- Stream/download require a valid access token whose user owns the video's channel; anyone else gets 404.
- **Pros:** Never leaks unpublished uploads; Phases 04/05 widen the rule explicitly when visibility exists.
- **Cons:** No anonymous playback until Phase 05.

### Option B: Anyone with the unique URL, once `ready`
- Anonymous access by slug for `ready` videos.
- **Pros:** Exercises the unique URL as a share link right away.
- **Cons:** Publishes every processed upload before the publication flow exists — Phase 04's draft/publish rules would have to revoke access already granted.

### Option C: Any authenticated user
- Any logged-in user may stream/download any `ready` video.
- **Pros:** Middle ground for testing with several accounts.
- **Cons:** Same leak as B for logged-in users, with no product rule backing it.

**Recommendation:** **Option A** — Until publication and visibility exist, the only safe audience is the owner; returning 404 (not 403) to others also avoids confirming that a slug exists.

**Decision:** A (Owner only in this phase)

---

## TD-12: Test Strategy for Object Storage, Queue and Worker

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The `testing-guide-nestjs-project` skill sets a default of "local filesystem" for object storage in tests and "real broker in Docker" for queues. The presigned multipart protocol (TD-03) and the presigned delivery (TD-10) do not exist on a local filesystem, and the challenge asks to exercise the real Compose infrastructure instead of mocks.

**Options:**

### Option A: Real MinIO + Redis + FFmpeg from Compose, with per-test isolation
- Integration and E2E tests use the Compose services: unique object keys per test with cleanup, a test-only queue prefix where the running worker must not consume jobs, fixture videos generated on the fly with FFmpeg's `lavfi` test sources (no binary fixtures in git).
- **Pros:** Exercises signatures, multipart, Range/206 and real FFmpeg output; matches the challenge; no adapter written only for tests.
- **Cons:** Tests need the Compose stack up (already true for PostgreSQL/Mailpit); FFmpeg must be present in the image that runs Jest; the testing guide must be updated.

### Option B: Testing-guide default — local filesystem adapter for storage
- A `StorageService` interface with a local-disk implementation used in tests.
- **Pros:** No MinIO needed in tests.
- **Cons:** Cannot test presigned multipart, presigned GET or Range behaviour — the core of the phase would be untested; a test-only adapter to maintain.

### Option C: Testcontainers per suite
- Each suite starts its own MinIO/Redis container.
- **Pros:** Full isolation.
- **Cons:** Docker-in-Docker from inside the `nestjs-api` container; slower; diverges from the project's "tests run against the Compose services" convention.

**Recommendation:** **Option A** — The phase's behaviour lives in the S3 protocol and in FFmpeg, so only the real services prove it; the Compose stack already hosts the test database and mail server. The testing guide's storage section is updated to record the new default.

**Decision:** A (Real MinIO + Redis + FFmpeg from Compose with per-test isolation)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Backend | Message Queue Technology | BullMQ + Redis (`@nestjs/bullmq`) | A (BullMQ + Redis) |
| TD-02 | Backend | Object Storage Client and Key Layout | AWS SDK v3, single private bucket, per-video prefix, internal/public endpoints | A (AWS SDK v3, single bucket) |
| TD-03 | Cross-layer | Large File Upload Protocol (up to 10GB) | Direct-to-storage S3 multipart with presigned part URLs | A (Presigned S3 multipart) |
| TD-04 | Cross-layer | Video Status Lifecycle and Failure Handling | Status enum + guarded transitions + queue retries | A (Status enum + guarded transitions) |
| TD-05 | Backend | Processing Trigger | API enqueues on complete-upload | A (Enqueue on complete-upload) |
| TD-06 | Backend | Video Worker Runtime | Same codebase, separate entrypoint and Compose service | A (Same codebase, separate worker service) |
| TD-07 | Backend | FFmpeg Integration and Source Access | Spawn ffprobe/ffmpeg over presigned GET URL (range reads) | A (ffprobe/ffmpeg over presigned URL) |
| TD-08 | Backend | Thumbnail Frame Selection | Single frame at 10% of duration | A (Frame at 10% of duration) |
| TD-09 | Cross-layer | Unique Video URL Identifier | Random 11-char base64url id + unique index | A (11-char base64url id) |
| TD-10 | Cross-layer | Video Delivery for Streaming and Download | 302 to short-lived presigned GET URL | A (302 to presigned URL) |
| TD-11 | Cross-layer | Access Policy for Streaming and Download in Phase 03 | Owner only | A (Owner only) |
| TD-12 | Backend | Test Strategy for Object Storage, Queue and Worker | Real MinIO + Redis + FFmpeg from Compose | A (Real MinIO + Redis + FFmpeg) |
