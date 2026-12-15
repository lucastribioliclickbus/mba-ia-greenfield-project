import { randomBytes, randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { presignedRequest } from '../test/presigned-request';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const MIN_PART_SIZE = 5 * 1024 * 1024;
const URL_TTL_SECONDS = 300;

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  const createdKeys: string[] = [];

  const newKey = (name: string): string => {
    const key = `test/${randomUUID()}/${name}`;
    createdKeys.push(key);
    return key;
  };

  const uploadPart = async (
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ) => {
    const url = await storage.presignUploadPart(
      key,
      uploadId,
      partNumber,
      URL_TTL_SECONDS,
    );
    return presignedRequest(url, { method: 'PUT', body });
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await storage.deleteObjects(createdKeys);
    await module.close();
  });

  describe('multipart upload', () => {
    it('accepts a part through the presigned URL and lists it with number, size and ETag', async () => {
      const key = newKey('source');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      const body = randomBytes(1024);

      const response = await uploadPart(key, uploadId, 1, body);

      expect(response.status).toBe(200);
      expect(response.headers.etag).toBeDefined();
      const parts = await storage.listUploadedParts(key, uploadId);
      expect(parts).toEqual([
        { partNumber: 1, size: 1024, etag: response.headers.etag },
      ]);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('completes the upload into an object whose size is the sum of the parts', async () => {
      const key = newKey('source');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      const first = randomBytes(MIN_PART_SIZE);
      const second = randomBytes(100);
      await uploadPart(key, uploadId, 2, second);
      await uploadPart(key, uploadId, 1, first);

      const parts = await storage.listUploadedParts(key, uploadId);
      await storage.completeMultipartUpload(key, uploadId, parts);

      const url = await storage.presignPublicGet(key, {
        expiresIn: URL_TTL_SECONDS,
      });
      const response = await presignedRequest(url, {
        headers: { range: 'bytes=0-0' },
      });
      expect(parts.map((part) => part.partNumber)).toEqual([1, 2]);
      expect(response.status).toBe(206);
      expect(response.headers['content-range']).toBe(
        `bytes 0-0/${MIN_PART_SIZE + 100}`,
      );
    });

    it('fails to list parts of an aborted upload with NoSuchUpload', async () => {
      const key = newKey('source');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      await uploadPart(key, uploadId, 1, randomBytes(10));

      await storage.abortMultipartUpload(key, uploadId);

      await expect(
        storage.listUploadedParts(key, uploadId),
      ).rejects.toMatchObject({ name: 'NoSuchUpload' });
    });
  });

  describe('presigned GET', () => {
    const content = randomBytes(4096);
    let key: string;

    beforeAll(async () => {
      key = newKey('object.bin');
      await storage.putObject(key, content, 'video/mp4');
    });

    it('answers a Range request with 206 Partial Content', async () => {
      const url = await storage.presignPublicGet(key, {
        expiresIn: URL_TTL_SECONDS,
        contentType: 'video/mp4',
      });

      const response = await presignedRequest(url, {
        headers: { range: 'bytes=0-99' },
      });

      expect(response.status).toBe(206);
      expect(response.headers['content-range']).toBe(
        `bytes 0-99/${content.length}`,
      );
      expect(response.body).toEqual(content.subarray(0, 100));
      expect(response.headers['content-type']).toBe('video/mp4');
    });

    it('signs URLs for the public endpoint host', async () => {
      const url = await storage.presignPublicGet(key, {
        expiresIn: URL_TTL_SECONDS,
      });

      expect(new URL(url).origin).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT ?? '').origin,
      );
    });

    it('returns the requested Content-Disposition', async () => {
      const url = await storage.presignPublicGet(key, {
        expiresIn: URL_TTL_SECONDS,
        contentDisposition: 'attachment; filename="x.mp4"',
      });

      const response = await presignedRequest(url);

      expect(response.status).toBe(200);
      expect(response.headers['content-disposition']).toBe(
        'attachment; filename="x.mp4"',
      );
    });

    it('serves internal URLs signed for the Compose network endpoint', async () => {
      const url = await storage.presignInternalGet(key, URL_TTL_SECONDS);

      expect(new URL(url).origin).toBe(
        new URL(process.env.S3_ENDPOINT ?? '').origin,
      );
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(content);
    });
  });

  describe('deleteObjects', () => {
    it('removes the objects so a later GET returns 404', async () => {
      const key = newKey('to-delete.bin');
      await storage.putObject(key, randomBytes(16), 'application/octet-stream');

      await storage.deleteObjects([key]);

      const url = await storage.presignPublicGet(key, {
        expiresIn: URL_TTL_SECONDS,
      });
      const response = await presignedRequest(url);
      expect(response.status).toBe(404);
    });
  });
});
