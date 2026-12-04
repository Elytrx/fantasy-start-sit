import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Start / Sit — Fantasy football",
  description: "Two players. A clearer lineup decision. Weekly and rest-of-season fantasy football projections.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
