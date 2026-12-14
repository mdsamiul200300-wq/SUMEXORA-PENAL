"use client";
import { siNetlify, siVercel, siCloudflare, siGithub, siRender, siFirebase, siRailway, siFlydotio, siDigitalocean, siGooglegemini, siClaude, siResend } from "simple-icons";
import { Webhook, Code2 } from "lucide-react";
import { cx } from "./ui";

type Brand = { path?: string; viewBox?: string; glyph: string; bg: string; custom?: "aws" | "azure" | "openai" | "grok" | "twilio" | "webhook" | "custom" | "builtin" };

// Brand marks: official paths from simple-icons where available; simple original marks otherwise.
const BRANDS: Record<string, Brand> = {
  builtin: { glyph: "#c084fc", bg: "#1a0b3d", custom: "builtin" },
  netlify: { path: siNetlify.path, glyph: "#32E6E2", bg: "#0e3b3d" },
  vercel: { path: siVercel.path, glyph: "#ffffff", bg: "#1a1a1a" },
  cloudflare: { path: siCloudflare.path, glyph: "#F38020", bg: "#3d2108" },
  github: { path: siGithub.path, glyph: "#ffffff", bg: "#24292f" },
  render: { path: siRender.path, glyph: "#ffffff", bg: "#2a1b52" },
  firebase: { path: siFirebase.path, glyph: "#FFCA28", bg: "#3d2a05" },
  railway: { path: siRailway.path, glyph: "#ffffff", bg: "#1f1530" },
  fly: { path: siFlydotio.path, glyph: "#a78bfa", bg: "#24175B" },
  digitalocean: { path: siDigitalocean.path, glyph: "#ffffff", bg: "#0069d9" },
  gemini: { path: siGooglegemini.path, glyph: "#ffffff", bg: "#3b5bdb" },
  anthropic: { path: siClaude.path, glyph: "#D97757", bg: "#3a2016" },
  resend: { path: siResend.path, glyph: "#ffffff", bg: "#111111" },
  aws: { glyph: "#FF9900", bg: "#232F3E", custom: "aws" },
  azure: { glyph: "#ffffff", bg: "#0078D4", custom: "azure" },
  openai: { glyph: "#ffffff", bg: "#10A37F", custom: "openai" },
  grok: { glyph: "#ffffff", bg: "#111111", custom: "grok" },
  twilio: { glyph: "#ffffff", bg: "#F22F46", custom: "twilio" },
  webhook: { glyph: "#22d3ee", bg: "#0c3440", custom: "webhook" },
  custom: { glyph: "#c4b5fd", bg: "#2e1f5e", custom: "custom" },
};

export const brandColor = (id: string) => BRANDS[id]?.glyph ?? "#a78bfa";

function Glyph({ b }: { b: Brand }) {
  const s = { fill: b.glyph };
  switch (b.custom) {
    case "aws":
      return (
        <svg viewBox="0 0 64 40" className="size-[70%]">
          <text x="32" y="22" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="900" fontSize="20" fill="#fff">aws</text>
          <path d="M14 28c10 6 26 6 36 0" stroke={b.glyph} strokeWidth="3.4" fill="none" strokeLinecap="round" />
          <path d="M46 25l5 3-4 4" stroke={b.glyph} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "azure":
      return <svg viewBox="0 0 24 24" className="size-[62%]" style={s}><path d="M9.1 3h5.4L8.9 19.6a1 1 0 0 1-.9.7H3.6a1 1 0 0 1-.9-1.3L8.2 3.7A1 1 0 0 1 9.1 3z" opacity=".75" /><path d="M16.7 15.2H8.2a.5.5 0 0 0-.3.8l5.5 5.1a1 1 0 0 0 .6.3h5.6z" /><path d="M14.8 3.7a1 1 0 0 0-.9-.7H8.8a1 1 0 0 1 .9.7l5.5 16.5a1 1 0 0 1-.9 1.3h5.1a1 1 0 0 0 .9-1.3z" opacity=".9" /></svg>;
    case "openai":
      return (
        <svg viewBox="0 0 24 24" className="size-[62%]" fill="none" stroke={b.glyph} strokeWidth="1.7" strokeLinejoin="round">
          {[0, 60, 120, 180, 240, 300].map((r) => <path key={r} transform={`rotate(${r} 12 12)`} d="M12 4.2c2.3 0 4 1.6 4 3.8v4.6l-4 2.3" />)}
        </svg>
      );
    case "grok":
      return (
        <svg viewBox="0 0 24 24" className="size-[58%]" fill="none" stroke={b.glyph} strokeWidth="2" strokeLinecap="round">
          <path d="M5 5l14 14M19 5L5 19" />
        </svg>
      );
    case "twilio":
      return <svg viewBox="0 0 24 24" className="size-[62%]"><circle cx="12" cy="12" r="10" fill="none" stroke={b.glyph} strokeWidth="2.6" />{[[9, 9], [15, 9], [9, 15], [15, 15]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.1" fill={b.glyph} />)}</svg>;
    case "webhook":
      return <Webhook className="size-[58%]" style={{ color: b.glyph }} />;
    case "builtin":
      return <img src="/logo.svg" alt="" className="size-full" />;
    case "custom":
      return <Code2 className="size-[58%]" style={{ color: b.glyph }} />;
    default:
      return <svg viewBox="0 0 24 24" className="size-[56%]" style={s}><path d={b.path} /></svg>;
  }
}

export function BrandLogo({ id, size = 52, className }: { id: string; size?: number; className?: string }) {
  const b = BRANDS[id] ?? BRANDS.custom;
  return (
    <span className={cx("relative grid shrink-0 place-items-center overflow-hidden rounded-2xl", className)}
      style={{
        width: size, height: size,
        background: `radial-gradient(circle at 30% 20%, color-mix(in srgb, ${b.bg} 70%, white 12%), ${b.bg})`,
        boxShadow: `0 10px 26px -10px ${b.glyph}, inset 0 1px 0 rgba(255,255,255,.18), 0 0 0 1px color-mix(in srgb, ${b.glyph} 30%, transparent)`,
      }}>
      <Glyph b={b} />
    </span>
  );
}
