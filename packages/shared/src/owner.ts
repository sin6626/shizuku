import { z } from 'zod';

import { OAuthProviderSchema } from './auth.js';
import { MediaUrlSchema } from './constants.js';

/** Who keeps the wall, as the public may see it: a name and a face, nothing else. */
export const PublicOwnerDTOSchema = z
  .object({
    name: z.string().min(1).nullable(),
    avatarUrl: MediaUrlSchema.nullable(),
  })
  .strict();
export type PublicOwnerDTO = z.infer<typeof PublicOwnerDTOSchema>;

export const OWNER_NAME_MAX_LENGTH = 40;

/** `GET/PATCH /api/v1/owner`: the name in use, where it comes from, and the last sign-in's face. */
export const AdminOwnerResponseSchema = z
  .object({
    name: z.string().min(1).nullable(),
    loginName: z.string().min(1).nullable(),
    customName: z.string().min(1).nullable(),
    avatarUrl: MediaUrlSchema.nullable(),
    /** The provider the avatar came from. */
    provider: OAuthProviderSchema.nullable(),
  })
  .strict();
export type AdminOwnerResponse = z.infer<typeof AdminOwnerResponseSchema>;

/** `null` follows the sign-in name again. */
export const OwnerUpdateInputSchema = z
  .object({
    customName: z.string().trim().min(1).max(OWNER_NAME_MAX_LENGTH).nullable(),
  })
  .strict();
export type OwnerUpdateInput = z.infer<typeof OwnerUpdateInputSchema>;
