import type { DefaultJobOptions } from 'bullmq';

export const VIDEO_PROCESSING_QUEUE = 'video-processing' as const;

export const PROCESS_VIDEO_JOB = 'process-video' as const;

export const VIDEO_PROCESSING_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: true,
};

export interface ProcessVideoJobData {
  videoId: string;
}

export const THUMBNAIL_CONTENT_TYPE = 'image/jpeg' as const;

export function videoSourceKey(videoId: string): string {
  return `videos/${videoId}/source`;
}

export function videoThumbnailKey(videoId: string): string {
  return `videos/${videoId}/thumbnail.jpg`;
}
