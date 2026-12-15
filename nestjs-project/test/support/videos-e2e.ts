import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import * as argon2 from 'argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { Channel } from '../../src/channels/entities/channel.entity';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import queueConfig from '../../src/config/queue.config';
import { StorageService } from '../../src/storage/storage.service';
import { cleanAllTables } from '../../src/test/create-test-data-source';
import { presignedRequest } from '../../src/test/presigned-request';
import { User } from '../../src/users/entities/user.entity';
import { Video } from '../../src/videos/entities/video.entity';

const PASSWORD = 'password123';

export interface E2eAppOptions {
  queuePrefix?: string;
}

export interface AuthenticatedUser {
  userId: string;
  channelId: string;
  token: string;
}

export async function createE2eApp(
  options: E2eAppOptions = {},
): Promise<INestApplication<App>> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.queuePrefix) {
    builder
      .overrideProvider(queueConfig.KEY)
      .useValue({ ...queueConfig(), prefix: options.queuePrefix });
  }
  const moduleFixture = await builder.compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();
  return app;
}

export function clearThrottler(app: INestApplication<App>): void {
  app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();
}

export async function resetVideoData(
  app: INestApplication<App>,
): Promise<void> {
  const dataSource = app.get(DataSource);
  const videos = await dataSource.getRepository(Video).find();
  const keys = videos.flatMap((video) =>
    video.thumbnail_key
      ? [video.source_key, video.thumbnail_key]
      : [video.source_key],
  );
  await app.get(StorageService).deleteObjects(keys);
  await cleanAllTables(dataSource);
}

export async function createAuthenticatedUser(
  app: INestApplication<App>,
): Promise<AuthenticatedUser> {
  const dataSource = app.get(DataSource);
  const handle = `user_${randomUUID().slice(0, 8)}`;
  const email = `${handle}@example.com`;
  const user = await dataSource.getRepository(User).save({
    email,
    password: await argon2.hash(PASSWORD),
    is_confirmed: true,
  });
  const channel = await dataSource
    .getRepository(Channel)
    .save({ name: handle, nickname: handle, user_id: user.id });

  const response = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);

  return {
    userId: user.id,
    channelId: channel.id,
    token: (response.body as { access_token: string }).access_token,
  };
}

export async function startUpload(
  app: INestApplication<App>,
  token: string,
  content: Buffer,
  fileName = 'clip.mp4',
): Promise<string> {
  const response = await request(app.getHttpServer())
    .post('/videos')
    .set('Authorization', `Bearer ${token}`)
    .send({
      file_name: fileName,
      file_size: content.length,
      mime_type: 'video/mp4',
    })
    .expect(201);
  return (response.body as { video: { slug: string } }).video.slug;
}

export async function uploadSinglePart(
  app: INestApplication<App>,
  token: string,
  slug: string,
  content: Buffer,
): Promise<string> {
  const response = await request(app.getHttpServer())
    .post(`/videos/${slug}/upload/part-urls`)
    .set('Authorization', `Bearer ${token}`)
    .send({ part_numbers: [1] })
    .expect(200);
  const [part] = (response.body as { parts: { url: string }[] }).parts;
  const upload = await presignedRequest(part.url, {
    method: 'PUT',
    body: content,
  });
  return upload.headers.etag ?? '';
}
