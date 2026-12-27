import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, MapPin, ShieldCheck, Star } from "lucide-react";
import { ProductDetailActions } from "@/components/product-detail-actions";
import { firstImage, formatUGX, getProductBySlug, incrementProductView } from "@/lib/marketplace";

type Props = { params: Promise<{ slug: string }> };
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlug(slug).catch(() => null);
  if (!product) return { title: "Product not found" };
  return {
    title: product.name,
    description: product.description.slice(0, 155) || `Shop ${product.name} from ${product.sellerName} on ZELVANTA.`,
    openGraph: { title: `${product.name} | ZELVANTA`, description: product.description.slice(0, 155), images: [firstImage(product.images)] },
  };
}

export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const product = await getProductBySlug(slug).catch(() => null);
  if (!product) notFound();
  void incrementProductView(product.id).catch(() => undefined);
  const image = firstImage(product.images);
  const price = Number(product.discountPrice || product.price);
  const structuredProduct = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    image: product.images,
    sku: product.id,
    brand: { "@type": "Brand", name: product.sellerName },
    offers: { "@type": "Offer", priceCurrency: "UGX", price, availability: product.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock", url: `${process.env.NEXT_PUBLIC_SITE_URL || "https://zelvanta.com"}/products/${product.slug}` },
    ...(product.rating !== null && product.reviewCount > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: Number(product.rating).toFixed(1), reviewCount: product.reviewCount } } : {}),
  };
  const cartProduct = { id: product.id, slug: product.slug, name: product.name, price: product.price, discountPrice: product.discountPrice, image, sellerId: product.sellerId, sellerName: product.sellerName, stock: product.stock, description: product.description, images: product.images, kind: product.kind, condition: product.condition, sellerSlug: product.sellerSlug, sellerDescription: product.sellerDescription, sellerWhatsapp: product.sellerWhatsapp, isDemo: product.isDemo, rating: product.rating, reviewCount: product.reviewCount, categoryName: product.categoryName } as const;
  return <main className="container">
    <div className="breadcrumbs" style={{ paddingTop: 25 }}><Link href="/">Home</Link><span>/</span><Link href="/products">Marketplace</Link>{product.categoryName && <><span>/</span><span>{product.categoryName}</span></>}<span>/</span><span>{product.name}</span></div>
    <section className="product-detail-layout">
      <div className="product-detail-image"><img src={image} alt={product.name} /></div>
      <div className="product-detail-info">
        <span className="eyebrow">{product.kind === "digital" ? "Digital product" : product.categoryName || "Marketplace find"}{product.isDemo ? " · Preview listing" : ""}</span>
        <h1>{product.name}</h1>
        <div className="detail-seller"><Link href={`/stores/${product.sellerSlug}`}>{product.sellerName}</Link><span>·</span><MapPin size={13} />{product.sellerCity}{product.rating !== null && product.reviewCount > 0 && <><span>·</span><Star size={13} fill="currentColor" style={{ color: "#d49a24" }} />{Number(product.rating).toFixed(1)} ({product.reviewCount} reviews)</>}</div>
        <div className="detail-price"><strong>{formatUGX(product.discountPrice || product.price)}</strong>{product.discountPrice && Number(product.discountPrice) < Number(product.price) && <del>{formatUGX(product.price)}</del>}</div>
        <p className="detail-description">{product.description || "More product details are available from this seller."}</p>
        <ProductDetailActions product={{ ...cartProduct, image }} />
        <div style={{ marginTop: 14, color: "#8591a0", fontSize: 9 }}><ShieldCheck size={13} style={{ display: "inline", marginRight: 5, verticalAlign: "-3px" }} />Secure orders are placed through ZELVANTA checkout. A seller chat or WhatsApp inquiry is not a completed order.</div>
        <Link href={`/stores/${product.sellerSlug}`} className="section-link" style={{ marginTop: 18 }}>Visit this store <ArrowRight size={14} /></Link>
      </div>
    </section>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredProduct).replace(/</g, "\\u003c") }} />
  </main>;
}
