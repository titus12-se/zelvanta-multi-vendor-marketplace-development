"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Heart, LogOut, PackageSearch, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { formatUGX, firstImage } from "@/lib/display";
import { useMarketplace } from "@/components/marketplace-provider";

type SavedProduct = { id: string; name: string; slug: string; price: string; discountPrice: string | null; images: string[]; sellerName: string; sellerSlug: string };

export function WishlistPanel() {
  const [items, setItems] = useState<SavedProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { toggleWishlist } = useMarketplace();
  useEffect(() => {
    fetch("/api/wishlist", { cache: "no-store" }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load saved items.");
      setItems(data.items as SavedProduct[]);
    }).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load saved items.")).finally(() => setLoading(false));
  }, []);
  if (loading) return <div className="panel">Loading saved items…</div>;
  if (error) return <div className="empty-state"><Heart size={22} /><h2>Sign in to see synced saved items</h2><p>Your saved products are private to your account.</p><Link href="/sign-in" className="button-primary">Sign in</Link></div>;
  if (!items.length) return <div className="empty-state"><Heart size={22} /><h2>Your wishlist is waiting</h2><p>Save something you like and it will be easy to find here.</p><Link href="/products" className="button-outline">Browse products</Link></div>;
  return <div className="product-grid">{items.map((product) => <article className="product-card" key={product.id}><Link href={`/products/${product.slug}`} className="product-image-link"><img src={firstImage(product.images)} alt={product.name} loading="lazy" /></Link><div className="product-details"><Link className="product-name" href={`/products/${product.slug}`}>{product.name}</Link><div className="product-store">{product.sellerName}</div><div className="product-price-row"><strong>{formatUGX(product.discountPrice || product.price)}</strong><button className="cart-remove" onClick={() => { toggleWishlist(product.id); setItems((current) => current.filter((item) => item.id !== product.id)); }}><Trash2 size={14} /> Remove</button></div></div></article>)}</div>;
}

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/");
    router.refresh();
  }
  return <button className="dashboard-nav" style={{ width: "100%", border: 0, background: "transparent", padding: 0 }} onClick={signOut} disabled={busy}><span style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 37, paddingInline: 9, color: "#65738a", fontSize: 10 }}><LogOut size={15} />{busy ? "Signing out…" : "Sign out"}</span></button>;
}
