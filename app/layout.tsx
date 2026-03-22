import type { Metadata } from "next";
import { Syne, DM_Sans } from "next/font/google";
import { Suspense } from "react";
import Navbar from "@/components/layout/Navbar";
import Providers from "@/components/layout/Providers";
import "./globals.css";

export const dynamic = "force-dynamic";

const syne = Syne({
  subsets: ["latin"],
  variable: "--font-syne",
  weight: ["400", "500", "600", "700", "800"],
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm",
  weight: ["300", "400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Brainware University",
  description: "Shaping minds for Innovation, Excellence and the Future.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${syne.variable} ${dmSans.variable}`}>
      <body className="antialiased bg-[#020812] text-white">
        <Providers>
          <Suspense fallback={
            <div className="fixed top-0 left-0 right-0 h-16 z-50"
              style={{ background: "rgba(2,8,18,0.4)", backdropFilter: "blur(20px)" }} />
          }>
            <Navbar />
          </Suspense>
          {children}
        </Providers>
      </body>
    </html>
  );
}
