import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { VideoFailureReason, VideoStatus } from '../videos/video-status.enum';
import {
  THUMBNAIL_CONTENT_TYPE,
  videoThumbnailKey,
} from '../videos/videos.constants';
import { VideosRepository } from '../videos/videos.repository';
import { InvalidMediaError } from './invalid-media.error';
import { MediaProbeService } from './media-probe.service';
import { thumbnailTimeFor } from './thumbnail-time.util';

export enum ProcessingOutcome {
  READY = 'ready',
  SKIPPED = 'skipped',
}

export interface ProcessingAttempt {
  isLast: boolean;
}

@Injectable()
export class VideoProcessingService {
  constructor(
    private readonly videosRepository: VideosRepository,
    private readonly storage: StorageService,
    private readonly mediaProbe: MediaProbeService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async process(
    videoId: string,
    attempt: ProcessingAttempt,
  ): Promise<ProcessingOutcome> {
    try {
      return await this.extractAndStore(videoId);
    } catch (err) {
      if (err instanceof InvalidMediaError) {
        await this.videosRepository.markFailed(
          videoId,
          VideoFailureReason.INVALID_MEDIA,
        );
      } else if (attempt.isLast) {
        await this.videosRepository.markFailed(
          videoId,
          VideoFailureReason.PROCESSING_FAILED,
        );
      }
      throw err;
    }
  }

  private async extractAndStore(videoId: string): Promise<ProcessingOutcome> {
    const video = await this.videosRepository.findById(videoId);
    if (!video || video.status !== VideoStatus.PROCESSING) {
      return ProcessingOutcome.SKIPPED;
    }

    const sourceUrl = await this.storage.presignInternalGet(
      video.source_key,
      this.config.processingUrlTtlSeconds,
    );
    const { durationSeconds, metadata } =
      await this.mediaProbe.probe(sourceUrl);
    const frame = await this.mediaProbe.extractFrame(
      sourceUrl,
      thumbnailTimeFor(durationSeconds),
    );
    const thumbnailKey = videoThumbnailKey(video.id);
    await this.storage.putObject(thumbnailKey, frame, THUMBNAIL_CONTENT_TYPE);

    const moved = await this.videosRepository.markReady(video.id, {
      durationSeconds,
      metadata,
      thumbnailKey,
    });
    return moved ? ProcessingOutcome.READY : ProcessingOutcome.SKIPPED;
  }
}
