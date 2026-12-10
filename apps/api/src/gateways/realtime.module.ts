import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { AuthModule } from '../modules/auth/auth.module';
import { ConversationsModule } from '../modules/conversations/conversations.module';
import { RealtimeGateway } from './realtime.gateway';

@Module({
  imports: [PrismaModule, AuthModule, ConversationsModule],
  providers: [RealtimeGateway]
})
export class RealtimeModule {}
