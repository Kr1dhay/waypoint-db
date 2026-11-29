import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { brand } from "@/content/site";

// next/font/google self-hosts these at build time — no request reaches Google from the
// browser. Both are variable fonts, so the spec's 450 headline weight is available
// without listing weights explicitly.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://waypoint.example"),
  title: {
    template: `%s · ${brand.name}`,
    default: `${brand.name} — ${brand.tagline}`,
  },
  description:
    "Waypoint answers questions across your entire data estate — in plain language, with verified SQL, auditable plans, and your permissions enforced in the engine.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Next 16 no longer overrides scroll-behavior during navigation; this opts in to
    // smooth in-page anchor scrolling without making route changes feel sluggish.
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${geistSans.variable} ${geistMono.variable} h-full`}
    >
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
