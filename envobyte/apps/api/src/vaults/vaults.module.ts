import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Vault } from './entities/vault.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Vault])],
  exports: [TypeOrmModule],
})
export class VaultsModule {}
