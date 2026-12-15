# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 16/16 completed

### SI-03.1 — Infraestrutura Docker: Redis, MinIO, bucket e FFmpeg
- **Status:** completed
- **Tests:** no tests — ACs verificados manualmente: `redis-cli ping` → `PONG`; `minio-init` exit 0 e rerun exit 0; `mc ls` lista `streamtube-videos`; `ffprobe`/`ffmpeg` 5.1.9 no `nestjs-api`
- **Observations:**
  - MinIO não publica mais imagens Docker da edição community (`minio/minio` e `minio/mc` → 404 no Docker Hub); usadas as imagens mantidas `cgr.dev/chainguard/minio` e `cgr.dev/chainguard/minio-client` (distroless, sem shell — por isso o `minio` não tem healthcheck e o `minio-init` usa `restart: on-failure` + `MC_HOST_local`).
  - Porta 5432 do host estava ocupada por outro container local; criado `compose.override.yaml` local (fora do git, em `.git/info/exclude`) remapeando o Postgres para 5433 só no host.

### SI-03.2 — Dependências e namespaces de configuração de storage, fila e vídeo
- **Status:** completed
- **Tests:** 11/11 passing (env.validation.integration-spec.ts: 7 novos + 4 existentes); app.e2e-spec.ts 1/1 (`GET /` 200 com o `.env` novo)
- **Observations:**
  - `ioredis` instalado como `^5.11.1`, não `^6.2.0` como o plano previa: `typeorm@0.3.28` declara `peerOptional ioredis@^5.0.4` e a linha 6 quebra o `npm install` (ERESOLVE). A 5.x satisfaz o peer do bullmq v6 (`>=5.0.0`); `library-refs.md` atualizado.

### SI-03.3 — Módulo de storage (S3/MinIO): multipart, URLs pré-assinadas e objetos
- **Status:** completed
- **Tests:** 9/9 passing (storage.service.integration-spec.ts: 8 integração contra MinIO real; storage.module.spec.ts: 1)
- **Observations:**
  - `S3Client` configurado com `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'`: no SDK v3 atual o padrão `WHEN_SUPPORTED` assina um checksum CRC32 na URL de `UploadPart`, o que obrigaria o browser a enviar esse header (aws-sdk-js-v3#6810).
  - Primeira execução falhou por erro do próprio teste (URL assinada para `GET` usada com `HEAD`); corrigido para `GET` com `Range: bytes=0-0`.

### SI-03.4 — Entidade Video, relação com Channel e migration CreateVideos
- **Status:** completed
- **Tests:** 8/8 passing (video.entity.integration-spec.ts: 6; migrations.integration-spec.ts: 2, agora com CreateVideos); suíte completa 166/166 e e2e 52/52 sem regressão
- **Observations:**
  - Migration `1797297520739-CreateVideos` gerada pelo CLI e revisada (enum `videos_status_enum`, unique em `slug`, índice em `channel_id`, FK para `channels`).
  - O lado inverso `Channel.videos` (`@OneToMany`) obriga todo `DataSource` de teste que lista `Channel` a listar `Video`: as 10 specs com `ALL_ENTITIES` receberam `Video` (mudança mínima, sem refatorar os testes).
  - Criado `src/test/video-test-data.ts` (canal + vídeo de teste) para os próximos SIs.

### SI-03.5 — Repositório de vídeos: slug único e transições de status condicionais
- **Status:** completed
- **Tests:** 14/14 passing (video-slug.util.spec.ts: 2 unit; videos.repository.integration-spec.ts: 12 integração, incl. `markProcessing` concorrente com exatamente um vencedor)
- **Observations:**
  - `isUniqueViolationOn` extraído para `src/common/database/pg-errors.ts`. O `ChannelsService` tem um equivalente privado (`isPgUniqueViolationOnColumn`); migrá-lo para o util comum é refactor fora do escopo desta fase — tarefa separada.
  - `processed_at` usa `CURRENT_TIMESTAMP` do banco (sem relógio da aplicação), e `metadata` vai como valor parametrizado (serialização jsonb do driver).

### SI-03.6 — Exceções de domínio de vídeo e busca do canal do usuário
- **Status:** completed
- **Tests:** 19/19 passing (domain-exception.filter.spec.ts: 8 casos novos via `it.each` + 6 existentes; channels.service.integration-spec.ts: 2 novos + existentes)
- **Observations:** none

### SI-03.7 — Fila de processamento: conexão BullMQ e produtor de jobs
- **Status:** completed
- **Tests:** 4/4 passing (video-processing.queue.integration-spec.ts: 3 contra Redis real com prefixo exclusivo; videos.module.integration-spec.ts: 1); e2e 52/52 com o `AppModule` conectado ao Redis
- **Observations:**
  - `@nestjs/bullmq` instalado como `^11.0.5`, não `^12.0.2`: a linha 12 é ESM-only (`"type": "module"`) e quebra o Jest neste projeto CommonJS; a 11.0.5 é CJS e aceita `bullmq ^6` e Nest `^11`. `library-refs.md` atualizado.
  - O teste de compilação do módulo foi nomeado `videos.module.integration-spec.ts` (não `.spec.ts` como no plano): ele abre conexão com Postgres e Redis, e o `CLAUDE.md` do backend exige o sufixo de integração nesse caso.

### SI-03.8 — Serviço de vídeos: sessão de upload (rascunho, partes, conclusão, cancelamento)
- **Status:** completed
- **Tests:** 24/24 passing (videos.service.spec.ts: 17 unit; videos.service.integration-spec.ts: 5 integração com Postgres + MinIO + Redis reais; videos.module.integration-spec.ts: 1)
- **Observations:**
  - Conclusão confere partes e tamanho via `ListParts` antes de `CompleteMultipartUpload`, então um upload incompleto ou com tamanho divergente nunca vira objeto nem muda o status.
  - Se outra requisição já moveu o vídeo para `processing` (`markProcessing` → `false`), esta não enfileira de novo; a reentrada com o vídeo em `processing` reenfileira com o mesmo `jobId` (no-op), cobrindo falha de enfileiramento após a transição.

### SI-03.9 — Serviço de vídeos: leitura e entrega (detalhes, streaming, download, thumbnail)
- **Status:** completed
- **Tests:** 34/34 passing (videos.service.spec.ts: 26 unit, 9 novos de entrega; videos.service.integration-spec.ts: 8 integração, 3 novos — stream com `Range` → 206, download com `Content-Disposition` não-ASCII, thumbnail `image/jpeg`)
- **Observations:**
  - `Content-Disposition` do download usa `filename="<ASCII>"` + `filename*=UTF-8''<RFC 5987>`; caracteres de controle e aspas do nome enviado pelo cliente viram `_` no fallback ASCII, o que também impede injeção de header pela URL pré-assinada.

### SI-03.10 — Endpoints de upload: POST /videos e /videos/{slug}/upload/*
- **Status:** completed
- **Tests:** 9/9 passing (test/videos.e2e-spec.ts, gerado do spec `nestjs-project/specs/videos.plan.md` — 1 `test()` por cenário)
- **Observations:**
  - `src/test/video-fixture.ts` (MP4 via `ffmpeg -f lavfi`, arquivo temporário com `+faststart`) foi antecipado do SI-03.12 porque o Setup do spec já o usa.
  - Bootstrap E2E compartilhado em `test/support/videos-e2e.ts` (app com pipes/filtros do `main.ts`, usuário confirmado logado via `POST /auth/login`, limpeza de banco + objetos, prefixo de fila exclusivo opcional).
  - Helper `ApiErrorResponse(status, description)` em `src/common/openapi/` para não repetir `schema: { $ref: ApiErrorEnvelope }` em cada resposta de erro.
  - Achado fora do escopo: o `ThrottlerGuard` está registrado como `APP_GUARD` global no `AuthModule`, então o limite de 10 req/min por IP vale para todas as rotas (inclusive vídeo), não só para auth como descreve `phase-02-auth/TD-08`. Os E2E limpam o storage do throttler como os de auth; ajustar o escopo do guard é tarefa separada.

### SI-03.11 — Endpoints de leitura e entrega: GET /videos/{slug}, stream, download e thumbnail
- **Status:** completed
- **Tests:** 6/6 passing (test/videos-stream.e2e-spec.ts, gerado do spec `nestjs-project/specs/videos-stream.plan.md`; o stream segue o 302 e recebe 206 com `Content-Range` do MinIO)
- **Observations:**
  - Os endpoints de entrega usam `@Redirect()` retornando `{ url }`; o 302 é documentado no OpenAPI com o header `Location`.

### SI-03.12 — Extração de mídia com FFmpeg: ffprobe e frame da thumbnail
- **Status:** completed
- **Tests:** 9/9 passing (thumbnail-time.util.spec.ts: 4 unit; media-probe.service.integration-spec.ts: 5 com FFmpeg real lendo do MinIO por URL pré-assinada)
- **Observations:**
  - Classificação de falha decidida pela saída real do ffprobe: bytes não-vídeo → `Invalid data found when processing input` (vira `InvalidMediaError`, sem retry); falha HTTP do storage → `Server returned 403…` (erro transitório, relançado para retry).
  - `src/test/video-fixture.ts` já tinha sido criado no SI-03.10.
  - Uma execução falhou por asserção do teste (`toBeInstanceOf(Error)` com erro criado fora do realm do Jest); asserção trocada pela mensagem do ffprobe.

### SI-03.13 — Processamento do vídeo no worker: serviço e processor BullMQ
- **Status:** completed
- **Tests:** 49/49 passing no lote do SI (video-processing.service.spec.ts: 6 unit; video-processing.processor.spec.ts: 4 unit; video-processing.service.integration-spec.ts: 3 com Postgres + MinIO + FFmpeg reais; video-processing.module.integration-spec.ts: 1, com o `Worker` registrado; demais suites do diretório e `videos.service.spec.ts` sem regressão)
- **Observations:**
  - A política de falha ficou no `VideoProcessingService` (recebe `{ isLast }`); o processor só calcula a tentativa, loga com campos estruturados e traduz `InvalidMediaError` para `UnrecoverableError` do BullMQ.
  - Chaves de storage (`videoSourceKey`, `videoThumbnailKey`) e `THUMBNAIL_CONTENT_TYPE` centralizadas em `videos.constants.ts`, usadas pela API e pelo worker.
  - Teste de compilação nomeado `video-processing.module.integration-spec.ts` (abre Postgres e Redis), mesma regra do SI-03.7.

### SI-03.14 — Worker de vídeo como serviço próprio no Compose
- **Status:** completed
- **Tests:** worker.module.integration-spec.ts 1/1 (contexto sobe com Postgres e Redis reais e o `Worker` da fila roda); test/video-processing.e2e-spec.ts 2/2 contra o serviço `video-worker` do Compose (upload só pela API → `ready` com duração, metadados e thumbnail → stream 206; arquivo não-vídeo → `failed`/`INVALID_MEDIA`)
- **Observations:**
  - `docker compose ps` mostra `video-worker` em execução sem porta publicada; o log registra `worker.started` na fila `video-processing`. Em dev roda com `node --watch -r ts-node/register` (transpile-only) e recarrega sozinho quando o código muda.
  - O `WorkerModule` importa `UsersModule`: sem ele o `autoLoadEntities` não registra `User`, referenciado por `Channel`, e o TypeORM não sobe (na API isso vem pelo `AuthModule`).
  - Raízes de Config/TypeORM/BullMQ extraídas para `src/infrastructure/root-modules.ts` em commit de refactor separado, usadas pela API e pelo worker.
  - Achado e corrigido (commit `fix` separado): bytes aleatórios às vezes parecem um frame MP3 e o ffprobe falha com outra mensagem; o vídeo era retentado até `PROCESSING_FAILED`. A regra passou a tratar como transitório só falha de storage/rede/timeout; testes passaram a usar conteúdo não-vídeo fixo + um frame MP3 falso como regressão.
  - Achado e corrigido (commit `test` separado): `npm run test:e2e` rodava as suítes em paralelo, e as suítes de vídeo e de auth apagavam linhas umas das outras no banco compartilhado. `maxWorkers: 1` em `test/jest-e2e.json` e no Jest do `package.json`.

### SI-03.15 — Contrato OpenAPI dos endpoints de vídeo e sincronização com o next-frontend
- **Status:** completed
- **Tests:** 19/19 passing (openapi-export.integration-spec.ts: 9 operações de vídeo com `access-token`, summary e erros em `ApiErrorEnvelope`, + redirects 302 com `Location`, + 8 existentes); codegen do front idempotente (segunda execução sem diff)
- **Observations:**
  - `next-frontend/lib/api/types.gen.ts` regenerado com `openapi-typescript@7.13.0` (versão do lockfile) num container Node descartável, sem instalar as dependências do front.
  - Fora do escopo: `next-frontend/.gitignore` ignora `openapi.json`, embora `next-frontend-openapi-typing/TD-02` fale em cópia commitada, e o workflow `.github/workflows/openapi-freshness.yml` citado no `next-frontend/CLAUDE.md` não existe no repositório. A sincronização foi feita (cópia local + tipos), mas só os tipos ficam versionados.

### SI-03.16 — Documentação: CLAUDE.md, README, guia de testes e diagrama de arquitetura
- **Status:** completed
- **Tests:** no tests — checagem automática das referências: 42 caminhos e scripts `npm run` citados em `CLAUDE.md`, `nestjs-project/CLAUDE.md` e `README.md` existem no repositório
- **Observations:**
  - `CLAUDE.md` raiz: seção "Videos (Phase 03)", arquitetura com BullMQ/Redis e worker, exceção documentada do `S3_PUBLIC_ENDPOINT` na regra de Docker Networking; corrigido o trecho que dizia que o `next-frontend` não estava inicializado.
  - `nestjs-project/CLAUDE.md`: serviços novos, verificação de prontidão (Redis, `minio-init`, `video-worker`), comandos do worker, testes seriais e isolamento de fila/storage/FFmpeg, módulos e os dois entrypoints.
  - Guia de testes (`external-systems.md`, `SKILL.md`, `artifacts/services.md`): Object Storage passa a ser MinIO real; fila BullMQ com prefixo de teste; seção de FFmpeg.
  - `docs/diagrams/software-arch.mermaid`: fila `TBD` → BullMQ on Redis; upload e streaming direto no storage por URL pré-assinada.
  - Achado e corrigido (commit `fix` separado): o `docker compose` não lia o `.env.example` por causa do `MAIL_FROM` sem aspas no valor inteiro; o README agora orienta `cp .env.example .env` e isso funciona.
