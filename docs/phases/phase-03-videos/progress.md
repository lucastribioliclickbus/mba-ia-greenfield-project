# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 1/16 completed

### SI-03.1 — Infraestrutura Docker: Redis, MinIO, bucket e FFmpeg
- **Status:** completed
- **Tests:** no tests — ACs verificados manualmente: `redis-cli ping` → `PONG`; `minio-init` exit 0 e rerun exit 0; `mc ls` lista `streamtube-videos`; `ffprobe`/`ffmpeg` 5.1.9 no `nestjs-api`
- **Observations:**
  - MinIO não publica mais imagens Docker da edição community (`minio/minio` e `minio/mc` → 404 no Docker Hub); usadas as imagens mantidas `cgr.dev/chainguard/minio` e `cgr.dev/chainguard/minio-client` (distroless, sem shell — por isso o `minio` não tem healthcheck e o `minio-init` usa `restart: on-failure` + `MC_HOST_local`).
  - Porta 5432 do host estava ocupada por outro container local; criado `compose.override.yaml` local (fora do git, em `.git/info/exclude`) remapeando o Postgres para 5433 só no host.

### SI-03.2 — Dependências e namespaces de configuração de storage, fila e vídeo
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.3 — Módulo de storage (S3/MinIO): multipart, URLs pré-assinadas e objetos
- **Status:** pending
- **Tests:** —
- **Observations:** none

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
