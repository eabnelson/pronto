/** Trace each squiggle along its curve, top then bottom, with a soft start and finish. */
export const PRONTO_LINE_DURATION_MS = 450;
export const PRONTO_DRAW_DURATION_MS = PRONTO_LINE_DURATION_MS * 2;
export const PRONTO_DRAW_EASING = [0.4, 0, 0.2, 1] as const;
/** A slight zoom, followed after 40ms by a 160ms fade. */
export const PRONTO_EXIT_DURATION_MS = 200;
export const PRONTO_REDUCED_EXIT_DURATION_MS = 120;
