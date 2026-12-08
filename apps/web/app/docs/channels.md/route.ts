import { rawDoc } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";

export function GET() {
  return rawDoc("channels");
}
