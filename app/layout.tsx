import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import SiteLogo from "@/components/SiteLogo";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "UBeenHere — AI Facial Recognition Attendance",
  description:
    "Attendance, taken the moment they walk in. UBeenHere recognizes students by face, logs attendance automatically, and lets professors ask AI whether a student attended on any date.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SiteLogo />
        {children}
      </body>
    </html>
  );
}
