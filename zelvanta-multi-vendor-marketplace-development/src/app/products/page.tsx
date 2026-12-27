import Link from "next/link";
import { Search, SlidersHorizontal } from "lucide-react";
import { ProductCard } from "@/components/product-card";
import { getCategories, getProducts } from "@/lib/marketplace";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const get = (key: string) => typeof params[key] === "string" ? params[key] as string : "";
  const q = get("q").slice(0, 100);
  const category = get("category");
  const kind = get("kind");
  const sort = get("sort") || "newest";
  const minRaw = Number(get("min"));
  const maxRaw = Number(get("max"));
  const [products, categories] = await Promise.all([
    getProducts({ query: q, category, kind: kind === "digital" ? "digital" : kind === "physical" ? "physical" : undefined, sort, min: minRaw > 0 ? minRaw : undefined, max: maxRaw > 0 ? maxRaw : undefined, limit: 48 }).catch(() => []),
    getCategories().catch(() => []),
  ]);
  const selectedCategory = categories.find((item) => item.slug === category);

  return <main className="container">
    <section className="page-intro"><div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><span>Marketplace</span></div><span className="eyebrow">Find your next favourite</span><h1>{q ? `Search results for “${q}”` : selectedCategory?.name || "Explore the marketplace"}</h1><p>Shop products from approved local stores. Compare what matters, then buy with clear UGX pricing.</p></section>
    <div className="catalog-layout">
      <aside className="filter-panel"><h2><SlidersHorizontal size={15} style={{ verticalAlign: "-3px", marginRight: 6 }} />Refine your search</h2>
        <form action="/products" method="get">
          <input type="hidden" name="q" value={q} />
          <div className="filter-group"><h3>Category</h3><select className="input-control" name="category" defaultValue={category} style={{ width: "100%" }}><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.slug}>{item.name}</option>)}</select></div>
          <div className="filter-group"><h3>Listing type</h3><label><input type="radio" name="kind" value="" defaultChecked={!kind} /> All listings</label><label><input type="radio" name="kind" value="physical" defaultChecked={kind === "physical"} /> Physical products</label><label><input type="radio" name="kind" value="digital" defaultChecked={kind === "digital"} /> Digital products</label></div>
          <div className="filter-group"><h3>Price range · UGX</h3><div className="price-filter"><input name="min" type="number" min="0" placeholder="From" defaultValue={get("min")} /><input name="max" type="number" min="0" placeholder="To" defaultValue={get("max")} /></div></div>
          <input type="hidden" name="sort" value={sort} /><button className="button-primary" style={{ width: "100%", minHeight: 38 }}>Apply filters</button>
        </form>
        {categories.length > 0 && <div className="filter-group"><h3>Browse categories</h3>{categories.slice(0, 9).map((item) => <Link key={item.id} href={`/products?category=${encodeURIComponent(item.slug)}`} style={{ display: "block", padding: "4px 0", color: "#657389", fontSize: 10 }}>{item.name}</Link>)}</div>}
      </aside>
      <section>
        <form className="catalog-search-mobile" action="/products"><input className="input-control" name="q" placeholder="Search products and stores" defaultValue={q} /><button className="button-primary" aria-label="Search"><Search size={16} /></button></form>
        <div className="catalog-toolbar"><span>{products.length} {products.length === 1 ? "listing" : "listings"}{q ? ` matching “${q}”` : " available"}</span><form action="/products" method="get"><input type="hidden" name="q" value={q} /><input type="hidden" name="category" value={category} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="min" value={get("min")} /><input type="hidden" name="max" value={get("max")} /><label className="sr-only" htmlFor="sort-select">Sort listings</label><select id="sort-select" name="sort" defaultValue={sort} aria-label="Sort listings"><option value="newest">Newest first</option><option value="popular">Most viewed</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option></select><button type="submit" className="mini-button">Sort</button></form></div>
        {products.length ? <div className="product-grid">{products.map((product) => <ProductCard key={product.id} product={product} />)}</div> : <div className="empty-state"><Search size={23} /><h2>No listings found</h2><p>Try a different search, remove a filter, or browse all available products.</p><Link href="/products" className="button-outline">Clear filters</Link></div>}
      </section>
    </div>
  </main>;
}
