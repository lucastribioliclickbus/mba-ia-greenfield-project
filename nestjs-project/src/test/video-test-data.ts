import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource, DeepPartial } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';

export async function createChannel(dataSource: DataSource): Promise<Channel> {
  const suffix = randomUUID().slice(0, 8);
  const user = await dataSource.getRepository(User).save({
    email: `owner_${suffix}@example.com`,
    password: 'hashed',
    is_confirmed: true,
  });
  return dataSource.getRepository(Channel).save({
    name: `owner_${suffix}`,
    nickname: `owner_${suffix}`,
    user_id: user.id,
  });
}

export function buildVideo(
  channelId: string,
  overrides: DeepPartial<Video> = {},
): DeepPartial<Video> {
  const id = randomUUID();
  return {
    id,
    channel_id: channelId,
    slug: randomBytes(8).toString('base64url'),
    title: 'Fixture video',
    original_file_name: 'fixture.mp4',
    mime_type: 'video/mp4',
    file_size_bytes: 1024,
    source_key: `videos/${id}/source`,
    upload_id: 'upload-id',
    ...overrides,
  };
}
