import type { Metadata } from "next";
import { Alexandria } from "next/font/google";
import "./globals.css";

const alexandria = Alexandria({ subsets: ["arabic", "latin"], display: "swap" });

export const metadata: Metadata = {
  title: "بوث هب | Booth Hub",
  description: "احجز بوثك في المعارض السعودية، أو اعرض معرضك واستقبل طلبات الحجز",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl">
      <body className={alexandria.className}>
        {children}
      </body>
    </html>
  );
}
