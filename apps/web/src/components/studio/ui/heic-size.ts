/**
 * The longest edge of a HEIC photo converted in the browser before upload.
 * A 12 MP iPhone photo (4032 px) keeps its size; a 48 MP one is halved.
 */
export const UPLOAD_MAX_EDGE = 4096;

export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
