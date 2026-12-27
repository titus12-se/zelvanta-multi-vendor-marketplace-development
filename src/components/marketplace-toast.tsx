"use client";

import { Check, X } from "lucide-react";
import { useMarketplace } from "@/components/marketplace-provider";

export function MarketplaceToast() {
  const { notice, dismissNotice } = useMarketplace();
  if (!notice) return null;
  return <div className="toast" role="status" aria-live="polite"><span className="toast-check"><Check size={15} /></span><span>{notice}</span><button onClick={dismissNotice} aria-label="Dismiss message"><X size={15} /></button></div>;
}
