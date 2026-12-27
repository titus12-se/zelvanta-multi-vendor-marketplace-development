import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, sql } from "drizzle-orm";
import { Heart, PackageCheck, PackageSearch, ShieldCheck, Store } from "lucide-react";
import { db } from "@/db";
import { orderItems, orders, sellers } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { formatUGX } from "@/lib/display";
import { SignOutButton, WishlistPanel } from "@/components/account-widgets";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
export const metadata: Metadata = { title: "Your account", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function AccountPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in?next=/account");
  const params = await searchParams;
  const tab = typeof params.tab === "string" ? params.tab : "orders";
  const verified = params.verified === "1";
  const orderRows = await db.select({
    id: orders.id,
    orderNumber: orders.orderNumber,
    status: orders.status,
    paymentState: orders.paymentState,
    method: orders.method,
    subtotal: orders.subtotal,
    deliveryAmount: orders.deliveryAmount,
    createdAt: orders.createdAt,
    storeName: sellers.storeName,
    itemCount: sql<number>`count(${orderItems.id})::int`,
  }).from(orders)
    .innerJoin(sellers, eq(orders.sellerId, sellers.id))
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(eq(orders.buyerId, user.id))
    .groupBy(orders.id, sellers.id)
    .orderBy(desc(orders.createdAt))
    .limit(50);

  return <main className="container dashboard-layout">
    <aside className="dashboard-side"><div className="dashboard-user"><strong>{user.fullName}</strong><span>{user.email}</span></div><nav className="dashboard-nav" aria-label="Account navigation"><Link className={tab !== "wishlist" ? "active" : ""} href="/account"><PackageSearch size={15} />My orders</Link><Link className={tab === "wishlist" ? "active" : ""} href="/account?tab=wishlist"><Heart size={15} />Saved items</Link><Link href="/products"><Store size={15} />Continue shopping</Link>{user.role === "seller" && <Link href="/seller"><Store size={15} />Seller studio</Link>}{user.role === "admin" && <Link href="/admin"><ShieldCheck size={15} />Administration</Link>}<SignOutButton /></nav></aside>
    <section className="dashboard-main">
      {verified && <div className="form-message success" style={{ marginBottom: 15 }}>Your email has been verified. Thank you.</div>}
      {!user.emailVerified && <div className="seller-status-banner"><strong>Email verification pending</strong>Some account features, including seller applications, require a verified email address. ZELVANTA’s email delivery provider must be configured to send the verification link.</div>}
      <div className="dashboard-title"><div><h1>{tab === "wishlist" ? "Saved items" : "Your orders"}</h1><p>Welcome back, {user.fullName.split(" ")[0]}. Here’s what’s happening with your marketplace account.</p></div><Link href="/products" className="button-outline">Explore marketplace</Link></div>
      {tab === "wishlist" ? <WishlistPanel /> : orderRows.length ? <div className="panel"><div className="panel-heading"><div><h2>Order history</h2><p>Each seller ships and fulfils their part of a multi-store checkout separately.</p></div></div><div className="data-table-wrap"><table className="data-table"><thead><tr><th>Order</th><th>Store</th><th>Items</th><th>Placed</th><th>Order status</th><th>Payment</th><th>Total</th></tr></thead><tbody>{orderRows.map((order) => <tr key={order.id}><td><strong>{order.orderNumber}</strong></td><td>{order.storeName}</td><td>{order.itemCount}</td><td>{new Intl.DateTimeFormat("en-UG", { dateStyle: "medium" }).format(order.createdAt)}</td><td><span className={`status-pill ${order.status}`}>{order.status.replaceAll("_", " ")}</span></td><td><span className={`status-pill ${order.paymentState}`}>{order.paymentState}</span></td><td>{formatUGX(Number(order.subtotal) + Number(order.deliveryAmount))}</td></tr>)}</tbody></table></div></div> : <div className="empty-state"><PackageCheck size={24} /><h2>Your first order is out there</h2><p>When you place an order, its seller, fulfilment progress and verified payment status will appear here.</p><Link href="/products" className="button-primary">Start exploring</Link></div>}
      <div className="panel" style={{ marginTop: 16 }}><div className="panel-heading"><div><h2>Account and trust</h2><p>Marketplace actions stay connected to your signed-in account.</p></div><ShieldCheck size={20} style={{ color: "var(--green)" }} /></div><p style={{ margin: 0, color: "#718097", fontSize: 10 }}>ZELVANTA does not store card numbers or CVV. Orders are marked paid only after a provider status check or an explicitly recorded cash collection.</p></div>
    </section>
  </main>;
}
