import { ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ApiErrorEnvelope } from './api-error-envelope.dto';

export const ApiErrorResponse = (
  status: number,
  description: string,
): MethodDecorator & ClassDecorator =>
  ApiResponse({
    status,
    description,
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  });
