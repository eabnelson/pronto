import { z } from "zod";
import presets from "./media-presets.json";

export const MEDIA_PRESETS = presets;
export const mediaShapeSchema = z.enum(["landscape", "square", "portrait", "tall"]);
export type MediaShape = z.infer<typeof mediaShapeSchema>;
export const mediaPresentationSchema = z
  .object({
    version: z.literal(1),
    shape: z.union([mediaShapeSchema, z.literal("auto")]),
    width: z.number().finite().positive().max(100_000).optional(),
    height: z.number().finite().positive().max(100_000).optional(),
  })
  .strict();
export type MediaPresentation = z.infer<typeof mediaPresentationSchema>;
export const widgetPresentationSchema = z.object({ version: z.literal(1), shape: mediaShapeSchema }).strict();
export type WidgetPresentation = z.infer<typeof widgetPresentationSchema>;

export function resolveMediaShape(
  input: {
    version?: number | undefined;
    shape?: string | undefined;
    width?: number | undefined;
    height?: number | undefined;
    rotation?: number | undefined;
  } = {},
): MediaShape {
  const explicit = mediaShapeSchema.safeParse(
    input.version === undefined || input.version === 1 ? input.shape : undefined,
  );
  if (explicit.success) return explicit.data;
  let { width, height } = input;
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    return "square";
  if (Math.abs(input.rotation ?? 0) % 180 === 90) [width, height] = [height, width];
  const ratio = width / height;
  let selected = presets[0]!,
    distance = Infinity;
  for (const preset of presets) {
    const candidate = Math.abs(Math.log(ratio / (preset.width / preset.height)));
    if (candidate < distance) {
      selected = preset;
      distance = candidate;
    }
  }
  return selected.id as MediaShape;
}

export function mediaRatio(shape: MediaShape): number {
  const preset = presets.find((preset) => preset.id === shape)!;
  return preset.width / preset.height;
}

export function mediaFrame(shape: MediaShape, width: number): { width: number; height: number } {
  return { width, height: width / mediaRatio(shape) };
}

export function widgetFrame(presentation: unknown, width: number): { width: number; height: number } {
  const parsed = widgetPresentationSchema.safeParse(presentation);
  return parsed.success ? mediaFrame(parsed.data.shape, width) : mediaFrame("square", width);
}
