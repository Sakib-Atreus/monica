import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from './auth/auth.module';
import { appConfig } from './config/configuration';
import { ContactsModule } from './contacts/contacts.module';
import { buildDataSourceOptions } from './database/data-source';
import { ImportsModule } from './imports/imports.module';
import { UsersModule } from './users/users.module';
import { VaultsModule } from './vaults/vaults.module';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: buildDataSourceOptions }),
    BullModule.forRootAsync({
      useFactory: () => {
        const { redis } = appConfig();

        return {
          connection: {
            host: redis.host,
            port: redis.port,
          },
        };
      },
    }),
    AuthModule,
    UsersModule,
    VaultsModule,
    ContactsModule,
    ImportsModule,
  ],
})
export class AppModule {}
