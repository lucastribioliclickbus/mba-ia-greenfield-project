---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.11
target_file: nestjs-project/test/videos-stream.e2e-spec.ts
---

# Video Read and Delivery Endpoints Test Plan

## Application Overview

`GET /videos/{slug}` returns the video and its current status. `GET /videos/{slug}/stream`, `/download` and `/thumbnail` authorize the owner and answer `302` to a short-lived presigned storage URL; the storage itself serves `Range` requests with `206 Partial Content`, the download carries `Content-Disposition: attachment`, and the thumbnail is a JPEG. Only `ready` videos can be streamed, downloaded or have their thumbnail fetched.

## Test Scenarios

### 1. GET /videos/{slug}

**Setup:** `beforeEach` deletes rows from `videos`, `refresh_tokens`, `verification_tokens`, `channels`, `users`; `Test.createTestingModule({ imports: [AppModule] })` with `queueConfig` overridden to an exclusive test prefix; global `ValidationPipe`, `DomainExceptionFilter` and `ValidationExceptionFilter` applied as in `main.ts`; throttler storage cleared; a confirmed owner logged in; a video arranged through the upload endpoints with a generated MP4 fixture (`src/test/video-fixture.ts`).

#### 1.1. returns-video-with-current-status

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. GET /videos/{slug} with the owner's token while the video is `draft`
    - expect: status 200
    - expect: body `slug` equals the slug, `status` is `"draft"`, `duration_seconds` is null

### 2. Delivery of a ready video

**Setup:** same as group 1; the arranged video is completed through the API, then moved to `ready` in the database (`duration_seconds`, `metadata`, `thumbnail_key`) and a JPEG is stored at `videos/{id}/thumbnail.jpg`, so the scenario does not depend on the worker container. Presigned URLs are executed with `src/test/presigned-request.ts`.

#### 2.1. streams-with-range-requests

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. GET /videos/{slug}/stream with the owner's token (no redirect follow)
    - expect: status 302
    - expect: `Location` points to the `S3_PUBLIC_ENDPOINT` host
  2. GET the `Location` URL with `Range: bytes=0-1023`
    - expect: status 206
    - expect: `Content-Range` starts with `bytes 0-1023/`
    - expect: `Content-Type` is `video/mp4`

#### 2.2. downloads-as-attachment

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. GET /videos/{slug}/download with the owner's token
    - expect: status 302
  2. GET the `Location` URL
    - expect: status 200
    - expect: `Content-Disposition` starts with `attachment` and contains the original file name

#### 2.3. serves-thumbnail-jpeg

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. GET /videos/{slug}/thumbnail with the owner's token
    - expect: status 302
  2. GET the `Location` URL
    - expect: status 200 with `Content-Type: image/jpeg`

### 3. Guards on delivery

**Setup:** same as group 1.

#### 3.1. rejects-stream-before-ready

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. GET /videos/{slug}/stream with the owner's token while the video is `draft`
    - expect: status 409
    - expect: body `error` is `"VIDEO_NOT_READY"`

#### 3.2. hides-video-from-other-users-and-anonymous

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. GET /videos/{slug} with a second confirmed user's token
    - expect: status 404 with `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/{slug}/download with the second user's token
    - expect: status 404 with `error: "VIDEO_NOT_FOUND"`
  3. GET /videos/{slug}/stream without `Authorization`
    - expect: status 401
