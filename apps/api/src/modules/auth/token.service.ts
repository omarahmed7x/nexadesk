import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { JwtSignOptions } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';

export interface AccessTokenPayload {
  sub: string;
  org: string;
  mem: string;
  role: string;
  sid: string;
  typ: 'access';
  /**
   * Absent means a team session; 'portal' means a customer's portal account (D-10);
   * 'platform' means a super admin session with no organization (docs/04 T-21).
   */
  scope?: 'team' | 'portal' | 'platform';
  /** The customer this portal session belongs to. */
  cus?: string;
}

export interface OpaqueToken {
  token: string;
  hash: string;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService
  ) {}

  signAccessToken(payload: Omit<AccessTokenPayload, 'typ'>): Promise<string> {
    return this.jwt.signAsync(
      { ...payload, typ: 'access' },
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get<string>('ACCESS_TOKEN_TTL') ?? '15m'
      } as JwtSignOptions
    );
  }

  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    return this.jwt.verifyAsync<AccessTokenPayload>(token, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET')
    });
  }

  /** Opaque, high-entropy token for refresh and for emailed links. Only the hash is stored. */
  createOpaqueToken(): OpaqueToken {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: this.hash(token) };
  }

  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
