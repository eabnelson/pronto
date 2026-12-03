import { redirect } from "next/navigation";

/** Until sign-in with Zo lands, the app opens on the sample workspace. */
export default function Page() {
  redirect("/demo");
}
