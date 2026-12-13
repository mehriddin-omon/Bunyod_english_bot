import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { ShopService } from './shop.service';

class BuyDto {
  @IsString()
  @MaxLength(64)
  code: string;
}

class ShowcaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string | null;
}

@Controller('shop')
@UseGuards(GuardService, RolesGuard)
export class ShopController {
  constructor(private readonly shop: ShopService) {}

  /** GET /shop — tovarlar, hamyon balansi, sotib olinganlar */
  @Get()
  @Roles(Role.student)
  overview(@Req() req: any) {
    return this.shop.overview(req.user.sub);
  }

  /** POST /shop/buy {code} — coin evaziga sotib olish (400 NOT_ENOUGH_COINS) */
  @Post('buy')
  @Roles(Role.student)
  buy(@Req() req: any, @Body() dto: BuyDto) {
    return this.shop.buy(req.user.sub, dto.code);
  }

  /** POST /shop/showcase {code|null} — reyting kartasida ko'rinadigan effekt (faqat sotib olingani) */
  @Post('showcase')
  @Roles(Role.student)
  showcase(@Req() req: any, @Body() dto: ShowcaseDto) {
    return this.shop.setShowcase(req.user.sub, dto.code || null);
  }
}
