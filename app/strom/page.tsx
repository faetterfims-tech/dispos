import type { Metadata } from "next";
import StromApp from "./StromApp";

export const metadata: Metadata = { title: "Strøm" };

export default function StromPage() {
  return <StromApp />;
}
