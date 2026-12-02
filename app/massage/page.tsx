import type { Metadata } from "next";
import { cookies } from "next/headers";
import { tokenLooksValid } from "@/lib/traening/invite-core";
import MassageApp from "./MassageApp";

export const dynamic = "force-dynamic";

/** Sofie (med cookie fra sit link) får sit eget manifest, så hjemmeskærms-appen starter på hendes link. */
export async function generateMetadata(): Promise<Metadata> {
  const token = (await cookies()).get("dispos_massage")?.value;
  const base: Metadata = { title: "Massage" };
  if (token && tokenLooksValid(token)) return { ...base, manifest: `/m/${token}/manifest.webmanifest`, appleWebApp: { capable: true, title: "Massage", statusBarStyle: "black" } };
  return base;
}

export default function MassagePage() {
  return <MassageApp />;
}
