"use client";

import Link from "next/link";
import { useState } from "react";
import { Heart, ShoppingBag, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import type { CartProduct } from "@/components/marketplace-provider";
import { useMarketplace } from "@/components/marketplace-provider";

type Props = { product: CartProduct & { description: string; images: string[]; kind: "physical" | "digital"; condition: string; sellerSlug: string; sellerDescription: string; sellerWhatsapp: string | null; isDemo: boolean; rating: number | null; reviewCount: number; categoryName: string | null } };

export function ProductDetailActions({ product }: Props) {
  const { addToCart, wishlist, toggleWishlist } = useMarketplace();
  const [quantity, setQuantity] = useState(1);
  const router = useRouter();
  const cartProduct: CartProduct = { id: product.id, slug: product.slug, name: product.name, price: product.price, discountPrice: product.discountPrice, image: product.image, sellerId: product.sellerId, sellerName: product.sellerName, stock: product.stock };
  function buyNow() {
    addToCart(cartProduct, quantity);
    router.push("/cart?checkout=now");
  }
  const rawWhatsapp = product.sellerWhatsapp?.replace(/\D/g, "") ?? "";
  const whatsapp = rawWhatsapp.length >= 7 ? rawWhatsapp : "";
  const message = encodeURIComponent(`Hello, I’m interested in ${product.name} (${product.slug}) listed at UGX ${Number(product.discountPrice || product.price).toLocaleString("en-UG")}. Reference: ${product.id}.`);

  return <>
    <div className="detail-facts"><div className="detail-fact"><span>Listing</span><strong>{product.kind === "digital" ? "Digital product" : product.condition}</strong></div><div className="detail-fact"><span>Availability</span><strong>{product.stock > 0 ? `${product.stock} available` : "Out of stock"}</strong></div></div>
    {product.stock > 0 && <label className="field-label" style={{ maxWidth: 130 }}>Quantity<select className="form-control" value={quantity} onChange={(event) => setQuantity(Math.max(1, Math.min(product.stock, Number(event.target.value))))}>{Array.from({ length: Math.min(product.stock, 10) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label>}
    <div className="detail-actions"><button className="button-primary" disabled={product.stock < 1} onClick={() => addToCart(cartProduct, quantity)}><ShoppingBag size={16} />Add to bag</button><button className="button-outline" disabled={product.stock < 1} onClick={buyNow}><Zap size={15} />Buy now</button><button className="button-outline" onClick={() => toggleWishlist(product.id)} aria-label={wishlist.includes(product.id) ? "Remove from wishlist" : "Add to wishlist"}><Heart size={16} fill={wishlist.includes(product.id) ? "currentColor" : "none"} /></button></div>
    {whatsapp && <a className="button-outline" style={{ width: "100%", marginTop: 10 }} target="_blank" rel="noreferrer" href={`https://wa.me/${whatsapp}?text=${message}`}>Ask seller on WhatsApp <span style={{ color: "#8390a0", fontWeight: 500 }}>· inquiry only, not a purchase</span></a>}
    <div className="seller-trust"><strong>Sold by <Link href={`/stores/${product.sellerSlug}`} style={{ color: "var(--blue)" }}>{product.sellerName}</Link></strong>{product.isDemo ? "Preview listing — sample content, not an active verified commercial offer." : "Approved ZELVANTA storefront. Your order is recorded and tracked by the marketplace."}<br />Delivery methods and final charges are confirmed at checkout.</div>
  </>;
}
