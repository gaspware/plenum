import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plenum",
  description: "A self-hosted coding agent by Gaspware",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
