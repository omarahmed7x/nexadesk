import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { ConversationsController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { RealtimePublisherModule } from '../../gateways/realtime-publisher.module';

@Module({
  imports: [PrismaModule, NotificationsModule, RealtimePublisherModule],
  controllers: [ConversationsController],
  providers: [ConversationsService],
  exports: [ConversationsService]
})
export class ConversationsModule {}
