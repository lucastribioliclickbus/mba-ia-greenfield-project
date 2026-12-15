import { randomUUID } from 'node:crypto';
import { parse } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ChannelsService } from '../channels/channels.service';
import {
  InvalidUploadPartException,
  UploadIncompleteException,
  UploadSizeMismatchException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoNotUploadingException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import type { PartUrlsResponseDto } from './dto/part-urls-response.dto';
import type {
  UploadPlanDto,
  UploadSessionResponseDto,
} from './dto/upload-session-response.dto';
import type { UploadStatusResponseDto } from './dto/upload-status-response.dto';
import {
  toVideoResponse,
  type VideoResponseDto,
} from './dto/video-response.dto';
import type { Video } from './entities/video.entity';
import { VideoProcessingQueue } from './video-processing.queue';
import { VideoStatus } from './video-status.enum';
import { THUMBNAIL_CONTENT_TYPE, videoSourceKey } from './videos.constants';
import { VideosRepository } from './videos.repository';

const MAX_TITLE_LENGTH = 100;

interface UploadingVideo extends Video {
  upload_id: string;
}

interface ReadyVideo extends Video {
  thumbnail_key: string;
}

function titleFromFileName(fileName: string): string {
  return parse(fileName).name.slice(0, MAX_TITLE_LENGTH);
}

function attachmentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

@Injectable()
export class VideosService {
  constructor(
    private readonly channelsService: ChannelsService,
    private readonly videosRepository: VideosRepository,
    private readonly storage: StorageService,
    private readonly processingQueue: VideoProcessingQueue,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async createUpload(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<UploadSessionResponseDto> {
    if (dto.file_size > this.config.maxUploadBytes) {
      throw new VideoTooLargeException();
    }
    const channel = await this.channelsService.findByUserId(userId);
    const id = randomUUID();
    const sourceKey = videoSourceKey(id);
    const uploadId = await this.storage.createMultipartUpload(
      sourceKey,
      dto.mime_type,
    );

    let video: Video;
    try {
      video = await this.videosRepository.createDraft({
        id,
        channel_id: channel.id,
        title: dto.title ?? titleFromFileName(dto.file_name),
        original_file_name: dto.file_name,
        mime_type: dto.mime_type,
        file_size_bytes: dto.file_size,
        source_key: sourceKey,
        upload_id: uploadId,
      });
    } catch (err) {
      await this.storage.abortMultipartUpload(sourceKey, uploadId);
      throw err;
    }

    return { video: toVideoResponse(video), upload: this.uploadPlan(video) };
  }

  async requestPartUrls(
    userId: string,
    slug: string,
    partNumbers: number[],
  ): Promise<PartUrlsResponseDto> {
    const video = await this.findUploadingVideo(userId, slug);
    const { part_count } = this.uploadPlan(video);
    if (partNumbers.some((partNumber) => partNumber > part_count)) {
      throw new InvalidUploadPartException();
    }

    const expiresIn = this.config.uploadUrlTtlSeconds;
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storage.presignUploadPart(
          video.source_key,
          video.upload_id,
          partNumber,
          expiresIn,
        ),
      })),
    );
    return { parts, expires_in: expiresIn };
  }

  async getUploadStatus(
    userId: string,
    slug: string,
  ): Promise<UploadStatusResponseDto> {
    const video = await this.findUploadingVideo(userId, slug);
    const parts = await this.storage.listUploadedParts(
      video.source_key,
      video.upload_id,
    );
    return {
      ...this.uploadPlan(video),
      uploaded_parts: parts.map((part) => ({
        part_number: part.partNumber,
        size: part.size,
        etag: part.etag,
      })),
    };
  }

  async completeUpload(
    userId: string,
    slug: string,
  ): Promise<VideoResponseDto> {
    const video = await this.findOwnedVideo(userId, slug);
    if (video.status === VideoStatus.PROCESSING) {
      await this.processingQueue.enqueue(video.id);
      return toVideoResponse(video);
    }
    const uploading = this.asUploading(video);

    const parts = await this.storage.listUploadedParts(
      uploading.source_key,
      uploading.upload_id,
    );
    const { part_count } = this.uploadPlan(uploading);
    const uploadedNumbers = new Set(parts.map((part) => part.partNumber));
    for (let partNumber = 1; partNumber <= part_count; partNumber++) {
      if (!uploadedNumbers.has(partNumber)) {
        throw new UploadIncompleteException();
      }
    }
    const uploadedBytes = parts.reduce((total, part) => total + part.size, 0);
    if (uploadedBytes !== uploading.file_size_bytes) {
      throw new UploadSizeMismatchException();
    }

    await this.storage.completeMultipartUpload(
      uploading.source_key,
      uploading.upload_id,
      parts,
    );
    if (await this.videosRepository.markProcessing(uploading.id)) {
      await this.processingQueue.enqueue(uploading.id);
    }
    return toVideoResponse(await this.reload(uploading.id));
  }

  async abortUpload(userId: string, slug: string): Promise<void> {
    const video = await this.findUploadingVideo(userId, slug);
    await this.storage.abortMultipartUpload(video.source_key, video.upload_id);
    await this.videosRepository.delete(video.id);
  }

  async getVideo(userId: string, slug: string): Promise<VideoResponseDto> {
    return toVideoResponse(await this.findOwnedVideo(userId, slug));
  }

  async getStreamUrl(userId: string, slug: string): Promise<string> {
    const video = await this.findReadyVideo(userId, slug);
    return this.storage.presignPublicGet(video.source_key, {
      expiresIn: this.config.playbackUrlTtlSeconds,
      contentType: video.mime_type,
    });
  }

  async getDownloadUrl(userId: string, slug: string): Promise<string> {
    const video = await this.findReadyVideo(userId, slug);
    return this.storage.presignPublicGet(video.source_key, {
      expiresIn: this.config.playbackUrlTtlSeconds,
      contentType: video.mime_type,
      contentDisposition: attachmentDisposition(video.original_file_name),
    });
  }

  async getThumbnailUrl(userId: string, slug: string): Promise<string> {
    const video = await this.findReadyVideo(userId, slug);
    return this.storage.presignPublicGet(video.thumbnail_key, {
      expiresIn: this.config.playbackUrlTtlSeconds,
      contentType: THUMBNAIL_CONTENT_TYPE,
    });
  }

  private async findReadyVideo(
    userId: string,
    slug: string,
  ): Promise<ReadyVideo> {
    const video = await this.findOwnedVideo(userId, slug);
    if (video.status !== VideoStatus.READY || video.thumbnail_key === null) {
      throw new VideoNotReadyException();
    }
    return { ...video, thumbnail_key: video.thumbnail_key };
  }

  private uploadPlan(video: Video): UploadPlanDto {
    const partSize = this.config.uploadPartSizeBytes;
    return {
      part_size: partSize,
      part_count: Math.ceil(video.file_size_bytes / partSize),
    };
  }

  private async findOwnedVideo(userId: string, slug: string): Promise<Video> {
    const channel = await this.channelsService.findByUserId(userId);
    const video = await this.videosRepository.findBySlugAndChannel(
      slug,
      channel.id,
    );
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async findUploadingVideo(
    userId: string,
    slug: string,
  ): Promise<UploadingVideo> {
    return this.asUploading(await this.findOwnedVideo(userId, slug));
  }

  private asUploading(video: Video): UploadingVideo {
    if (video.status !== VideoStatus.DRAFT || video.upload_id === null) {
      throw new VideoNotUploadingException();
    }
    return { ...video, upload_id: video.upload_id };
  }

  private async reload(id: string): Promise<Video> {
    const video = await this.videosRepository.findById(id);
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }
}
