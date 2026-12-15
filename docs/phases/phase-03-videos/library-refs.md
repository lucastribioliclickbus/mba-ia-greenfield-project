---
libs:
  bullmq:
    version: "^6.7.14"
    context7_id: "/taskforcesh/bullmq/v6.5.3"
    fetched_at: "2026-12-14T21:59:03-03:00"
  ioredis:
    version: "^5.11.1"
    context7_id: "/taskforcesh/bullmq/v6.5.3"
    fetched_at: "2026-12-14T21:59:03-03:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-14T21:59:03-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1190.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-14T21:59:03-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1190.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-14T21:59:03-03:00"
  ffmpeg:
    version: "7:5.1.x (Debian bookworm package)"
    context7_id: "/websites/ffmpeg_ffmpeg-all"
    fetched_at: "2026-12-14T21:59:03-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T21:58:06-03:00"
---

# phase-03-videos — Library References

Distilled docs for the libraries decided in this phase, pulled via Context7 and checked against the npm registry on 2026-12-14 (`npm view <pkg> version peerDependencies`). Re-fetch when the underlying TD changes.

## bullmq

**Source:** `/taskforcesh/bullmq/v6.5.3` (Context7). Maps to `phase-03-videos/TD-01` and `phase-03-videos/TD-04`. Latest on npm: `6.7.14`.

**Version note — v6 backend model.** In v6 the Redis client is pluggable: `ioredis`, `redis`, `pg` and `bullmq-otel` are **optional peer dependencies** (`peerDependenciesMeta.*.optional: true`). By default BullMQ creates Redis connections with `ioredis` and passes the `connection` options to the ioredis constructor, so **`ioredis` must be installed explicitly** next to `bullmq`. Classes that need blocking commands (`Worker`, `QueueEvents`) duplicate the connection internally.

**Job options used by this phase** (`BaseJobOptions`):

```typescript
await queue.add('process-video', { videoId }, {
  jobId: videoId,                 // dedup: adding an existing id is a no-op
  attempts: 3,                    // total tries (default 1)
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: true,
  removeOnFail: false,
});
```

- `jobId` — "If you attempt to add a job with an id that already exists, it will not be added" → idempotent enqueue on a repeated complete-upload.
- `attempts` + `backoff` — automatic retry of transient failures.

**Fail fast without retries:**

```typescript
import { UnrecoverableError } from 'bullmq';
throw new UnrecoverableError('Input is not a decodable video');
```

`UnrecoverableError` moves the job to the `failed` set immediately, overriding `attempts` — used for invalid media.

**Prefix:** queue/worker options accept `prefix` (Redis key namespace); tests use a dedicated prefix so the running worker container never consumes test jobs (`phase-03-videos/TD-12`).

## ioredis

**Source:** BullMQ connection guide (`/taskforcesh/bullmq/v6.5.3`, `guide/connections.md`). Peer of `bullmq` v6 (`>=5.0.0`); latest on npm: `6.2.0`. **Pinned to `^5.11.1`** at implementation (SI-03.2): `typeorm@0.3.28` declares `peerOptional ioredis@^5.0.4`, so `6.x` fails `npm install` with ERESOLVE; the 5.x line satisfies both peers.

Only role in this phase: default Redis client of BullMQ. Connection options (`host`, `port`) come from config; no direct `new IORedis()` is required when `@nestjs/bullmq` builds the connection from `BullModule.forRootAsync({ connection })`.

## @nestjs/bullmq

**Source:** `/nestjs/bull` (Context7, `packages/bullmq`). Maps to `phase-03-videos/TD-01` and `phase-03-videos/TD-06`. Latest on npm: `12.0.2`; peers `bullmq ^3 || ^4 || ^5 || ^6`, `@nestjs/common`/`@nestjs/core` `^10 || ^11 || ^12`. **Pinned to `^11.0.5`** at implementation (SI-03.7): the 12.x line is published as `"type": "module"` (ESM-only) and this CommonJS NestJS 11 project cannot load it under Jest (`SyntaxError: Unexpected token 'export'`); `11.0.5` is CommonJS and already accepts `bullmq ^6` and Nest `^11`.

**Root connection (async, from config):**

```typescript
BullModule.forRootAsync({
  inject: [queueConfig.KEY],
  useFactory: (config: ConfigType<typeof queueConfig>) => ({
    connection: { host: config.host, port: config.port },
    prefix: config.prefix,
  }),
}),
```

**Queue registration with default job options:**

```typescript
BullModule.registerQueue({
  name: VIDEO_PROCESSING_QUEUE,
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 } },
}),
```

**Producer:** `@InjectQueue(name) private readonly queue: Queue`. Test token: `getQueueToken(name)` returns `BullQueue_${name}`.

**Consumer:** class decorated with `@Processor(name, workerOptions?)` extending `WorkerHost` and implementing `async process(job: Job): Promise<unknown>`. Throwing fails the job and BullMQ retries it per `attempts`; the `worker` getter is available only after module init (use in `onApplicationBootstrap`, never in the constructor). Registering the processor only in the worker's module keeps the API process a pure producer.

## @aws-sdk/client-s3

**Source:** `/aws/aws-sdk-js-v3` (Context7). Maps to `phase-03-videos/TD-02`, `phase-03-videos/TD-03`, `phase-03-videos/TD-10`. Latest on npm: `3.1190.0`.

**Client against MinIO/S3:**

```typescript
new S3Client({
  endpoint: 'http://minio:9000',  // custom endpoint overrides rule-based resolution
  region: 'us-east-1',
  forcePathStyle: true,           // bucket in the path, required by MinIO
  credentials: { accessKeyId, secretAccessKey },
});
```

Two clients are built from config: one with the internal endpoint (server-side calls) and one with the public endpoint, used only for presigning URLs handed to clients (signatures cover the `host` header, so the presigning endpoint must be the host the client will call).

**Multipart commands used:** `CreateMultipartUploadCommand` (returns `UploadId`), `UploadPartCommand` (presigned per part), `ListPartsCommand` (resume/status: `Parts[].PartNumber/ETag/Size`), `CompleteMultipartUploadCommand` with `MultipartUpload.Parts` **sorted ascending by `PartNumber`**, each with the `ETag` returned when the part was uploaded, `AbortMultipartUploadCommand`. `HeadObjectCommand` → `ContentLength` to verify the stored size; `PutObjectCommand` for the thumbnail; `DeleteObjectCommand` for cleanup.

**Browser note:** presigned part uploads require the storage to expose the `ETag` response header to the browser (CORS) — relevant for the future frontend uploader.

## @aws-sdk/s3-request-presigner

**Source:** `/aws/aws-sdk-js-v3` (`packages/s3-request-presigner`). Maps to `phase-03-videos/TD-03`, `phase-03-videos/TD-07`, `phase-03-videos/TD-10`.

```typescript
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const partUrl = await getSignedUrl(publicClient,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn: 900 });

const streamUrl = await getSignedUrl(publicClient,
  new GetObjectCommand({ Bucket, Key, ResponseContentType: 'video/mp4' }), { expiresIn: 300 });

const downloadUrl = await getSignedUrl(publicClient,
  new GetObjectCommand({ Bucket, Key,
    ResponseContentDisposition: 'attachment; filename="video.mp4"' }), { expiresIn: 300 });
```

- `expiresIn` defaults to **900 s** when omitted.
- The presigner sets `X-Amz-Content-Sha256: UNSIGNED-PAYLOAD` and treats `content-type` as unsignable → a presigned `UploadPart` URL does not bind the part size or content; the size is enforced afterwards (`HeadObject` at completion, `phase-03-videos/TD-03`).

## ffmpeg

**Source:** `/websites/ffmpeg_ffmpeg-all` (FFmpeg official documentation). Maps to `phase-03-videos/TD-07`, `phase-03-videos/TD-08`, `phase-03-videos/TD-12`. Installed from Debian bookworm (`apt-cache policy ffmpeg` → `7:5.1.9-0+deb12u1`), which ships both `ffmpeg` and `ffprobe`.

**Metadata (ffprobe JSON):** `ffprobe -v error -print_format json -show_format -show_streams <input>` → `format.duration`, `format.size`, `format.bit_rate`, `format.format_name`; per stream `codec_type`, `codec_name`, `width`, `height`, `r_frame_rate`.

**Single frame:** `-ss` placed **before** `-i` is an input option that seeks to the closest seek point (fast, no full decode); `-frames:v 1` writes one image; `-vf scale=...` resizes:

```bash
ffmpeg -v error -ss <seconds> -i <input> -frames:v 1 -vf "scale='min(1280,iw)':-2" -f image2 -y <out.jpg>
```

**HTTP input:** the `http` protocol option `seekable` defaults to `-1` (autodetect); with a server that answers `Range` (S3/MinIO), ffmpeg/ffprobe read only the bytes they need instead of downloading the file.

**Test fixtures:** lavfi sources generate media on the fly — `-f lavfi -i testsrc=duration=3:size=320x240:rate=25` (video) and `-f lavfi -i sine=frequency=440:duration=3` (audio) — so no binary fixture is committed.
