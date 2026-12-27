import Link from "next/link";
import { ArrowRight, Store } from "lucide-react";
import { getStores } from "@/lib/marketplace";

export const dynamic = "force-dynamic";
export const metadata = { title: "Independent stores", description: "Browse approved ZELVANTA storefronts across Uganda." };

export default async function StoresPage() {
  const stores = await getStores(48).catch(() => []);
  return <main className="container">
    <section className="page-intro"><div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><span>Stores</span></div><span className="eyebrow">Shop the people behind it</span><h1>Independent stores, all in one place.</h1><p>Meet the makers, entrepreneurs and small businesses bringing great finds to the Ugandan marketplace.</p></section>
    {stores.length ? <div className="store-grid" style={{ paddingBottom: 55 }}>{stores.map((store) => <Link className="store-card" href={`/stores/${store.slug}`} key={store.id}><span className="store-avatar">{store.name.slice(0, 1).toUpperCase()}</span><span className="store-copy"><h3>{store.name}</h3><p>{store.description || "An independent ZELVANTA storefront"}</p><span>{store.city} · {store.productCount} {store.productCount === 1 ? "listing" : "listings"}{store.isDemo ? " · Preview store" : ""}</span></span><ArrowRight size={16} /></Link>)}</div> : <div className="empty-state" style={{ marginBottom: 55 }}><Store size={24} /><h2>Our first storefronts are being prepared</h2><p>Stores appear here after an administrator approves their seller application.</p><Link href="/sell" className="button-primary">Apply to sell</Link></div>}
  </main>;
}
