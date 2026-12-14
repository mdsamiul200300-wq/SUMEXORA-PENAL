import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth-gate";

export const dynamic = "force-dynamic";

// Authentication is enforced on every server function / API call (cookie or x-snx-session header).
// The gate only decides what to render, so the panel works even where third-party cookies are blocked.
export default function PanelLayout({ children }: { children: ReactNode }) {
  return <AuthGate>{children}</AuthGate>;
}
