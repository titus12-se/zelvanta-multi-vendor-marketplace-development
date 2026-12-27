import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin, ShieldCheck, Store } from "lucide-react";
import { ProductCard } from "@/components/product-card";
import { getStoreBySlug } from "@/lib/marketplace";

type Props = { params: Promise<{ slug: string }> };
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getStoreBySlug(slug).catch(() => null);
  if (!data) return { title: "Store not found" };
  return { title: data.store.storeName, description: data.store.description || `Browse products from ${data.store.storeName} on ZELVANTA.`, openGraph: { title: `${data.store.storeName} | ZELVANTA`, description: data.store.description || "Shop this Ugandan storefront." } };
}

export default async function StorefrontPage({ params }: Props) {
  const { slug } = await params;
  const data = await getStoreBySlug(slug).catch(() => null);
  if (!data) notFound();
  const { store, products } = data;
  return <main className="container">
    <div className="breadcrumbs" style={{ paddingTop: 26 }}><Link href="/">Home</Link><span>/</span><Link href="/stores">Stores</Link><span>/</span><span>{store.storeName}</span></div>
    <section style={{ margin: "16px 0 30px", border: "1px solid var(--line)", borderRadius: 14, padding: "30px 26px", background: "linear-gradient(135deg,#f4f7ff,#fff)" }}>
      <div style={{ display: "flex", gap: 18, alignItems: "center" }}><span className="store-avatar" style={{ width: 70, height: 70, flexBasis: 70, fontSize: 27 }}>{store.storeName.slice(0, 1).toUpperCase()}</span><div><span className="eyebrow">ZELVANTA storefront</span><h1 style={{ margin: "6px 0 3px", fontSize: 30, letterSpacing: "-.045em" }}>{store.storeName}</h1><div className="detail-seller" style={{ margin: 0 }}><MapPin size={13} />{store.city}, {store.country}<span>·</span><ShieldCheck size={13} />{store.isDemo ? "Preview storefront" : "Approved storefront"}</div></div></div>
      <p style={{ maxWidth: 720, color: "#657389", fontSize: 12, margin: "18px 0 0" }}>{store.description || "Welcome to our independent ZELVANTA storefront."}</p>
      {store.isDemo && <div className="seller-status-banner" style={{ marginTop: 16, marginBottom: 0 }}><strong>Preview storefront</strong>This is clearly identified sample catalog content for product preview. It is not a customer-verified business account.</div>}
      {(() => {
        const waDigits = store.whatsapp?.replace(/\D/g, "") ?? "";
        return waDigits.length >= 7 ? (
          <a className="button-outline" style={{ marginTop: 16 }} href={`https://wa.me/${waDigits}`} target="_blank" rel="noreferrer">Contact this seller on WhatsApp</a>
        ) : null;
      })()}
    </section>
    <div className="section-heading"><div><span className="eyebrow">Shop this store</span><h2>{products.length} {products.length === 1 ? "listing" : "listings"}</h2></div><Link href="/products" className="section-link"><ArrowLeft size={14} /> Marketplace</Link></div>
    {products.length ? <div className="product-grid" style={{ paddingBottom: 55 }}>{products.map((product) => <ProductCard key={product.id} product={product} />)}</div> : <div className="empty-state" style={{ marginBottom: 55 }}><Store size={23} /><h2>No products published yet</h2><p>Check back soon for this store’s first listing.</p></div>}
  </main>;
}
