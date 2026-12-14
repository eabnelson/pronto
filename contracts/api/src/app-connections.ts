import { z } from "zod";

/** What every App setup code starts with, before 32 random bytes in base64url. Web and iOS make codes with it. */
export const APP_SETUP_CODE_PREFIX = "appsetup_";
const contactPhotoSchema = z
  .string()
  .max(350_000)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/);

const id = z.string().min(1).max(160);
const tokenHash = z.string().regex(/^[a-f0-9]{64}$/);
const spaceIds = z
  .array(id)
  .min(1)
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length, "Select each Space once");
export const appConnectionInputSchemas = {
  "profile.app.list": z.object({ studioId: id.optional() }).strict(),
  "profile.app.create": z
    .object({
      studioId: id.optional(),
      payload: z
        .object({
          name: z.string().trim().min(1).max(100),
          avatarUrl: contactPhotoSchema.nullable().optional(),
          spaceIds,
          tokenHash,
        })
        .strict(),
    })
    .strict(),
  "profile.app.update": z
    .object({
      studioId: id.optional(),
      payload: z
        .object({
          appId: id,
          spaceIds: z
            .array(id)
            .max(50)
            .refine((ids) => new Set(ids).size === ids.length, "Select each Space once"),
        })
        .strict(),
    })
    .strict(),
  "profile.app.setup": z
    .object({ studioId: id.optional(), payload: z.object({ appId: id, tokenHash }).strict() })
    .strict(),
  "profile.app.restore": z.object({ studioId: id.optional(), payload: z.object({ appId: id }).strict() }).strict(),
  "profile.app.revoke": z.object({ studioId: id.optional(), payload: z.object({ appId: id }).strict() }).strict(),
};
export const appEnrollmentSchema = z.object({ tokenHash }).strict();
export const appPostSchema = z
  .object({ spaceId: id, eventId: id, text: z.string().trim().min(1).max(30_000), seriesKey: id.optional() })
  .strict();
export interface AppConnection {
  id: string;
  name: string;
  avatarUrl?: string | null;
  contactId?: string | null;
  personId: string;
  status: "setup" | "connected" | "expired" | "revoked";
  spaceIds: string[];
  expiresAt: string;
  lastPostedAt: string | null;
}
export interface AppConnections {
  apps: AppConnection[];
  spaces: { id: string; name: string }[];
}
export interface AppSetup {
  appId: string;
  contactId: string;
  expiresAt: string;
}
export function appConnectionPrompt(name: string, url: string): string {
  return `Connect this application to my Zo Feed as ${name} using the setup instructions below. Integrate the relevant application events with posting to the authorized Spaces. Store the application's credential in its server-side secret store, verify delivery with a clearly labeled test Post, and report any deployment configuration still needed.\n\n${url}`;
}
