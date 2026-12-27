import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { MarketplaceProvider } from "@/components/marketplace-provider";
import { MarketplaceToast } from "@/components/marketplace-toast";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata: Metadata = {
  title: {
    default: "ZELVANTA — Discover. Shop. Sell. Grow.",
    template: "%s | ZELVANTA",
  },
  description: "Discover independent Ugandan sellers, thoughtful products, digital goods and trusted local services on ZELVANTA.",
  applicationName: "ZELVANTA",
  keywords: ["Uganda marketplace", "shop Uganda", "Ugandan sellers", "UGX", "local services"],
  openGraph: {
    title: "ZELVANTA — Discover. Shop. Sell. Grow.",
    description: "A marketplace for Uganda’s next great finds.",
    type: "website",
    locale: "en_UG",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-UG">
      <body>
        <MarketplaceProvider>
          <SiteHeader />
          <div className="page-shell">{children}</div>
          <SiteFooter />
          <MarketplaceToast />
        </MarketplaceProvider>
      </body>
    </html>
  );
}
