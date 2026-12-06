import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { CefrLevel, Role } from 'src/common/utils/enum';
import { IsOptionalPersonName } from 'src/common/validators/person-name.validator';

export class UpdateUserDto {
  @IsOptionalPersonName()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsString()
  @MinLength(6)
  password?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @IsEnum(CefrLevel)
  cefrLevel?: CefrLevel;
}
