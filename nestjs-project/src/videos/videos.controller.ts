import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorResponse } from '../common/openapi/api-error-response.decorator';
import { CreateVideoDto } from './dto/create-video.dto';
import { PartUrlsResponseDto } from './dto/part-urls-response.dto';
import { RequestPartUrlsDto } from './dto/request-part-urls.dto';
import { UploadSessionResponseDto } from './dto/upload-session-response.dto';
import { UploadStatusResponseDto } from './dto/upload-status-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideoSlugParamDto } from './dto/video-slug-param.dto';
import { VideosService } from './videos.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@ApiErrorResponse(401, 'Missing or invalid access token')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Pre-registers the video as a draft in the caller channel and opens a multipart upload in object storage. The file bytes go straight to storage through presigned part URLs.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload session opened',
    type: UploadSessionResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(404, 'Authenticated user has no channel')
  @ApiErrorResponse(413, 'File larger than the maximum upload size')
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<UploadSessionResponseDto> {
    return this.videosService.createUpload(user.sub, dto);
  }

  @Post(':slug/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign upload part URLs',
    description:
      'Returns presigned PUT URLs for the requested part numbers. Each part is uploaded directly to storage and its ETag is kept by the client.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned part URLs',
    type: PartUrlsResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed or part number out of range')
  @ApiErrorResponse(404, 'Video not found')
  @ApiErrorResponse(409, 'Video is not accepting uploads')
  requestPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param() params: VideoSlugParamDto,
    @Body() dto: RequestPartUrlsDto,
  ): Promise<PartUrlsResponseDto> {
    return this.videosService.requestPartUrls(
      user.sub,
      params.slug,
      dto.part_numbers,
    );
  }

  @Get(':slug/upload')
  @ApiOperation({
    summary: 'Get upload status',
    description:
      'Lists the parts already stored for the upload so an interrupted upload can resume with the missing parts only.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload plan and stored parts',
    type: UploadStatusResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(404, 'Video not found')
  @ApiErrorResponse(409, 'Video is not accepting uploads')
  getUploadStatus(
    @CurrentUser() user: JwtPayload,
    @Param() params: VideoSlugParamDto,
  ): Promise<UploadStatusResponseDto> {
    return this.videosService.getUploadStatus(user.sub, params.slug);
  }

  @Post(':slug/upload/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Checks the stored parts, completes the multipart upload, moves the video to processing and enqueues the processing job. Calling it again while processing re-enqueues the same job.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video moved to processing',
    type: VideoResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(404, 'Video not found')
  @ApiErrorResponse(
    409,
    'Missing parts, size mismatch or video no longer uploading',
  )
  completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param() params: VideoSlugParamDto,
  ): Promise<VideoResponseDto> {
    return this.videosService.completeUpload(user.sub, params.slug);
  }

  @Delete(':slug/upload')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Cancel the upload',
    description:
      'Aborts the multipart upload in storage and removes the draft video.',
  })
  @ApiResponse({ status: 204, description: 'Upload cancelled' })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(404, 'Video not found')
  @ApiErrorResponse(409, 'Video is not accepting uploads')
  abortUpload(
    @CurrentUser() user: JwtPayload,
    @Param() params: VideoSlugParamDto,
  ): Promise<void> {
    return this.videosService.abortUpload(user.sub, params.slug);
  }
}
