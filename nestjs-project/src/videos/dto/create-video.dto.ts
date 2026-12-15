import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateVideoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  file_name: string;

  @IsInt()
  @Min(1)
  file_size: number;

  @IsString()
  @Matches(/^video\/[\w.+-]+$/)
  mime_type: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title?: string;
}
