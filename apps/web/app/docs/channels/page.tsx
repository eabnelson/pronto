import type { Metadata } from "next";

import { DocPage } from "@/src/components/docs/doc-page";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Channels · Pronto Docs",
  description:
    "Connect iMessage, WhatsApp, and Slack to Pronto: built-in Mac host, QR linking, guest containment, and Contacts auto-linking.",
};

export default function ChannelsDocs() {
  return <DocPage name="channels" />;
}
