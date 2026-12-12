import type { Metadata, Viewport } from "next";
import StromApp from "./StromApp";

export const metadata: Metadata = { title: "Strøm" };

// Mørk statuslinje på iPhone, så den flugter med appens laser-tema.
export const viewport: Viewport = { themeColor: "#04070d" };

export default function StromPage() {
  return <StromApp />;
}
