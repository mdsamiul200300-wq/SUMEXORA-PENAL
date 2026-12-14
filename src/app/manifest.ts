import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/?app=sumnexora",
    name: "SUMNEXORA Admin Panel",
    short_name: "SUMNEXORA",
    description: "Create. Manage. Deploy. Control.",
    start_url: "/dashboard?source=app",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "portrait",
    background_color: "#04050d",
    theme_color: "#0b0726",
    categories: ["productivity", "developer", "business"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Hosting Center", url: "/hosting", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Projects", url: "/projects", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Live Update", url: "/live-update", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
