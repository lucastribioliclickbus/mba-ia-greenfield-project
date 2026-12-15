import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Injectable } from '@nestjs/common';
import type { VideoMetadata } from '../videos/entities/video.entity';
import { InvalidMediaError } from './invalid-media.error';

const execFileAsync = promisify(execFile);

const PROBE_TIMEOUT_MS = 60_000;
const FRAME_TIMEOUT_MS = 120_000;
const MAX_PROBE_OUTPUT_BYTES = 10 * 1024 * 1024;
const MAX_FRAME_BYTES = 20 * 1024 * 1024;
const MAX_THUMBNAIL_WIDTH = 1280;
const TRANSIENT_FAILURE_PATTERNS = [
  /Server returned/i,
  /Connection refused/i,
  /Connection reset/i,
  /Connection timed out/i,
  /Network is unreachable/i,
  /Failed to resolve hostname/i,
  /Temporary failure in name resolution/i,
];

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
}

interface FfprobeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: FfprobeFormat;
}

interface ExecFailure {
  code?: unknown;
  killed?: boolean;
  stderr?: string | Buffer;
}

export interface ProbeResult {
  durationSeconds: number;
  metadata: VideoMetadata;
}

function redactPresignedUrl(text: string, url: string): string {
  return text.split(url).join(url.split('?', 1)[0]);
}

function rethrowAsInvalidMediaWhenApplicable(err: unknown, url: string): never {
  const { code, killed, stderr } = (err ?? {}) as ExecFailure;
  const output = redactPresignedUrl(
    stderr === undefined ? '' : stderr.toString(),
    url,
  );
  const readTheContent =
    typeof code === 'number' &&
    killed !== true &&
    !TRANSIENT_FAILURE_PATTERNS.some((pattern) => pattern.test(output));
  if (readTheContent) {
    throw new InvalidMediaError(output.trim());
  }
  const message = err instanceof Error ? err.message : String(err);
  throw new Error(redactPresignedUrl(message, url));
}

function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [numerator, denominator] = rate.split('/').map(Number);
  if (!denominator || !Number.isFinite(numerator / denominator)) return null;
  return Math.round((numerator / denominator) * 1000) / 1000;
}

function parseNumber(value: string | undefined): number | null {
  const parsed = Number(value);
  return value !== undefined && Number.isFinite(parsed) ? parsed : null;
}

@Injectable()
export class MediaProbeService {
  async probe(url: string): Promise<ProbeResult> {
    let stdout: string;
    try {
      ({ stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          url,
        ],
        { timeout: PROBE_TIMEOUT_MS, maxBuffer: MAX_PROBE_OUTPUT_BYTES },
      ));
    } catch (err) {
      rethrowAsInvalidMediaWhenApplicable(err, url);
    }

    const output = JSON.parse(stdout) as FfprobeOutput;
    const video = output.streams?.find(
      (stream) => stream.codec_type === 'video',
    );
    const audio = output.streams?.find(
      (stream) => stream.codec_type === 'audio',
    );
    const durationSeconds = parseNumber(output.format?.duration);
    if (
      !video?.codec_name ||
      !video.width ||
      !video.height ||
      durationSeconds === null ||
      durationSeconds <= 0
    ) {
      throw new InvalidMediaError('No decodable video stream with a duration');
    }

    return {
      durationSeconds,
      metadata: {
        format_name: output.format?.format_name ?? 'unknown',
        size_bytes: parseNumber(output.format?.size) ?? 0,
        bit_rate: parseNumber(output.format?.bit_rate),
        width: video.width,
        height: video.height,
        video_codec: video.codec_name,
        audio_codec: audio?.codec_name ?? null,
        frame_rate: parseFrameRate(video.r_frame_rate),
      },
    };
  }

  async extractFrame(url: string, atSeconds: number): Promise<Buffer> {
    let stdout: Buffer;
    try {
      ({ stdout } = await execFileAsync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-ss',
          atSeconds.toFixed(3),
          '-i',
          url,
          '-frames:v',
          '1',
          '-vf',
          `scale='min(${MAX_THUMBNAIL_WIDTH},iw)':-2`,
          '-f',
          'image2',
          '-c:v',
          'mjpeg',
          'pipe:1',
        ],
        {
          encoding: 'buffer',
          timeout: FRAME_TIMEOUT_MS,
          maxBuffer: MAX_FRAME_BYTES,
        },
      ));
    } catch (err) {
      rethrowAsInvalidMediaWhenApplicable(err, url);
    }

    if (stdout.length === 0) {
      throw new InvalidMediaError(`No frame decoded at ${atSeconds}s`);
    }
    return stdout;
  }
}
