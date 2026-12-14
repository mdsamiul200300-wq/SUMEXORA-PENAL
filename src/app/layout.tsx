import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { PwaRegister } from "@/components/pwa";

export const metadata: Metadata = {
  title: "SUMNEXORA ADMIN PANEL",
  description: "Create. Manage. Deploy. Control.",
  applicationName: "SUMNEXORA",
  icons: { icon: [{ url: "/logo.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }], apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "SUMNEXORA", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { themeColor: "#0b0726", width: "device-width", initialScale: 1, viewportFit: "cover" };

const themeScript = `try{var t=localStorage.getItem("snx-theme");var a=localStorage.getItem("snx-accent");if(t==="light")document.documentElement.classList.add("light");if(a)document.documentElement.dataset.accent=a;}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans antialiased">
        <PwaRegister />
        <div className="aurora" aria-hidden><div className="blob3" /><div className="stars" /></div>
        {children}
      </body>
    </html>
  );
}
