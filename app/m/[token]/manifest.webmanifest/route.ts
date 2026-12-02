import { NextResponse, type NextRequest } from "next/server";
import { tokenLooksValid } from "@/lib/traening/invite-core";

export const dynamic = "force-dynamic";

/**
 * Eget app-manifest til Sofies massage-app. Når hun føjer siden til hjemmeskærmen,
 * starter appen på hendes personlige link (/m/<token>) i stedet for dispos' forside.
 * Det er vigtigt på iPhone: en app på hjemmeskærmen deler ikke cookies med Safari,
 * så uden linket ville den bede om Daniels kode.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!tokenLooksValid(token)) return new NextResponse("Ikke fundet", { status: 404 });
  return NextResponse.json(
    {
      id: "/massage",
      name: "Massage",
      short_name: "Massage",
      description: "Vores massage-app",
      lang: "da",
      start_url: `/m/${token}`,
      scope: "/",
      display: "standalone",
      background_color: "#0d0b14",
      theme_color: "#0d0b14",
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" } },
  );
}
