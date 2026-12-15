import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { isUniqueViolationOn } from '../common/database/pg-errors';
import { Video, type VideoMetadata } from './entities/video.entity';
import { generateVideoSlug } from './video-slug.util';
import { VideoFailureReason, VideoStatus } from './video-status.enum';

const MAX_SLUG_ATTEMPTS = 3;

export interface NewVideoDraft {
  id: string;
  channel_id: string;
  title: string;
  original_file_name: string;
  mime_type: string;
  file_size_bytes: number;
  source_key: string;
  upload_id: string;
}

export interface ProcessedVideoData {
  durationSeconds: number;
  metadata: VideoMetadata;
  thumbnailKey: string;
}

const now = (): string => 'CURRENT_TIMESTAMP';

@Injectable()
export class VideosRepository {
  constructor(
    @InjectRepository(Video)
    private readonly repository: Repository<Video>,
  ) {}

  async createDraft(draft: NewVideoDraft): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.repository.save(
          this.repository.create({
            ...draft,
            slug: generateVideoSlug(),
            status: VideoStatus.DRAFT,
          }),
        );
      } catch (err) {
        if (attempt >= MAX_SLUG_ATTEMPTS || !isUniqueViolationOn(err, 'slug')) {
          throw err;
        }
      }
    }
  }

  async findById(id: string): Promise<Video | null> {
    return this.repository.findOneBy({ id });
  }

  async findBySlugAndChannel(
    slug: string,
    channelId: string,
  ): Promise<Video | null> {
    return this.repository.findOneBy({ slug, channel_id: channelId });
  }

  async delete(id: string): Promise<void> {
    await this.repository.delete({ id });
  }

  async markProcessing(id: string): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: VideoStatus.DRAFT },
      { status: VideoStatus.PROCESSING, upload_id: null },
    );
    return result.affected === 1;
  }

  async markReady(id: string, data: ProcessedVideoData): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: data.durationSeconds,
        metadata: data.metadata,
        thumbnail_key: data.thumbnailKey,
        failure_reason: null,
        processed_at: now,
      },
    );
    return result.affected === 1;
  }

  async markFailed(id: string, reason: VideoFailureReason): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.FAILED,
        failure_reason: reason,
        processed_at: now,
      },
    );
    return result.affected === 1;
  }
}
