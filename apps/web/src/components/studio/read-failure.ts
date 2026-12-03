/**
 * Why a read of protected content failed. When the server answers with an
 * error, access may have ended, so what was shown goes. When no answer came
 * (offline, a gateway page instead of JSON, rate limited), access is unchanged,
 * so what was shown stays with a notice until a later read succeeds.
 * iOS makes the same split in `PostLoadPhase.keepsContent`.
 */
export class ServerUnreachableError extends Error {
  override readonly name = "ServerUnreachableError";
  constructor(message = "Zo Feed can't be reached right now.") {
    super(message);
  }
}

/** Whether a failed read leaves what is on screen in place. */
export function keepsContent(error: unknown): boolean {
  return error instanceof ServerUnreachableError;
}
