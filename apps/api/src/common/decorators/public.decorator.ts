import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'nexadesk:isPublic';

/** Marks a route as reachable without a session (login, refresh, password reset). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
