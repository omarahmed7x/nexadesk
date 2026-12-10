import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { RedisModule } from '../database/redis.module';
import { AuthModule } from '../modules/auth/auth.module';
import { ConversationsModule } from '../modules/conversations/conversations.module';
import { PresenceService } from './presence.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimePublisherModule } from './realtime-publisher.module';

@Module({
  imports: [PrismaModule, RedisModule, AuthModule, ConversationsModule, RealtimePublisherModule],
  providers: [RealtimeGateway, PresenceService],
  exports: [PresenceService]
})
export class RealtimeModule {}
