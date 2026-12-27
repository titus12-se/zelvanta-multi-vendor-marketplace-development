import Link from "next/link";
import { ArrowRight, BadgeCheck, Headphones, LockKeyhole, PackageCheck, ShieldCheck, Sparkles, Store, Truck } from "lucide-react";
import { ProductCard } from "@/components/product-card";
import { NewsletterForm } from "@/components/newsletter-form";
import { getCategories, getProducts, getServices, getStores, formatUGX } from "@/lib/marketplace";

export const dynamic = "force-dynamic";

const categoryIcon = (icon: string, name: string) => {
  const key = `${icon} ${name}`.toLowerCase();
  if (key.includes("fashion") || key.includes("cloth") || key.includes("shirt")) return <Sparkles />;
  if (key.includes("elect") || key.includes("phone")) return <Headphones />;
  if (key.includes("home") || key.includes("furniture")) return <Store />;
  if (key.includes("beauty") || key.includes("care")) return <Sparkles />;
  if (key.includes("service") || key.includes("repair")) return <BadgeCheck />;
  return <PackageCheck />;
};

export default async function HomePage() {
  const [categories, newProducts, popularProducts, stores, services] = await Promise.all([
    getCategories().catch(() => []),
    getProducts({ limit: 8, sort: "newest" }).catch(() => []),
    getProducts({ limit: 4, sort: "popular" }).catch(() => []),
    getStores(3).catch(() => []),
    getServices(3).catch(() => []),
  ]);
  const products = newProducts;
  const visibleCategories = categories.slice(0, 6);

  return <main>
    <div className="container">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <span className="eyebrow">A better way to shop local</span>
          <h1 id="hero-title">Find your next <em>favourite.</em></h1>
          <p>Discover thoughtful finds, independent stores and talented service providers — all in one place, right here in Uganda.</p>
          <div className="hero-actions"><Link href="/products" className="button-primary">Explore the marketplace <ArrowRight size={16} /></Link><Link href="/sell" className="button-secondary">Open your store</Link></div>
          <div className="hero-note"><ShieldCheck size={15} /> Every seller is reviewed before they can sell.</div>
        </div>
        <div className="hero-image" role="img" aria-label="A vibrant East African market filled with colourful textiles and local goods" />
      </section>

      <section className="trust-row" aria-label="Marketplace commitments">
        <div className="trust-item"><span className="trust-icon"><ShieldCheck size={18} /></span><div><strong>Reviewed sellers</strong><span>Trust starts with people</span></div></div>
        <div className="trust-item"><span className="trust-icon"><LockKeyhole size={18} /></span><div><strong>Protected checkout</strong><span>Payments verified server-side</span></div></div>
        <div className="trust-item"><span className="trust-icon"><Truck size={18} /></span><div><strong>Delivery that fits</strong><span>Options by seller and location</span></div></div>
        <div className="trust-item"><span className="trust-icon"><Store size={18} /></span><div><strong>Made for Uganda</strong><span>Clear prices in UGX</span></div></div>
      </section>

      {visibleCategories.length > 0 && <section className="section" aria-labelledby="category-title">
        <div className="section-heading"><div><span className="eyebrow">Browse by interest</span><h2 id="category-title">A little bit of everything</h2><p>Find your corner of the marketplace.</p></div><Link href="/products" className="section-link">All categories <ArrowRight size={15} /></Link></div>
        <div className="category-scroll">{visibleCategories.map((category) => <Link href={`/products?category=${encodeURIComponent(category.slug)}`} className="category-tile" key={category.id}><span className="category-symbol">{categoryIcon(category.icon, category.name)}</span><span><strong>{category.name}</strong><span>{category.type === "service" ? "Local expertise" : category.type === "digital" ? "Ready to download" : "Discover the collection"}</span></span></Link>)}</div>
      </section>}

      <section className="section" aria-labelledby="popular-title">
        <div className="section-heading"><div><span className="eyebrow">A good place to start</span><h2 id="popular-title">Popular in the marketplace</h2><p>Interest is based on actual product page views.</p></div><Link href="/products?sort=popular" className="section-link">Explore all <ArrowRight size={15} /></Link></div>
        {popularProducts.length ? <div className="product-grid">{popularProducts.map((product) => <ProductCard product={product} key={product.id} />)}</div> : <div className="empty-state"><PackageCheck size={25} /><h2>Good things are on the way</h2><p>There are no published listings yet. Explore again soon or be the first seller to open a store.</p><Link href="/sell" className="button-outline">Start selling <ArrowRight size={14} /></Link></div>}
      </section>

      <section className="promo-band"><div><span className="eyebrow">Grow with your community</span><h2>Your next customer is already looking.</h2><p>Start a free seller application and bring your products, services or digital work to ZELVANTA.</p></div><Link href="/sell" className="button-secondary">Become a seller <ArrowRight size={15} /></Link></section>

      <section className="section" aria-labelledby="new-title">
        <div className="section-heading"><div><span className="eyebrow">Freshly listed</span><h2 id="new-title">Just added to ZELVANTA</h2><p>New listings from approved local storefronts.</p></div><Link href="/products?sort=newest" className="section-link">See everything <ArrowRight size={15} /></Link></div>
        {products.length ? <div className="product-grid">{products.map((product) => <ProductCard product={product} key={product.id} />)}</div> : <div className="empty-state"><PackageCheck size={24} /><h2>No listings just yet</h2><p>Approved storefronts and products will appear here when sellers publish their first listings.</p></div>}
      </section>

      {stores.length > 0 && <section className="section" aria-labelledby="stores-title">
        <div className="section-heading"><div><span className="eyebrow">People behind the products</span><h2 id="stores-title">Meet the storefronts</h2><p>Independent businesses and makers from across Uganda.</p></div><Link href="/stores" className="section-link">All stores <ArrowRight size={15} /></Link></div>
        <div className="store-grid">{stores.map((store) => <Link className="store-card" href={`/stores/${store.slug}`} key={store.id}><span className="store-avatar">{store.name.slice(0, 1).toUpperCase()}</span><span className="store-copy"><h3>{store.name}</h3><p>{store.description || "An independent ZELVANTA storefront"}</p><span>{store.city} · {store.productCount} {store.productCount === 1 ? "listing" : "listings"}{store.isDemo ? " · Preview store" : ""}</span></span><ArrowRight size={16} /></Link>)}</div>
      </section>}

      {services.length > 0 && <section className="section" aria-labelledby="services-title">
        <div className="section-heading"><div><span className="eyebrow">Good people, good work</span><h2 id="services-title">Services near you</h2><p>Find local skills and request a quote from the provider.</p></div><Link href="/services" className="section-link">Explore services <ArrowRight size={15} /></Link></div>
        <div className="service-grid">{services.map((service) => <Link className="service-card" href={`/services/${service.slug}`} key={service.id}><span className="service-icon"><BadgeCheck size={20} /></span><span><h3>{service.name}</h3><p>{service.sellerName} · {service.city}{service.isDemo ? " · Preview listing" : ""}</p><span className="service-price">From {formatUGX(service.startingPrice)}</span></span><ArrowRight size={15} /></Link>)}</div>
      </section>}

      <section className="newsletter"><div><span className="eyebrow">Good news, occasionally</span><h2>A little ZELVANTA in your inbox.</h2><p>New finds, local makers and offers worth opening an email for.</p></div><NewsletterForm /></section>
    </div>
  </main>;
}
