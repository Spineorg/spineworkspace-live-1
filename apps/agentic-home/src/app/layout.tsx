import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";

const atkinson = localFont({
  src: [
    {
      path: "../../../../packages/design-system/fonts/atkinsonhyperlegible/AtkinsonHyperlegible-Regular.ttf",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../../../packages/design-system/fonts/atkinsonhyperlegible/AtkinsonHyperlegible-Bold.ttf",
      weight: "700",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-atkinson",
});

const inter = localFont({
  src: "../../../../packages/design-system/fonts/inter/InterVariable.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});

const fraunces = localFont({
  src: "../../../../packages/design-system/fonts/fraunces/FrauncesVariable.ttf",
  weight: "100 900",
  adjustFontFallback: "Times New Roman",
  display: "swap",
  variable: "--font-fraunces",
});

const plexMono = localFont({
  src: [
    {
      path: "../../../../packages/design-system/fonts/ibmplexmono/IBMPlexMono-Regular.ttf",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../../../packages/design-system/fonts/ibmplexmono/IBMPlexMono-Medium.ttf",
      weight: "500",
      style: "normal",
    },
    {
      path: "../../../../packages/design-system/fonts/ibmplexmono/IBMPlexMono-SemiBold.ttf",
      weight: "600",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "Agentic Home | SpineWorkspace",
  description:
    "The agentic workspace for Twin, agents, tools, skills, workflows and memory, on Spine's governed business context.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#032D60",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${atkinson.variable} ${fraunces.variable} ${plexMono.variable}`}
    >
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
