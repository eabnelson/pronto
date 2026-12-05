"use client";
import { createContext, useContext, type ReactNode } from "react";
import { putInPieces, type putWithProgress } from "./upload-progress";
import type { RecentHistory } from "./use-recent-items";

/** The app's IO boundary. Demo clients keep actions and uploads in browser memory. */
export interface StudioClient {
  request: typeof fetch;
  upload: typeof putWithProgress;
  artifactUrl: (id: string) => string;
  /** Isolated, local Widget documents supplied only by the demo transport. */
  widgetDocument?: (id: string) => Promise<string>;
  recentHistory?: RecentHistory;
  demo?: boolean;
}
const liveClient: StudioClient = {
  request: (input, init) => fetch(input, init),
  upload: putInPieces,
  artifactUrl: (id) => `/artifacts/${encodeURIComponent(id)}`,
};
const StudioClientContext = createContext<StudioClient>(liveClient);
export function StudioClientProvider({ client, children }: { client: StudioClient; children: ReactNode }) {
  return <StudioClientContext.Provider value={client}>{children}</StudioClientContext.Provider>;
}
export const useStudioClient = () => useContext(StudioClientContext);
