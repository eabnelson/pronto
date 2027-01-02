/** Additive capabilities. Keep unknown features optional on both sides. */
export const workspaceProtocol = {
  version: 1,
  features: [
    "spaces",
    "threads",
    "nativeWidgets",
    "sharedWidgets",
    "agentTurns",
    "resourceReferences",
    "threadDelta",
    "directoryDelta",
    "historyWindow",
    "typing",
    "sealedPush",
  ],
} as const;

export type WorkspaceProtocol = { version: number; features: readonly string[] };
export const historyLimit = 240;
