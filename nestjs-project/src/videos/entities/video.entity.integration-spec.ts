import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { buildVideo, createChannel } from '../../test/video-test-data';
import { User } from '../../users/entities/user.entity';
import { VideoStatus } from '../video-status.enum';
import { Video, type VideoMetadata } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES, { synchronize: false });
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel(dataSource);
  });

  it('should default status to draft', async () => {
    const saved = await videoRepository.save(buildVideo(channel.id));

    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.status).toBe(VideoStatus.DRAFT);
  });

  it('should keep the application-generated id', async () => {
    const id = randomUUID();

    await videoRepository.save(buildVideo(channel.id, { id }));

    await expect(videoRepository.existsBy({ id })).resolves.toBe(true);
  });

  it('should enforce a unique slug', async () => {
    await videoRepository.save(buildVideo(channel.id, { slug: 'AAAAAAAAAAA' }));

    await expect(
      videoRepository.save(buildVideo(channel.id, { slug: 'AAAAAAAAAAA' })),
    ).rejects.toThrow(/duplicate key value violates unique constraint/);
  });

  it('should reject a channel_id that does not exist', async () => {
    await expect(
      videoRepository.save(buildVideo(randomUUID())),
    ).rejects.toThrow(/violates foreign key constraint/);
  });

  it('should map a 10 GiB bigint file size back to a number', async () => {
    const saved = await videoRepository.save(
      buildVideo(channel.id, { file_size_bytes: 10737418240 }),
    );

    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.file_size_bytes).toBe(10737418240);
  });

  it('should persist structured metadata as jsonb and nullable processing fields', async () => {
    const metadata: VideoMetadata = {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      size_bytes: 123456,
      bit_rate: 512000,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 30,
    };
    const saved = await videoRepository.save(
      buildVideo(channel.id, {
        metadata,
        duration_seconds: 12.5,
      }),
    );

    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.metadata).toEqual(metadata);
    expect(found.duration_seconds).toBe(12.5);
    expect(found.thumbnail_key).toBeNull();
    expect(found.failure_reason).toBeNull();
    expect(found.processed_at).toBeNull();
  });
});
