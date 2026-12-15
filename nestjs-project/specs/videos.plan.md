---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: nestjs-project/test/videos.e2e-spec.ts
---

# Video Upload Endpoints Test Plan

## Application Overview

`POST /videos` starts a direct-to-storage upload: it pre-registers the video as `draft` and opens an S3 multipart upload. The `/videos/{slug}/upload/*` endpoints sign part URLs, report the uploaded parts so a client can resume, complete the upload (moving the video to `processing` and enqueueing it) or cancel it. Every endpoint requires an access token and only answers to the owner of the video's channel; the API never receives video bytes.

## Test Scenarios

### 1. POST /videos

**Setup:** `beforeEach` deletes rows from `videos`, `refresh_tokens`, `verification_tokens`, `channels`, `users`; `Test.createTestingModule({ imports: [AppModule] })` with `queueConfig` overridden to an exclusive test prefix (the `video-worker` container never consumes these jobs); global `ValidationPipe`, `DomainExceptionFilter` and `ValidationExceptionFilter` applied as in `main.ts`; throttler storage cleared; a confirmed user logged in to obtain an access token.

#### 1.1. creates-draft-and-multipart-session

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. POST /videos with `Authorization: Bearer <token>` and body `{ file_name: "my-trip.mp4", file_size: 150000000, mime_type: "video/mp4" }`
    - expect: status 201
    - expect: `video.status` is `"draft"` and `video.slug` matches `^[A-Za-z0-9_-]{11}$`
    - expect: `video.title` is `"my-trip"` (file name without extension)
    - expect: `upload.part_count` equals `ceil(150000000 / upload.part_size)`

#### 1.2. rejects-missing-token

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. POST /videos without `Authorization` and a valid body
    - expect: status 401

#### 1.3. rejects-non-video-mime-type

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. POST /videos with a valid token and `mime_type: "image/png"`
    - expect: status 400
    - expect: body `error` is `"VALIDATION_ERROR"`

#### 1.4. rejects-file-above-size-limit

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. POST /videos with a valid token and `file_size: 10737418241`
    - expect: status 413
    - expect: body `error` is `"VIDEO_TOO_LARGE"`
    - expect: no row exists in `videos`

### 2. Upload session (`/videos/{slug}/upload/*`)

**Setup:** same as group 1, plus a draft created through `POST /videos` for a generated MP4 fixture (`src/test/video-fixture.ts`); presigned URLs are executed with `src/test/presigned-request.ts` (internal endpoint, original `Host` header).

#### 2.1. signs-part-urls-and-lists-uploaded-parts

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. POST /videos/{slug}/upload/part-urls with `{ part_numbers: [1] }`
    - expect: status 200
    - expect: `parts[0].part_number` is 1 and `parts[0].url` points to the `S3_PUBLIC_ENDPOINT` host
    - expect: `expires_in` is a positive number
  2. PUT the fixture bytes to `parts[0].url`
    - expect: storage answers 200 with an `ETag` header
  3. GET /videos/{slug}/upload
    - expect: status 200
    - expect: `uploaded_parts` has one item with `part_number: 1` and `size` equal to the fixture size

#### 2.2. completes-upload-and-moves-to-processing

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. Upload part 1 as in 2.1, then POST /videos/{slug}/upload/complete
    - expect: status 200
    - expect: body `status` is `"processing"`
    - expect: a `process-video` job with id = video id exists in the test-prefixed queue

#### 2.3. rejects-complete-with-missing-parts

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. POST /videos/{slug}/upload/complete without uploading any part
    - expect: status 409
    - expect: body `error` is `"UPLOAD_INCOMPLETE"`
    - expect: the video row is still `draft`

#### 2.4. hides-upload-from-other-users

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. Log in a second confirmed user and call GET /videos/{slug}/upload with that user's token
    - expect: status 404
    - expect: body `error` is `"VIDEO_NOT_FOUND"`
  2. POST /videos/{slug}/upload/part-urls with the second user's token
    - expect: status 404 with `error: "VIDEO_NOT_FOUND"`

#### 2.5. cancels-upload-and-removes-draft

**Covers AC:** #8
**Source:** auto
**Last sync:** 2026-12-15T01:10:28Z

**Steps:**
  1. DELETE /videos/{slug}/upload with the owner's token
    - expect: status 204
  2. GET /videos/{slug}/upload with the owner's token
    - expect: status 404 with `error: "VIDEO_NOT_FOUND"`
