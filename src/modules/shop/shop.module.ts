import { Module } from '@nestjs/common';
import { GuardModule } from '@my/common';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';

@Module({
  imports: [GuardModule],
  providers: [ShopService],
  controllers: [ShopController],
})
export class ShopModule {}
