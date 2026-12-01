import type { Metadata } from "next";
import MassageApp from "./MassageApp";

export const metadata: Metadata = { title: "Massage" };

export default function MassagePage() {
  return (
    <>
      <h1>Massage</h1>
      <MassageApp />
    </>
  );
}
