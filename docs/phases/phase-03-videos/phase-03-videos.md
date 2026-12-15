---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-14T22:00:16-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-14T21:59:35-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T21:58:06-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-14T15:03:59-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-12-14T15:03:59-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-12-14T15:03:59-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-12-14T15:03:59-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10GB direto para o object storage (sem passar bytes pela API), com pré-cadastro do vídeo como rascunho, processamento automático em segundo plano por um worker com FFmpeg (duração, metadados e thumbnail), URL única por vídeo, streaming com `Range`/206 e download — com storage (MinIO), fila (Redis/BullMQ) e worker subindo no Docker Compose.

---

## Step Implementations

### SI-03.1 — Infraestrutura Docker: Redis, MinIO, bucket e FFmpeg

**Description:** Adiciona ao Compose a fila (Redis) e o object storage (MinIO com criação idempotente do bucket) e instala o FFmpeg na imagem de desenvolvimento, para que API, worker e testes usem infraestrutura real.

**Technical actions:**

1. `nestjs-project/Dockerfile.dev` — instalar `ffmpeg` (pacote Debian bookworm, traz `ffmpeg` e `ffprobe`) junto de `procps curl` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-12`)
2. `nestjs-project/compose.yaml` — serviço `redis` (`redis:7.4-alpine`, `--appendonly yes`, porta 6379, volume `redis-data`, healthcheck `redis-cli ping`) (per `phase-03-videos/TD-01`)
3. `nestjs-project/compose.yaml` — serviço `minio` (`cgr.dev/chainguard/minio:latest`, `server /data --console-address :9001`, portas 9000/9001, volume `minio-data`, `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` interpolados de `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`) e serviço one-shot `minio-init` (`cgr.dev/chainguard/minio-client:latest`, `MC_HOST_local=http://<key>:<secret>@minio:9000`, comando `mb --ignore-existing local/<S3_BUCKET>`, `restart: on-failure`) (per `phase-03-videos/TD-02`)
4. `nestjs-project/compose.yaml` — `nestjs-api` passa a depender de `redis` (`service_healthy`) e `minio-init` (`service_completed_successfully`); `.env` segue usando o nome do serviço como host (`minio`, `redis`)
5. `nestjs-project/.env.example` — chaves novas com valores de Compose: `S3_ENDPOINT=http://minio:9000`, `S3_PUBLIC_ENDPOINT=http://localhost:9000` (só para URLs pré-assinadas entregues ao browser), `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `REDIS_HOST=redis`, `REDIS_PORT`, `QUEUE_PREFIX` e os limites `VIDEO_*` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` sobe `redis`, `minio` e `minio-init`; `docker compose ps` mostra `redis` healthy e `minio-init` encerrado com código 0
- `docker compose exec redis redis-cli ping` retorna `PONG`
- O bucket `S3_BUCKET` existe no MinIO depois do `minio-init`; rodar `docker compose run --rm minio-init` de novo termina com código 0
- `docker compose exec nestjs-api ffprobe -version` e `docker compose exec nestjs-api ffmpeg -version` informam a versão 5.1.x

---

### SI-03.2 — Dependências e namespaces de configuração de storage, fila e vídeo

**Description:** Instala as bibliotecas decididas e cria os namespaces de config `storage`, `queue` e `video` com validação Joi, seguindo o padrão `registerAs` herdado da Fase 01.

**Technical actions:**

1. Instalar em `nestjs-project`: `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`, `bullmq@^6.7.14`, `ioredis@^6.2.0` (peer opcional do bullmq v6, ver `library-refs.md`), `@nestjs/bullmq@^12.0.2` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`)
2. Criar `src/config/storage.config.ts` — `registerAs('storage', ...)`: `endpoint` (`S3_ENDPOINT`), `publicEndpoint` (`S3_PUBLIC_ENDPOINT`), `region` (`S3_REGION`), `accessKeyId`, `secretAccessKey`, `bucket` (`S3_BUCKET`) (per `phase-03-videos/TD-02`, `phase-01-configuracao-base/TD-03`)
3. Criar `src/config/queue.config.ts` — `registerAs('queue', ...)`: `host` (`REDIS_HOST`), `port` (`REDIS_PORT`), `prefix` (`QUEUE_PREFIX`) — e `src/config/video.config.ts` — `registerAs('video', ...)`: `maxUploadBytes`, `uploadPartSizeBytes`, `uploadUrlTtlSeconds`, `playbackUrlTtlSeconds`, `processingUrlTtlSeconds` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`, `phase-03-videos/TD-07`, `phase-03-videos/TD-10`)
4. Atualizar `src/config/env.validation.ts` — `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY` obrigatórias; `S3_ENDPOINT`/`S3_PUBLIC_ENDPOINT` URI (padrões `http://minio:9000` / `http://localhost:9000`); `S3_REGION=us-east-1`; `S3_BUCKET=streamtube-videos`; `REDIS_HOST=redis`; `REDIS_PORT=6379`; `QUEUE_PREFIX=streamtube`; `VIDEO_MAX_UPLOAD_BYTES=10737418240`; `VIDEO_UPLOAD_PART_SIZE_BYTES=67108864` limitado a 5242880–5368709120; `VIDEO_UPLOAD_URL_TTL_SECONDS=900`; `VIDEO_PLAYBACK_URL_TTL_SECONDS=300`; `VIDEO_PROCESSING_URL_TTL_SECONDS=3600` (per `phase-01-configuracao-base/TD-02`)
5. Registrar `storageConfig`, `queueConfig` e `videoConfig` no `load` do `ConfigModule.forRoot` em `src/app.module.ts`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: chaves S3 obrigatórias, limites do part size, padrões | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — as chaves e os serviços do `.env.example` precisam existir

**Acceptance criteria:**

- Sem `S3_ACCESS_KEY_ID` a validação do ambiente falha com erro que cita a chave
- `VIDEO_UPLOAD_PART_SIZE_BYTES=1048576` (abaixo de 5 MiB) é rejeitado
- Só com as chaves obrigatórias, os padrões resolvem `S3_BUCKET=streamtube-videos`, `QUEUE_PREFIX=streamtube`, `VIDEO_MAX_UPLOAD_BYTES=10737418240` e `VIDEO_UPLOAD_PART_SIZE_BYTES=67108864`
- A aplicação sobe com o `.env` derivado do `.env.example`: o E2E existente `GET /` continua retornando `200`

---

### SI-03.3 — Módulo de storage (S3/MinIO): multipart, URLs pré-assinadas e objetos

**Description:** Centraliza o acesso ao object storage num `StorageService` usado pela API e pelo worker, com cliente interno (rede do Compose) e cliente público (só para assinar URLs entregues ao cliente).

**Technical actions:**

1. Criar `src/storage/storage.service.ts` — `StorageService` com dois `S3Client` (`endpoint` e `publicEndpoint`, `forcePathStyle: true`, credenciais do `storageConfig`) e os métodos de multipart: `createMultipartUpload(key, contentType)`, `presignUploadPart(key, uploadId, partNumber, expiresIn)`, `listUploadedParts(key, uploadId)` (paginado por `PartNumberMarker`, ordenado por número), `completeMultipartUpload(key, uploadId, parts)` (partes em ordem crescente), `abortMultipartUpload(key, uploadId)` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)
2. `StorageService` — `presignPublicGet(key, { expiresIn, contentType?, contentDisposition? })` (cliente público), `presignInternalGet(key, expiresIn)` (cliente interno, para o FFmpeg do worker), `putObject(key, body, contentType)` e `deleteObjects(keys)` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-10`)
3. Criar `src/storage/storage.module.ts` — provê e exporta `StorageService`
4. Criar `src/test/presigned-request.ts` — helper de teste que executa uma URL pré-assinada do endpoint público conectando no endpoint interno e preservando o header `Host` da URL (para o MinIO a requisição é idêntica à do browser no host) (per `phase-03-videos/TD-12`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration (MinIO real, chaves únicas por teste): multipart com PUT pré-assinado, list, complete, abort; GET pré-assinado com Range e com Content-Disposition; put/delete | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilation | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.2 — `storageConfig` e o SDK instalados

**Acceptance criteria:**

- Uma parte enviada por `PUT` na URL de `presignUploadPart` retorna `200` com `ETag`, e `listUploadedParts` devolve essa parte com número, tamanho e ETag
- `completeMultipartUpload` gera o objeto com tamanho igual à soma das partes
- `GET` numa URL de `presignPublicGet` com `Range: bytes=0-99` retorna `206`, `Content-Range: bytes 0-99/<total>` e 100 bytes
- Com `contentDisposition: 'attachment; filename="x.mp4"'`, o storage responde com esse `Content-Disposition`
- Depois de `abortMultipartUpload`, listar as partes do mesmo upload falha com `NoSuchUpload`
- `deleteObjects` remove os objetos: um `GET` posterior retorna `404`

---

### SI-03.4 — Entidade Video, relação com Channel e migration CreateVideos

**Description:** Cria a tabela `videos` ligada ao canal, com status, chaves de storage, duração, metadados e o slug da URL única, e mantém o teste de migrations coerente com a nova migration.

**Technical actions:**

1. Criar `src/videos/video-status.enum.ts` (`VideoStatus`: `draft`, `processing`, `ready`, `failed`) e `src/videos/entities/video.entity.ts` — `@Entity('videos')` com os campos do Data Model: `file_size_bytes` bigint com transformer para `number`, `metadata` jsonb tipado (`VideoMetadata`), `@ManyToOne(() => Channel)` + `@JoinColumn({ name: 'channel_id' })`, `@Index()` em `channel_id`, `slug` unique (per `phase-03-videos/TD-04`, `phase-03-videos/TD-07`, `phase-03-videos/TD-09`)
2. `src/channels/entities/channel.entity.ts` — lado inverso `@OneToMany(() => Video, (video) => video.channel)` (sem mudança de schema em `channels`)
3. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e importar `VideosModule` em `AppModule`
4. Gerar `src/database/migrations/<timestamp>-CreateVideos.ts` com `npm run migration:generate -- src/database/migrations/CreateVideos` e revisar enum, unique de `slug`, índice de `channel_id` e FK para `channels`
5. Atualizar `src/database/migrations.integration-spec.ts` (inclui a migration nova, a tabela `videos` e o tipo `videos_status_enum`; o revert da última migration passa a remover `videos`) e `src/test/create-test-data-source.ts` (`cleanAllTables` apaga `videos` antes de `channels`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unique de slug, status padrão, FK de canal, bigint → number, jsonb | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: apply/revert incluindo CreateVideos | `src/database/migrations.integration-spec.ts` |

**Dependencies:** SI-03.2 — a aplicação precisa subir com as configs novas para gerar a migration

**Acceptance criteria:**

- `npm run migration:run` cria `videos` com o enum `videos_status_enum`, unique em `slug`, índice em `channel_id` e FK para `channels`
- Inserir dois vídeos com o mesmo `slug` falha com violação de unique
- Vídeo inserido sem `status` fica `draft`
- `file_size_bytes = 10737418240` volta do banco como o número `10737418240`
- Inserir vídeo com `channel_id` inexistente falha com violação de FK
- `npm run migration:revert` remove a tabela `videos` e o tipo `videos_status_enum`

---

### SI-03.5 — Repositório de vídeos: slug único e transições de status condicionais

**Description:** Encapsula a persistência de vídeos (repository pattern) com geração do slug sem colisão e as transições de status como updates condicionais, compartilhados pela API e pelo worker.

**Technical actions:**

1. Criar `src/videos/video-slug.util.ts` — `generateVideoSlug()`: `randomBytes(8).toString('base64url')` (11 caracteres) (per `phase-03-videos/TD-09`)
2. Criar `src/videos/videos.repository.ts` — `VideosRepository` sobre `Repository<Video>`: `createDraft(data)` gera o slug e tenta de novo (até 3 vezes) quando a violação de unique é em `slug`; `findBySlugAndChannel(slug, channelId)`; `findById(id)`; `delete(id)` (per `phase-03-videos/TD-09`)
3. `VideosRepository` — transições com `UPDATE ... WHERE id = :id AND status = :expected`, retornando `boolean`: `markProcessing(id)` (`draft → processing`, zera `upload_id`), `markReady(id, { durationSeconds, metadata, thumbnailKey })` (`processing → ready`, grava `processed_at`), `markFailed(id, reason)` (`processing → failed`, grava `failure_reason` e `processed_at`) (per `phase-03-videos/TD-04`)
4. Registrar e exportar `VideosRepository` em `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateVideoSlug` | Unit: 11 caracteres base64url, valores distintos | `src/videos/video-slug.util.spec.ts` |
| `VideosRepository` | Integration: retry em colisão de slug, transições condicionais, `markProcessing` concorrente | `src/videos/videos.repository.integration-spec.ts` |

**Dependencies:** SI-03.4 — entidade e tabela `videos`

**Acceptance criteria:**

- `generateVideoSlug()` sempre devolve 11 caracteres de `[A-Za-z0-9_-]`
- `createDraft` com o primeiro slug gerado já existente grava o vídeo com outro slug
- `markProcessing` num vídeo `draft` retorna `true`, muda o status e zera `upload_id`; num vídeo `ready` retorna `false` e não altera a linha
- Duas chamadas concorrentes de `markProcessing` no mesmo vídeo: exatamente uma retorna `true`
- `markReady` só altera vídeos em `processing` e grava `duration_seconds`, `metadata`, `thumbnail_key` e `processed_at`
- `markFailed` num vídeo em `processing` grava `status = failed`, `failure_reason` e `processed_at`

---

### SI-03.6 — Exceções de domínio de vídeo e busca do canal do usuário

**Description:** Declara os erros de domínio da fase no catálogo herdado e dá ao `ChannelsService` a busca do canal pelo usuário autenticado, base da regra de dono.

**Technical actions:**

1. `src/common/exceptions/domain.exception.ts` — adicionar `VideoNotFoundException`, `ChannelNotFoundException`, `VideoTooLargeException`, `InvalidUploadPartException`, `VideoNotUploadingException`, `UploadIncompleteException`, `UploadSizeMismatchException` e `VideoNotReadyException` com código, HTTP e mensagem do Error Catalog (per `phase-02-auth/TD-07`)
2. `src/channels/channels.service.ts` — `findByUserId(userId): Promise<Channel>` lançando `ChannelNotFoundException` quando não há canal (per `phase-03-videos/TD-11`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `DomainExceptionFilter` | Unit: novos códigos mapeados para `{ statusCode, error, message }` | `src/common/filters/domain-exception.filter.spec.ts` |
| `ChannelsService.findByUserId` | Integration: canal encontrado; ausência lança `ChannelNotFoundException` | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Cada exceção nova vira `{ statusCode, error, message }` com o código e o HTTP do Error Catalog (ex.: `VideoTooLargeException` → `413` / `VIDEO_TOO_LARGE`)
- `findByUserId` de um usuário cadastrado devolve o canal dele
- `findByUserId` de um usuário sem canal lança `ChannelNotFoundException`

---

### SI-03.7 — Fila de processamento: conexão BullMQ e produtor de jobs

**Description:** Conecta a aplicação ao Redis via `@nestjs/bullmq`, registra a fila `video-processing` e cria o produtor que enfileira o processamento com deduplicação por vídeo.

**Technical actions:**

1. `src/app.module.ts` — `BullModule.forRootAsync` com `connection: { host, port }` e `prefix` vindos de `queueConfig` (per `phase-03-videos/TD-01`)
2. Criar `src/videos/videos.constants.ts` — `VIDEO_PROCESSING_QUEUE = 'video-processing'`, `PROCESS_VIDEO_JOB = 'process-video'`, `VIDEO_PROCESSING_JOB_OPTIONS` (`attempts: 3`, `backoff: { type: 'exponential', delay: 1000 }`, `removeOnComplete: true`) e o tipo `ProcessVideoJobData = { videoId: string }` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-04`)
3. `VideosModule` — `BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE, defaultJobOptions: VIDEO_PROCESSING_JOB_OPTIONS })`
4. Criar `src/videos/video-processing.queue.ts` — `VideoProcessingQueue.enqueue(videoId)` com `jobId = videoId`; registrar e exportar em `VideosModule` (per `phase-03-videos/TD-05`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingQueue` | Integration (Redis real, prefixo de teste exclusivo): job criado com dados e opções; enfileirar duas vezes mantém um job | `src/videos/video-processing.queue.integration-spec.ts` |
| `VideosModule` | Unit: compilation com TypeORM + BullMQ | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.4 — `VideosModule` existe

**Acceptance criteria:**

- `enqueue(videoId)` cria um job `process-video` com `data = { videoId }`, `id = videoId` e `attempts = 3`
- Enfileirar o mesmo `videoId` duas vezes mantém um único job na fila
- Um job criado com o prefixo de teste não aparece na fila do prefixo `QUEUE_PREFIX` consumida pelo worker

---

### SI-03.8 — Serviço de vídeos: sessão de upload (rascunho, partes, conclusão, cancelamento)

**Description:** Implementa a regra de negócio do upload direto ao storage: pré-cadastro do rascunho, assinatura das partes, estado para retomar, conclusão com verificação e enfileiramento, e cancelamento.

**Technical actions:**

1. Criar os DTOs de entrada `src/videos/dto/create-video.dto.ts` (`file_name`, `file_size`, `mime_type`, `title?`), `src/videos/dto/request-part-urls.dto.ts` (`part_numbers`) e `src/videos/dto/video-slug-param.dto.ts` (`slug` `^[A-Za-z0-9_-]{11}$`), e os de saída `src/videos/dto/video-response.dto.ts`, `upload-session-response.dto.ts`, `part-urls-response.dto.ts`, `upload-status-response.dto.ts` com `@ApiProperty` (per API Contracts, `openapi-docs-nestjs/TD-01`)
2. Criar `src/videos/videos.service.ts` — `createUpload(userId, dto)`: canal via `ChannelsService.findByUserId`; acima de `maxUploadBytes` lança `VideoTooLargeException`; título padrão = nome do arquivo sem extensão; `id = randomUUID()`, `source_key = videos/{id}/source`; `createMultipartUpload` → `createDraft`; se o insert falhar, aborta o multipart e relança; devolve vídeo + `{ part_size, part_count }` (per `phase-03-videos/TD-03`, AMB-1)
3. `VideosService` — `requestPartUrls(userId, slug, partNumbers)` e `getUploadStatus(userId, slug)`: vídeo do canal do usuário senão `VideoNotFoundException`; fora de `draft` → `VideoNotUploadingException`; parte > `part_count` → `InvalidUploadPartException`; URLs por `presignUploadPart` com `uploadUrlTtlSeconds`; estado por `listUploadedParts` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-11`)
4. `VideosService.completeUpload(userId, slug)` — em `draft`: exige partes 1..`part_count` (`UploadIncompleteException`) e soma = `file_size` (`UploadSizeMismatchException`) antes de `completeMultipartUpload`; depois `markProcessing` + `VideoProcessingQueue.enqueue`; em `processing`: reenfileira (no-op por `jobId`) e devolve o vídeo; em `ready`/`failed` → `VideoNotUploadingException` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`)
5. `VideosService.abortUpload(userId, slug)` — só em `draft`: `abortMultipartUpload` e remove o rascunho; registrar `VideosService` em `VideosModule` importando `ChannelsModule` e `StorageModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` (upload) | Unit: título padrão, `VIDEO_TOO_LARGE`, compensação do multipart, branches por status, `UPLOAD_INCOMPLETE`, `UPLOAD_SIZE_MISMATCH`, conclusão idempotente | `src/videos/videos.service.spec.ts` |
| `VideosService` (upload) | Integration (DB + MinIO + Redis com prefixo de teste): rascunho e multipart reais, conclusão com parte enviada, cancelamento | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.3 (storage), SI-03.5 (repositório), SI-03.6 (exceções e canal), SI-03.7 (fila)

**Acceptance criteria:**

- `createUpload` sem `title` grava o vídeo `draft` com título = nome do arquivo sem extensão e deixa um multipart aberto no storage
- `createUpload` com `file_size` acima do limite lança `VideoTooLargeException` sem criar multipart nem linha
- Se a gravação do rascunho falhar, o multipart criado é abortado
- `completeUpload` com todas as partes e o tamanho correto deixa o vídeo em `processing`, sem `upload_id`, com o objeto `source_key` no storage e um job `process-video` para o vídeo
- `completeUpload` com parte faltando lança `UploadIncompleteException` e o vídeo continua `draft`
- `completeUpload` repetido com o vídeo já em `processing` devolve o vídeo sem criar outro job
- `abortUpload` remove o rascunho e o upload deixa de existir no storage

---

### SI-03.9 — Serviço de vídeos: leitura e entrega (detalhes, streaming, download, thumbnail)

**Description:** Implementa a leitura do vídeo pelo dono e a geração das URLs pré-assinadas de streaming, download e thumbnail, só para vídeos `ready`.

**Technical actions:**

1. `VideosService.getVideo(userId, slug)` — vídeo do canal do usuário, senão `VideoNotFoundException` (per `phase-03-videos/TD-11`)
2. `VideosService.getStreamUrl(userId, slug)` — fora de `ready` → `VideoNotReadyException`; `presignPublicGet(source_key, { expiresIn: playbackUrlTtlSeconds, contentType: mime_type })` (per `phase-03-videos/TD-10`)
3. `VideosService.getDownloadUrl(userId, slug)` — igual ao stream, com `contentDisposition` `attachment; filename="<nome ASCII>"; filename*=UTF-8''<nome codificado>` a partir de `original_file_name` (per `phase-03-videos/TD-10`)
4. `VideosService.getThumbnailUrl(userId, slug)` — só em `ready`; `presignPublicGet(thumbnail_key, { contentType: 'image/jpeg' })` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-10`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` (entrega) | Unit: dono/não dono, `VIDEO_NOT_READY`, `Content-Disposition` com nome não-ASCII | `src/videos/videos.service.spec.ts` |
| `VideosService` (entrega) | Integration (DB + MinIO): URL de stream responde `Range` com 206 | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.8 — `VideosService` e os response DTOs existem

**Acceptance criteria:**

- `getVideo` de vídeo de outro canal lança `VideoNotFoundException`
- `getStreamUrl` de vídeo em `processing` lança `VideoNotReadyException`
- A URL de `getStreamUrl` usa o host de `S3_PUBLIC_ENDPOINT` e, com `Range: bytes=0-1023`, o storage responde `206` com `Content-Type` igual ao `mime_type` do vídeo
- A URL de `getDownloadUrl` faz o storage responder `Content-Disposition: attachment` com o nome original do arquivo (caracteres não-ASCII em `filename*`)
- A URL de `getThumbnailUrl` faz o storage responder `Content-Type: image/jpeg`

---

### SI-03.10 — Endpoints de upload: POST /videos e /videos/{slug}/upload/*

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos.plan.md`
**Authorization:** Authenticated; dono do vídeo em `/videos/{slug}/upload/*`

**Description:** Expõe via HTTP a sessão de upload direto ao storage — início com pré-cadastro, URLs das partes, estado para retomar, conclusão e cancelamento — documentada no OpenAPI.

**Technical actions:**

1. Criar `src/videos/videos.controller.ts` — `@ApiTags('videos') @Controller('videos')`; `POST /videos` (`201`) → `createUpload(user.sub, dto)` com `@CurrentUser()` (per `### API Contracts` → `POST /videos`)
2. `POST /videos/:slug/upload/part-urls` (`@HttpCode(200)`) → `requestPartUrls`, com `VideoSlugParamDto` e `RequestPartUrlsDto` (per `### API Contracts` → `POST /videos/{slug}/upload/part-urls`)
3. `GET /videos/:slug/upload` → `getUploadStatus` (per `### API Contracts` → `GET /videos/{slug}/upload`)
4. `POST /videos/:slug/upload/complete` (`@HttpCode(200)`) → `completeUpload`; `DELETE /videos/:slug/upload` (`@HttpCode(204)`) → `abortUpload` (per `### API Contracts`)
5. Documentar cada handler com `@ApiBearerAuth('access-token')`, `@ApiOperation`, `@ApiResponse` de sucesso e de cada erro do contrato com `ApiErrorEnvelope`; registrar o controller em `VideosModule` (per `openapi-docs-nestjs/TD-01`)

**Tests:** _(empty — controller wiring: thin delegation, E2E scenarios live in the Test Specs file)_

**Dependencies:** SI-03.8 — `VideosService` de upload

**Acceptance criteria:**

- `POST /videos` com body válido retorna `201` com `video.status = "draft"`, `video.slug` de 11 caracteres e `upload.part_count = ceil(file_size / part_size)`
- `POST /videos` sem `Authorization` retorna `401`
- `POST /videos` com `mime_type: "image/png"` retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` com `file_size` acima do limite retorna `413` com `error: "VIDEO_TOO_LARGE"`
- As URLs de `POST /videos/{slug}/upload/part-urls` aceitam `PUT` das partes no storage e `GET /videos/{slug}/upload` passa a listar essas partes
- `POST /videos/{slug}/upload/complete` com todas as partes retorna `200` com `status = "processing"`; sem todas as partes retorna `409` com `error: "UPLOAD_INCOMPLETE"`
- Endpoints `/videos/{slug}/upload*` chamados por outro usuário retornam `404` com `error: "VIDEO_NOT_FOUND"`
- `DELETE /videos/{slug}/upload` retorna `204` e o `GET /videos/{slug}/upload` seguinte retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.11 — Endpoints de leitura e entrega: GET /videos/{slug}, stream, download e thumbnail

**Route:** GET /videos/:slug/stream
**Test Specs:** see `nestjs-project/specs/videos-stream.plan.md`
**Authorization:** Authenticated, dono do vídeo

**Description:** Expõe o status do vídeo e a entrega por redirecionamento 302 para URLs pré-assinadas — streaming com `Range`/206, download e thumbnail — documentada no OpenAPI.

**Technical actions:**

1. `VideosController` — `GET /videos/:slug` → `getVideo` (per `### API Contracts` → `GET /videos/{slug}`)
2. `GET /videos/:slug/stream` → `@Redirect()` 302 com a URL de `getStreamUrl` (per `### API Contracts` → `GET /videos/{slug}/stream`, `phase-03-videos/TD-10`)
3. `GET /videos/:slug/download` → 302 com a URL de `getDownloadUrl` (per `### API Contracts` → `GET /videos/{slug}/download`)
4. `GET /videos/:slug/thumbnail` → 302 com a URL de `getThumbnailUrl` (per `### API Contracts` → `GET /videos/{slug}/thumbnail`)
5. Documentar com `@ApiBearerAuth('access-token')`, `@ApiOperation`, `@ApiResponse({ status: 302, headers: { Location } })` e as respostas de erro com `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-01`)

**Tests:** _(empty — controller wiring: thin delegation, E2E scenarios live in the Test Specs file)_

**Dependencies:** SI-03.9 (serviço de entrega), SI-03.10 (`VideosController`)

**Acceptance criteria:**

- `GET /videos/{slug}` do dono retorna `200` com o `VideoResponse` e o `status` atual
- `GET /videos/{slug}/stream` de vídeo `ready` retorna `302` com `Location` no storage; seguir a URL com `Range: bytes=0-1023` retorna `206` com `Content-Range`
- `GET /videos/{slug}/download` de vídeo `ready` retorna `302`; a URL responde `Content-Disposition: attachment` com o nome do arquivo
- `GET /videos/{slug}/thumbnail` de vídeo `ready` retorna `302`; a URL responde `Content-Type: image/jpeg`
- `GET /videos/{slug}/stream` de vídeo `draft` retorna `409` com `error: "VIDEO_NOT_READY"`
- Esses endpoints chamados por outro usuário retornam `404` com `error: "VIDEO_NOT_FOUND"`; sem token, `401`

---

### SI-03.12 — Extração de mídia com FFmpeg: ffprobe e frame da thumbnail

**Description:** Encapsula as chamadas aos binários `ffprobe` e `ffmpeg` lendo o vídeo por URL pré-assinada (range requests, sem baixar o arquivo inteiro) e define o instante da thumbnail.

**Technical actions:**

1. Criar `src/video-processing/media-probe.service.ts` — `MediaProbeService.probe(url)`: `execFile('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', url])` sem shell e com timeout; mapeia para `{ durationSeconds, metadata }` (`format_name`, `size_bytes`, `bit_rate`, `width`, `height`, `video_codec`, `audio_codec`, `frame_rate`); sem stream de vídeo ou sem duração válida → `InvalidMediaError` (per `phase-03-videos/TD-07`, AMB-2)
2. `MediaProbeService.extractFrame(url, atSeconds)` — `execFile('ffmpeg', ['-v', 'error', '-ss', <at>, '-i', url, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'])` com saída em `Buffer` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`)
3. Criar `src/video-processing/thumbnail-time.util.ts` — `thumbnailTimeFor(durationSeconds)`: 10% da duração; abaixo de 1 s, `0` (per `phase-03-videos/TD-08`)
4. Criar `src/video-processing/invalid-media.error.ts` — `InvalidMediaError` (erro interno do worker, não mapeado para HTTP)
5. Criar `src/test/video-fixture.ts` — gera um MP4 curto (H.264 + AAC) com `ffmpeg -f lavfi -i testsrc=... -f lavfi -i sine=...`, sem fixture binária no git (per `phase-03-videos/TD-12`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `thumbnailTimeFor` | Unit: 10% da duração, piso para vídeos curtos | `src/video-processing/thumbnail-time.util.spec.ts` |
| `MediaProbeService` | Integration (ffmpeg real + MinIO): probe e frame de MP4 gerado lido por URL pré-assinada; arquivo inválido | `src/video-processing/media-probe.service.integration-spec.ts` |

**Dependencies:** SI-03.1 (FFmpeg na imagem), SI-03.3 (URL pré-assinada interna)

**Acceptance criteria:**

- `probe` de um MP4 de 3 s em 320x240 lido por URL pré-assinada devolve duração ≈ 3 s, `width: 320`, `height: 240`, `video_codec: "h264"` e `audio_codec: "aac"`
- `probe` de um objeto com bytes aleatórios lança `InvalidMediaError`
- `extractFrame` devolve um JPEG (bytes iniciais `FF D8`) com no máximo 1280 px de largura
- `thumbnailTimeFor(3)` retorna `0.3` e `thumbnailTimeFor(0.5)` retorna `0`

---

### SI-03.13 — Processamento do vídeo no worker: serviço e processor BullMQ

**Description:** Consome a fila `video-processing`: extrai duração e metadados, gera e grava a thumbnail e leva o vídeo a `ready`, ou a `failed` conforme a política de falha.

**Technical actions:**

1. Criar `src/video-processing/video-processing.service.ts` — `process(videoId)`: vídeo ausente ou fora de `processing` → no-op; `presignInternalGet(source_key, processingUrlTtlSeconds)`; `probe`; `extractFrame` em `thumbnailTimeFor(duration)`; `putObject('videos/{id}/thumbnail.jpg', jpeg, 'image/jpeg')`; `markReady` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-07`, `phase-03-videos/TD-08`)
2. `VideoProcessingService.fail(videoId, reason)` → `markFailed` com `INVALID_MEDIA` ou `PROCESSING_FAILED` (per `phase-03-videos/TD-04`)
3. Criar `src/video-processing/video-processing.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`: chama `process(job.data.videoId)`; `InvalidMediaError` → `fail(INVALID_MEDIA)` e lança `UnrecoverableError`; outro erro na última tentativa (`attemptsMade + 1 >= opts.attempts`) → `fail(PROCESSING_FAILED)` e relança; antes disso só relança para o BullMQ retentar; log estruturado do resultado (per `phase-03-videos/TD-01`, `phase-03-videos/TD-04`)
4. Criar `src/video-processing/video-processing.module.ts` — importa `VideosModule` (repositório) e `StorageModule`; provê `VideoProcessingService`, `VideoProcessingProcessor` e `MediaProbeService` (per `phase-03-videos/TD-06`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: no-op fora de `processing`, dados passados a `markReady` | `src/video-processing/video-processing.service.spec.ts` |
| `VideoProcessingProcessor` | Unit: mídia inválida → `UnrecoverableError` + `INVALID_MEDIA`; erro transitório só relança antes da última tentativa; última tentativa → `PROCESSING_FAILED` | `src/video-processing/video-processing.processor.spec.ts` |
| `VideoProcessingService` | Integration (DB + MinIO + ffmpeg real): vídeo em `processing` vai a `ready` com thumbnail gravada | `src/video-processing/video-processing.service.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilation | `src/video-processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.5 (transições), SI-03.7 (constantes da fila), SI-03.12 (FFmpeg)

**Acceptance criteria:**

- Vídeo em `processing` com MP4 válido no storage termina `ready` com `duration_seconds`, `metadata`, `thumbnail_key` e `processed_at` preenchidos, e o objeto `videos/{id}/thumbnail.jpg` existe com `Content-Type: image/jpeg`
- Processar um vídeo já `ready` não altera a linha nem o storage
- Objeto que não é vídeo leva o vídeo a `failed` com `failure_reason = "INVALID_MEDIA"`, sem nova tentativa
- Erro transitório na última tentativa leva o vídeo a `failed` com `failure_reason = "PROCESSING_FAILED"`; em tentativas anteriores o vídeo continua `processing` e o erro é relançado

---

### SI-03.14 — Worker de vídeo como serviço próprio no Compose

**Description:** Sobe o processamento num processo e container separados da API (`video-worker`), reaproveitando entidade, config e contrato da fila, e prova o fluxo completo upload → worker → streaming na infraestrutura real.

**Technical actions:**

1. Criar `src/worker.module.ts` — `ConfigModule.forRoot` (mesmos `load` e `envValidationSchema` da API), `TypeOrmModule.forRootAsync` (mesma fábrica de `databaseConfig`, `autoLoadEntities`, `synchronize: false`), `BullModule.forRootAsync` (`queueConfig`) e `VideoProcessingModule` — sem HTTP e sem `AuthModule` (per `phase-03-videos/TD-06`, `phase-01-configuracao-base/TD-04`)
2. Criar `src/worker.ts` — `NestFactory.createApplicationContext(WorkerModule)` com `enableShutdownHooks()` (per `phase-03-videos/TD-06`)
3. `package.json` — scripts `start:worker:dev` (`node --watch -r ts-node/register src/worker.ts`, com `TS_NODE_TRANSPILE_ONLY=true`) e `start:worker` (`node dist/worker`)
4. `compose.yaml` — serviço `video-worker` (mesmo build `Dockerfile.dev`, bind mount do projeto, `command: npm run start:worker:dev`, `restart: unless-stopped`, sem porta publicada, dependendo de `db` e `redis` healthy e de `minio-init` concluído) (per `phase-03-videos/TD-06`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Integration: o contexto sobe com DB e Redis reais e resolve `VideoProcessingProcessor` | `src/worker.module.integration-spec.ts` |
| Fluxo upload → worker → stream | E2E (Compose real, worker do serviço `video-worker`): vídeo enviado pela API chega a `ready` e o stream responde 206 | `test/video-processing.e2e-spec.ts` |

**Dependencies:** SI-03.13 (processor), SI-03.10 e SI-03.11 (endpoints usados no fluxo)

**Acceptance criteria:**

- `docker compose up -d` sobe `video-worker` junto da stack e o log mostra o worker escutando a fila `video-processing`
- `docker compose ps` mostra `video-worker` em execução sem porta HTTP publicada
- Um vídeo enviado só pela API (`POST /videos` → `PUT` das partes → `POST /videos/{slug}/upload/complete`) chega a `ready` pelo worker do Compose, com `duration_seconds` e thumbnail
- Depois de `ready`, a URL de `GET /videos/{slug}/stream` com `Range: bytes=0-1023` retorna `206`

---

### SI-03.15 — Contrato OpenAPI dos endpoints de vídeo e sincronização com o next-frontend

**Description:** Regenera o `openapi.json` commitado com os endpoints de vídeo e sincroniza a cópia e os tipos gerados do `next-frontend`, sem mudança de UI (resolve IC-1).

**Technical actions:**

1. `docker compose exec nestjs-api npm run openapi:export` → atualiza `nestjs-project/openapi.json` com os endpoints `/videos*` (per `openapi-docs-nestjs/TD-02`)
2. Estender `src/openapi-export.integration-spec.ts` — endpoints de vídeo exigem `access-token`, têm `summary` e respostas de erro referenciando `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-01`)
3. Rodar `scripts/sync-openapi.sh` na raiz do repositório e `npm run openapi:types` no `next-frontend` para regenerar `next-frontend/lib/api/types.gen.ts` (per `next-frontend-openapi-typing/TD-02`, `next-frontend-openapi-typing/TD-03`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `exportSpec` | Integration: endpoints de vídeo documentados com segurança, summary e envelope de erro | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.10, SI-03.11 — todos os endpoints de vídeo existem

**Acceptance criteria:**

- `nestjs-project/openapi.json` contém os 9 endpoints de vídeo, cada um com `summary`, segurança `access-token` e respostas de erro referenciando `ApiErrorEnvelope`
- `next-frontend/openapi.json` é idêntico a `nestjs-project/openapi.json`
- Rodar `npm run openapi:types` de novo no `next-frontend` não altera `lib/api/types.gen.ts`

---

### SI-03.16 — Documentação: CLAUDE.md, README, guia de testes e diagrama de arquitetura

**Description:** Atualiza a fundação de IA e a documentação para refletir o estado real do código depois da fase: módulo de vídeos, endpoints, fila/worker, storage e a estratégia de testes com infraestrutura real.

**Technical actions:**

1. `CLAUDE.md` (raiz) — seção de vídeos: arquitetura com Message Queue = BullMQ/Redis e worker `video-worker`, fluxo de upload direto ao storage, status e endpoints; exceção documentada de `S3_PUBLIC_ENDPOINT` (URL para o browser, não host entre containers) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`, `phase-03-videos/TD-06`)
2. `nestjs-project/CLAUDE.md` — serviços novos do Compose (`redis`, `minio`, `minio-init`, `video-worker`), verificação de prontidão, comandos do worker e isolamento de testes (prefixo de fila, chaves únicas, fixture via lavfi) (per `phase-03-videos/TD-12`)
3. `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` — Object Storage passa a ser MinIO real; Message Queue registra BullMQ/Redis com prefixo de teste; Video Worker/FFmpeg real (per `phase-03-videos/TD-12`)
4. `docs/diagrams/software-arch.mermaid` e `README.md` — fila `TBD` → BullMQ + Redis; Fase 03 nas funcionalidades implementadas e serviços/portas novos

**Tests:** _(empty — documentation only)_

**Dependencies:** SI-03.14, SI-03.15 — documenta o estado final

**Acceptance criteria:**

- Todo arquivo, comando, serviço e endpoint citado nos `CLAUDE.md` existe no código e no `compose.yaml`
- O diagrama de arquitetura não tem mais a fila como `TBD`
- O guia de testes não recomenda mais filesystem local para object storage

---

## Technical Specifications

### Data Model

#### Video

| Field | Type | Constraints | Notes |
|-------|------|-------------|-------|
| id | uuid | PK | Gerado na aplicação (`crypto.randomUUID()`) antes do insert, para compor `source_key` |
| channel_id | uuid | FK → channels.id, not null | Canal dono do vídeo |
| slug | varchar(11) | unique, not null | Identificador da URL única: 8 bytes de `crypto.randomBytes` em base64url (per `phase-03-videos/TD-09`) |
| title | varchar(100) | not null | Opcional no início do upload; padrão = nome do arquivo sem extensão (per `phase-03-videos/TD-03`, AMB-1) |
| status | enum `videos_status_enum` | not null, default `'draft'`, values: `'draft'`, `'processing'`, `'ready'`, `'failed'` | Ciclo de upload/processamento; publicação fica na Fase 04 (per `phase-03-videos/TD-04`) |
| original_file_name | varchar(255) | not null | Nome enviado pelo cliente; usado no título padrão e no `Content-Disposition` do download |
| mime_type | varchar(100) | not null | `video/*` declarado no início do upload |
| file_size_bytes | bigint | not null | Tamanho declarado; mapeado para `number` (≤ 10 GiB < 2^53) |
| source_key | varchar(255) | not null | `videos/{id}/source` (per `phase-03-videos/TD-02`) |
| upload_id | varchar(255) | nullable | `UploadId` do multipart; `null` depois de concluir (per `phase-03-videos/TD-03`) |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnail.jpg` quando `ready` (per `phase-03-videos/TD-08`) |
| duration_seconds | double precision | nullable | Duração extraída pelo ffprobe (per `phase-03-videos/TD-07`, AMB-2) |
| metadata | jsonb | nullable | `{ format_name, size_bytes, bit_rate, width, height, video_codec, audio_codec, frame_rate }` (per `phase-03-videos/TD-07`, AMB-2) |
| failure_reason | varchar(255) | nullable | `INVALID_MEDIA` ou `PROCESSING_FAILED` quando `failed` (per `phase-03-videos/TD-04`) |
| processed_at | timestamp | nullable | Momento em que o vídeo chegou a `ready` ou `failed` |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** `Video` → `Channel` (many-to-one via `channel_id`); `Channel` → `Video` (one-to-many, lado inverso — sem coluna nova em `channels`)
**Indexes:** unique em `slug`; índice em `channel_id`

**Status transitions** (updates condicionais `UPDATE ... WHERE id = :id AND status = :expected`, per `phase-03-videos/TD-04`):

| From | To | Who | When |
|------|----|-----|------|
| — | `draft` | API | `POST /videos` cria o rascunho e o multipart upload |
| `draft` | `processing` | API | `POST /videos/{slug}/upload/complete` conclui o multipart e enfileira o job |
| `processing` | `ready` | Worker | ffprobe + thumbnail concluídos |
| `processing` | `failed` | Worker | mídia inválida (sem retry) ou tentativas esgotadas |
| `draft` | _(removido)_ | API | `DELETE /videos/{slug}/upload` aborta o multipart e apaga o rascunho |

**Object storage layout** (bucket privado único `S3_BUCKET`, per `phase-03-videos/TD-02`): `videos/{id}/source` (arquivo original, multipart) e `videos/{id}/thumbnail.jpg` (JPEG gerado pelo worker).

### API Contracts

Todos os endpoints exigem `Authorization: Bearer <access_token>` e só respondem ao dono do canal do vídeo (per `phase-03-videos/TD-11`). `{slug}` é o identificador de 11 caracteres base64url (per `phase-03-videos/TD-09`). O formato de erro é o herdado `{ statusCode, error, message }` (per `phase-02-auth/TD-07`).

**VideoResponse** (usado por vários endpoints):

- slug: string (11 chars)
- title: string
- status: `"draft" | "processing" | "ready" | "failed"`
- file_name: string
- mime_type: string
- file_size: number (bytes)
- duration_seconds: number | null
- metadata: `{ format_name: string, size_bytes: number, bit_rate: number | null, width: number, height: number, video_codec: string, audio_codec: string | null, frame_rate: number | null }` | null
- failure_reason: `"INVALID_MEDIA" | "PROCESSING_FAILED"` | null
- created_at: string (ISO 8601)
- updated_at: string (ISO 8601)
- processed_at: string (ISO 8601) | null

---

#### POST /videos (SI-03.10)

Inicia o upload: cria o multipart no storage e pré-cadastra o vídeo como `draft` (per `phase-03-videos/TD-03`).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer <access_token>

**Request body:**
- file_name: string, required — 1 a 255 caracteres
- file_size: integer, required — ≥ 1 byte; teto `VIDEO_MAX_UPLOAD_BYTES` (padrão 10737418240) verificado no serviço
- mime_type: string, required — `video/<subtype>` (regex `^video\/[\w.+-]+$`)
- title: string, optional — 1 a 100 caracteres; ausente → nome do arquivo sem extensão

**Response 201:**
- video: VideoResponse (status `draft`)
- upload: `{ part_size: number, part_count: number }` — `part_count = ceil(file_size / part_size)`; `part_size` = `VIDEO_UPLOAD_PART_SIZE_BYTES` (padrão 64 MiB)

**Error responses:**
- 400 VALIDATION_ERROR: body inválido
- 401: token ausente ou inválido
- 404 CHANNEL_NOT_FOUND: usuário autenticado sem canal
- 413 VIDEO_TOO_LARGE: `file_size` acima de `VIDEO_MAX_UPLOAD_BYTES`

---

#### POST /videos/{slug}/upload/part-urls (SI-03.10)

Assina URLs `PUT` para as partes pedidas; o cliente envia cada parte direto ao storage e guarda o `ETag` da resposta.

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer <access_token>

**Request body:**
- part_numbers: integer[], required — 1 a 100 itens, únicos, cada um ≥ 1; ≤ `part_count` verificado no serviço

**Response 200:**
- parts: `{ part_number: number, url: string }[]` — URL pré-assinada de `UploadPart`, host = `S3_PUBLIC_ENDPOINT`
- expires_in: number (segundos, `VIDEO_UPLOAD_URL_TTL_SECONDS`, padrão 900)

**Error responses:**
- 400 VALIDATION_ERROR: body inválido ou `{slug}` fora do formato
- 400 INVALID_UPLOAD_PART: número de parte acima de `part_count`
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 VIDEO_NOT_UPLOADING: vídeo fora de `draft`

---

#### GET /videos/{slug}/upload (SI-03.10)

Estado do upload para retomar após falha de conexão: lista as partes já gravadas no storage (`ListParts`).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- part_size: number
- part_count: number
- uploaded_parts: `{ part_number: number, size: number, etag: string }[]` — ordenado por `part_number`

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 VIDEO_NOT_UPLOADING: vídeo fora de `draft`

---

#### POST /videos/{slug}/upload/complete (SI-03.10)

Confere as partes gravadas, conclui o multipart, move o vídeo para `processing` e enfileira o processamento (per `phase-03-videos/TD-05`). Idempotente: chamado de novo com o vídeo em `processing`, reenfileira com o mesmo `jobId` (no-op) e devolve o vídeo.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- VideoResponse (status `processing`)

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 UPLOAD_INCOMPLETE: falta alguma parte entre 1 e `part_count`
- 409 UPLOAD_SIZE_MISMATCH: soma dos tamanhos das partes ≠ `file_size` declarado
- 409 VIDEO_NOT_UPLOADING: vídeo em `ready` ou `failed`

---

#### DELETE /videos/{slug}/upload (SI-03.10)

Cancela o upload: aborta o multipart no storage e remove o rascunho.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 204:** No content.

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 VIDEO_NOT_UPLOADING: vídeo fora de `draft`

---

#### GET /videos/{slug} (SI-03.11)

Detalhes e status atual do vídeo (reflete o ciclo `draft → processing → ready | failed`).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- VideoResponse

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal

---

#### GET /videos/{slug}/stream (SI-03.11)

Reprodução por streaming: redireciona para uma URL `GET` pré-assinada de curta duração; o storage responde `Range` com `206 Partial Content` (per `phase-03-videos/TD-10`).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 302:**
- Location: URL pré-assinada (host `S3_PUBLIC_ENDPOINT`, `response-content-type` = `mime_type`, validade `VIDEO_PLAYBACK_URL_TTL_SECONDS`, padrão 300)

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo fora de `ready`

---

#### GET /videos/{slug}/download (SI-03.11)

Download do arquivo original: mesmo modelo do streaming, com `response-content-disposition=attachment; filename="<file_name>"` (per `phase-03-videos/TD-10`).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 302:**
- Location: URL pré-assinada com `Content-Disposition: attachment`

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo fora de `ready`

---

#### GET /videos/{slug}/thumbnail (SI-03.11)

Thumbnail gerada pelo worker (per `phase-03-videos/TD-08`).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 302:**
- Location: URL pré-assinada de `videos/{id}/thumbnail.jpg` (`image/jpeg`)

**Error responses:**
- 400 VALIDATION_ERROR: `{slug}` fora do formato
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo fora de `ready`

---

#### Validation Rules — Videos

- `file_name`: required, string, 1–255 caracteres
- `file_size`: required, integer, ≥ 1
- `mime_type`: required, string, `^video\/[\w.+-]+$`
- `title`: optional, string, 1–100 caracteres
- `part_numbers`: required, array de 1 a 100 inteiros únicos, cada um ≥ 1
- `{slug}` (path): `^[A-Za-z0-9_-]{11}$`

### Authorization Matrix

Nesta fase, só o dono acessa qualquer operação de vídeo; publicação/visibilidade (Fase 04) e acesso anônimo (Fase 05) vão ampliar a regra (per `phase-03-videos/TD-11`). Quem não é dono recebe `404 VIDEO_NOT_FOUND`, sem confirmar que o slug existe. O guard JWT global continua valendo (per `phase-02-auth/TD-02`): nenhum endpoint de vídeo leva `@Public()`.

| Endpoint | Anonymous | Authenticated (não dono) | Owner |
|----------|-----------|--------------------------|-------|
| POST /videos | ✗ (401) | ✓ (cria no próprio canal) | ✓ |
| POST /videos/{slug}/upload/part-urls | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{slug}/upload | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/{slug}/upload/complete | ✗ (401) | ✗ (404) | ✓ |
| DELETE /videos/{slug}/upload | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{slug} | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{slug}/stream | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{slug}/download | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{slug}/thumbnail | ✗ (401) | ✗ (404) | ✓ |

### Error Catalog

**Error response format:** herdado da Fase 02 (per `phase-02-auth/TD-07`): `{ statusCode: number, error: string, message: string }`, com `error` = código de domínio; erros de validação usam `error: "VALIDATION_ERROR"` e `message: string[]`. As exceções novas estendem `DomainException` em `src/common/exceptions/domain.exception.ts` e são mapeadas pelo `DomainExceptionFilter` existente.

| errorCode | HTTP | Message | Trigger |
|-----------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Slug inexistente ou de um canal que não é do usuário autenticado |
| CHANNEL_NOT_FOUND | 404 | Channel not found | Usuário autenticado sem canal (quebra do invariante da Fase 02) em `POST /videos` |
| VIDEO_TOO_LARGE | 413 | Video exceeds the maximum upload size | `POST /videos` com `file_size` > `VIDEO_MAX_UPLOAD_BYTES` |
| INVALID_UPLOAD_PART | 400 | Invalid upload part number | `POST /videos/{slug}/upload/part-urls` com número de parte > `part_count` |
| VIDEO_NOT_UPLOADING | 409 | Video is not accepting uploads | Operação de upload (part-urls, status, abort) com vídeo fora de `draft`; `complete` com vídeo em `ready`/`failed` |
| UPLOAD_INCOMPLETE | 409 | Upload has missing parts | `POST /videos/{slug}/upload/complete` sem todas as partes 1..`part_count` gravadas |
| UPLOAD_SIZE_MISMATCH | 409 | Uploaded size does not match the declared size | `POST /videos/{slug}/upload/complete` com soma das partes ≠ `file_size` |
| VIDEO_NOT_READY | 409 | Video is not ready | `stream`, `download` ou `thumbnail` com vídeo fora de `ready` |

**Processing failure reasons** (gravados em `videos.failure_reason`, não são respostas HTTP — per `phase-03-videos/TD-04`):

| failure_reason | Trigger | Retry |
|----------------|---------|-------|
| INVALID_MEDIA | ffprobe não reconhece o arquivo ou não há stream de vídeo / duração | Não — `UnrecoverableError` |
| PROCESSING_FAILED | Erro transitório (storage, ffmpeg) persistiu até a última tentativa | Sim — 3 tentativas com backoff exponencial antes de falhar |

### Events/Messages

#### video-processing / process-video

**Payload:**

```json
{ "videoId": "uuid" }
```

**Queue:** `video-processing` (BullMQ, Redis, prefixo `QUEUE_PREFIX`) — job name `process-video` (per `phase-03-videos/TD-01`)
**Producer:** `VideoProcessingQueue` chamado por `VideosService.completeUpload` na API (per `phase-03-videos/TD-05`)
**Consumer:** `VideoProcessingProcessor` no serviço `video-worker` do Compose (per `phase-03-videos/TD-06`)
**Trigger:** o multipart foi concluído e o vídeo passou de `draft` para `processing`
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-01`). `jobId = videoId` deduplica o enfileiramento; `attempts: 3`, `backoff: { type: 'exponential', delay: 1000 }`; mídia inválida lança `UnrecoverableError` (sem retry). O consumidor é idempotente: só age quando o vídeo está em `processing` (vídeo ausente ou já `ready`/`failed` → no-op) e as transições `processing → ready | failed` são condicionais (per `phase-03-videos/TD-04`).
**Processing steps:** URL `GET` pré-assinada pelo endpoint interno → `ffprobe` (JSON de formato e streams) → frame em 10% da duração via `ffmpeg -ss … -frames:v 1` → `PutObject` de `videos/{id}/thumbnail.jpg` → `ready` com `duration_seconds`, `metadata`, `thumbnail_key`, `processed_at` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`).

---

## Dependency Map

```
SI-03.1 (root — infra Docker)
├── SI-03.2 — depends on SI-03.1 (chaves e serviços do Compose)
│   ├── SI-03.3 — depends on SI-03.2 (storageConfig + SDK)
│   └── SI-03.4 — depends on SI-03.2 (app sobe com as configs para gerar a migration)
│       ├── SI-03.5 — depends on SI-03.4 (tabela videos)
│       └── SI-03.7 — depends on SI-03.4 (VideosModule)
└── SI-03.12 — depends on SI-03.1 (FFmpeg) + SI-03.3 (URL pré-assinada)
SI-03.6 (root, independente — exceções + ChannelsService.findByUserId)

SI-03.3 + SI-03.5 + SI-03.6 + SI-03.7
└── SI-03.8 — serviço de upload
    ├── SI-03.9 — serviço de entrega (mesmo VideosService)
    │   └── SI-03.11 — endpoints de leitura/entrega (+ SI-03.10, mesmo controller)
    └── SI-03.10 — endpoints de upload

SI-03.5 + SI-03.7 + SI-03.12
└── SI-03.13 — processamento no worker
    └── SI-03.14 — worker no Compose (+ SI-03.10, SI-03.11 para o fluxo E2E)

SI-03.10 + SI-03.11
└── SI-03.15 — OpenAPI + sync do next-frontend

SI-03.14 + SI-03.15
└── SI-03.16 — documentação
```

Linearized implementation order: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11 → SI-03.12 → SI-03.13 → SI-03.14 → SI-03.15 → SI-03.16

---

## Deliverables

- [ ] SI-03.1 — Infraestrutura Docker: Redis, MinIO, bucket e FFmpeg
- [ ] SI-03.2 — Dependências e namespaces de configuração de storage, fila e vídeo
- [ ] SI-03.3 — Módulo de storage (S3/MinIO): multipart, URLs pré-assinadas e objetos
- [ ] SI-03.4 — Entidade Video, relação com Channel e migration CreateVideos
- [ ] SI-03.5 — Repositório de vídeos: slug único e transições de status condicionais
- [ ] SI-03.6 — Exceções de domínio de vídeo e busca do canal do usuário
- [ ] SI-03.7 — Fila de processamento: conexão BullMQ e produtor de jobs
- [ ] SI-03.8 — Serviço de vídeos: sessão de upload (rascunho, partes, conclusão, cancelamento)
- [ ] SI-03.9 — Serviço de vídeos: leitura e entrega (detalhes, streaming, download, thumbnail)
- [ ] SI-03.10 — Endpoints de upload: POST /videos e /videos/{slug}/upload/*
- [ ] SI-03.11 — Endpoints de leitura e entrega: GET /videos/{slug}, stream, download e thumbnail
- [ ] SI-03.12 — Extração de mídia com FFmpeg: ffprobe e frame da thumbnail
- [ ] SI-03.13 — Processamento do vídeo no worker: serviço e processor BullMQ
- [ ] SI-03.14 — Worker de vídeo como serviço próprio no Compose
- [ ] SI-03.15 — Contrato OpenAPI dos endpoints de vídeo e sincronização com o next-frontend
- [ ] SI-03.16 — Documentação: CLAUDE.md, README, guia de testes e diagrama de arquitetura

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`cd nestjs-project && docker compose exec nestjs-api npm run build`)
