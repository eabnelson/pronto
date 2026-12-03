import { DemoStudio } from "@/src/components/studio/demo/demo-studio";
export const metadata = { title: "Explore a Studio · Zo Feed", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default function Page() {
  // A server request timestamp is serialized once so SSR and hydration agree.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  return <DemoStudio now={now} />;
}
