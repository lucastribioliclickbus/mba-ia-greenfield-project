> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — MinIO (Real, Docker)

**Strategy:** Real MinIO from `compose.yaml` (S3 API), the same protocol S3 serves in production (decided in `phase-03-videos/TD-12`). The presigned multipart upload, presigned GET with `Range`/206 and `Content-Disposition` only exist on a real S3 API, so a local filesystem adapter would leave them untested.

**Setup pattern:**
```typescript
const module = await Test.createTestingModule({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
    StorageModule,
  ],
}).compile();
const storage = module.get(StorageService);
```

**Test isolation:**
- Write under unique keys (`test/${randomUUID()}/...`, or the video id) and delete them in `afterAll` with `storage.deleteObjects(keys)`
- Never assert on bucket-wide listings — other suites write to the same bucket

**Presigned URLs from inside the container:** URLs handed to clients are signed for `S3_PUBLIC_ENDPOINT` (`localhost:9000`), which is not reachable from the `nestjs-api` container. Execute them with `src/test/presigned-request.ts`: it connects to `S3_ENDPOINT` (`minio:9000`) and keeps the signed `Host` header, so MinIO sees the same request a browser would send.

```typescript
const url = await storage.presignPublicGet(key, { expiresIn: 300 });
const response = await presignedRequest(url, { headers: { range: 'bytes=0-99' } });
expect(response.status).toBe(206);
```

---

## Message Queue — BullMQ on Redis (Real, Docker)

**Strategy:** Real Redis from `compose.yaml` with `@nestjs/bullmq` (decided in `phase-03-videos/TD-01`).

**Test isolation:** the `video-worker` service consumes jobs under `QUEUE_PREFIX`. Tests that enqueue must use an exclusive prefix so the running worker never takes their jobs:

```typescript
BullModule.forRoot({ connection, prefix: `test-${randomUUID()}` }),
BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE, defaultJobOptions: VIDEO_PROCESSING_JOB_OPTIONS }),
```

For an `AppModule`-based e2e test, override the config instead: `.overrideProvider(queueConfig.KEY).useValue({ ...queueConfig(), prefix })`. Clean up with `queue.obliterate({ force: true })` in `afterAll`.

**What to assert:**
- Producer: `queue.getJob(jobId)` returns the job with the expected `data` and options; enqueueing the same id twice keeps one job
- Consumer: call the processor's `process(job)` or the processing service directly (Unit for branch logic, Integration with real DB/storage/FFmpeg for side effects) — do not wait for the worker in integration tests
- End-to-end pipeline: only `test/video-processing.e2e-spec.ts` uses the default prefix, uploads through the API and polls the database until the real `video-worker` finishes

---

## Video Processing — FFmpeg (Real, Docker)

**Strategy:** `ffmpeg`/`ffprobe` are installed in `Dockerfile.dev`, so tests run the real binaries inside `nestjs-api`.

- Generate media on the fly with `generateMp4Fixture()` (`src/test/video-fixture.ts`, `ffmpeg -f lavfi` test sources) — no binary fixtures in git
- For invalid media use the fixed `NOT_A_VIDEO` / `FAKE_MP3_FRAME` buffers. Never random bytes: ffprobe sometimes reads them as MPEG audio and fails with a different error, which makes the test non-deterministic

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
