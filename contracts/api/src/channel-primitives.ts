import { z } from "zod";

export const channelOpaqueCoordinateSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), "invalid_opaque_coordinate");

export const channelSha256DigestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
