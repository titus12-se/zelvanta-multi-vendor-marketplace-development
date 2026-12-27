"use client";

import Link from "next/link";
import { Heart, MapPin, ShoppingBag, Star } from "lucide-react";
import type { CatalogProduct } from "@/lib/marketplace";
import { firstImage, formatUGX } from "@/lib/display";
import { useMarketplace } from "@/components/marketplace-provider";

export function ProductCard({ product }: { product: CatalogProduct }) {
  const { addToCart, wishlist, toggleWishlist } = useMarketplace();
  const image = firstImage(product.images);
  const displayPrice = product.discountPrice || product.price;
  const discounted = Boolean(product.discountPrice && Number(product.discountPrice) < Number(product.price));
  return <article className="product-card">
    <div className="product-image-wrap">
      <Link href={`/products/${product.slug}`} className="product-image-link" aria-label={`View ${product.name}`}>
        {/* Product artwork is user-selected marketplace media; lazy loading keeps the catalog light. */}
        <img src={image} alt={product.name} loading="lazy" />
      </Link>
      <div className="product-badges">{discounted && <span className="badge badge-sale">Offer</span>}{product.kind === "digital" && <span className="badge badge-digital">Digital</span>}{product.isDemo && <span className="badge badge-preview">Preview</span>}</div>
      <button className={`favorite-button ${wishlist.includes(product.id) ? "is-favorite" : ""}`} aria-label={wishlist.includes(product.id) ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`} onClick={() => toggleWishlist(product.id)}><Heart size={18} fill={wishlist.includes(product.id) ? "currentColor" : "none"} /></button>
      <button className="quick-add" onClick={() => addToCart({ id: product.id, slug: product.slug, name: product.name, price: product.price, discountPrice: product.discountPrice, image, sellerId: product.sellerId, sellerName: product.sellerName, stock: product.stock })} disabled={product.stock < 1} aria-label={`Add ${product.name} to bag`}><ShoppingBag size={16} /> <span>{product.stock > 0 ? "Add to bag" : "Sold out"}</span></button>
    </div>
    <div className="product-details">
      <div className="product-meta-row"><Link href={`/stores/${product.sellerSlug}`} className="product-store">{product.sellerName}</Link><span className="product-city"><MapPin size={12} />{product.sellerCity}</span></div>
      <Link href={`/products/${product.slug}`} className="product-name">{product.name}</Link>
      <div className="product-rating">{product.rating !== null && product.reviewCount > 0 ? <><Star size={13} fill="currentColor" /><span>{Number(product.rating).toFixed(1)}</span><span className="rating-count">({product.reviewCount})</span></> : <span className="rating-new">New listing</span>}</div>
      <div className="product-price-row"><strong>{formatUGX(displayPrice)}</strong>{discounted && <del>{formatUGX(product.price)}</del>}</div>
      {product.stock > 0 && product.stock <= 5 && <span className="stock-hint">Only {product.stock} left</span>}
    </div>
  </article>;
}
