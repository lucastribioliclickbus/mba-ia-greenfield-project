# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 3/16 completed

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
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.5 — Repositório de vídeos: slug único e transições de status condicionais
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.6 — Exceções de domínio de vídeo e busca do canal do usuário
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.7 — Fila de processamento: conexão BullMQ e produtor de jobs
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.8 — Serviço de vídeos: sessão de upload (rascunho, partes, conclusão, cancelamento)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.9 — Serviço de vídeos: leitura e entrega (detalhes, streaming, download, thumbnail)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.10 — Endpoints de upload: POST /videos e /videos/{slug}/upload/*
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.11 — Endpoints de leitura e entrega: GET /videos/{slug}, stream, download e thumbnail
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.12 — Extração de mídia com FFmpeg: ffprobe e frame da thumbnail
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.13 — Processamento do vídeo no worker: serviço e processor BullMQ
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.14 — Worker de vídeo como serviço próprio no Compose
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.15 — Contrato OpenAPI dos endpoints de vídeo e sincronização com o next-frontend
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.16 — Documentação: CLAUDE.md, README, guia de testes e diagrama de arquitetura
- **Status:** pending
- **Tests:** —
- **Observations:** none
