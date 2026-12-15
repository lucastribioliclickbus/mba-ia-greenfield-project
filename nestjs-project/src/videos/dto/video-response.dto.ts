import { ApiProperty } from '@nestjs/swagger';
import type { Video } from '../entities/video.entity';
import { VideoFailureReason, VideoStatus } from '../video-status.enum';

export class VideoMetadataDto {
  @ApiProperty({ example: 'mov,mp4,m4a,3gp,3g2,mj2' })
  format_name: string;

  @ApiProperty({ example: 157286400 })
  size_bytes: number;

  @ApiProperty({ type: Number, nullable: true, example: 4194304 })
  bit_rate: number | null;

  @ApiProperty({ example: 1920 })
  width: number;

  @ApiProperty({ example: 1080 })
  height: number;

  @ApiProperty({ example: 'h264' })
  video_codec: string;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 30 })
  frame_rate: number | null;
}

export class VideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ', pattern: '^[A-Za-z0-9_-]{11}$' })
  slug: string;

  @ApiProperty({ example: 'my-trip' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 'my-trip.mp4' })
  file_name: string;

  @ApiProperty({ example: 'video/mp4' })
  mime_type: string;

  @ApiProperty({ example: 157286400 })
  file_size: number;

  @ApiProperty({ type: Number, nullable: true, example: 12.5 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({ enum: VideoFailureReason, nullable: true, example: null })
  failure_reason: VideoFailureReason | null;

  @ApiProperty({ format: 'date-time' })
  created_at: string;

  @ApiProperty({ format: 'date-time' })
  updated_at: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  processed_at: string | null;
}

export function toVideoResponse(video: Video): VideoResponseDto {
  return {
    slug: video.slug,
    title: video.title,
    status: video.status,
    file_name: video.original_file_name,
    mime_type: video.mime_type,
    file_size: video.file_size_bytes,
    duration_seconds: video.duration_seconds,
    metadata: video.metadata,
    failure_reason: video.failure_reason,
    created_at: video.created_at.toISOString(),
    updated_at: video.updated_at.toISOString(),
    processed_at: video.processed_at ? video.processed_at.toISOString() : null,
  };
}
