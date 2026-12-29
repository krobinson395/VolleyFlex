import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  // No title here: see page-title.tsx.
  description: "Fair volleyball lineups for season teams and pickup games.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-background font-sans text-foreground">
        {children}
      </body>
    </html>
  );
}
