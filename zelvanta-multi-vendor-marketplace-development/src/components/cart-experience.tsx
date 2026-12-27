"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Minus, Plus, ShieldCheck, ShoppingBag, Trash2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMarketplace } from "@/components/marketplace-provider";
import { formatUGX } from "@/lib/display";

type Method = "cash_on_delivery" | "mtn_mobile_money" | "airtel_money" | "card";
type Address = { name: string; phone: string; district: string; address: string; notes: string };

export function CartExperience({ signedIn }: { signedIn: boolean }) {
  const { cart, removeFromCart, setQuantity, clearCart } = useMarketplace();
  const [method, setMethod] = useState<Method>("cash_on_delivery");
  const [deliveryMode, setDeliveryMode] = useState("seller_delivery");
  const [onlineEnabled, setOnlineEnabled] = useState(false);
  const [onlineNotice, setOnlineNotice] = useState("Online payments are not yet configured.");
  const [address, setAddress] = useState<Address>({ name: "", phone: "", district: "", address: "", notes: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const checkoutAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const cartFingerprint = cart.map((line) => `${line.id}:${line.quantity}`).sort().join("|");
  useEffect(() => {
    fetch("/api/payments/availability", { cache: "no-store" }).then((response) => response.json()).then((data) => { setOnlineEnabled(Boolean(data.online)); setOnlineNotice(data.onlineNotice || ""); }).catch(() => undefined);
  }, []);
  const subtotal = useMemo(() => cart.reduce((sum, line) => sum + Number(line.discountPrice || line.price) * line.quantity, 0), [cart]);
  const sellerCount = new Set(cart.map((line) => line.sellerId)).size;

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!signedIn) { router.push("/sign-in?next=/cart"); return; }
    if (!cart.length) return;
    setBusy(true);
    try {
      if (!checkoutAttempt.current || checkoutAttempt.current.fingerprint !== cartFingerprint) checkoutAttempt.current = { fingerprint: cartFingerprint, key: window.crypto.randomUUID() };
      const idempotencyKey = checkoutAttempt.current.key;
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey,
          method,
          deliveryMode,
          address: deliveryMode === "seller_delivery" ? address : null,
          items: cart.map((line) => ({ id: line.id, quantity: line.quantity })),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 502) checkoutAttempt.current = null;
        throw new Error(result.error || "We could not place the order.");
      }
      if (result.redirectUrl) {
        const destination = new URL(result.redirectUrl);
        if (!destination.protocol.startsWith("https:") || !["cybqa.pesapal.com", "pay.pesapal.com"].includes(destination.hostname)) throw new Error("Payment provider returned an unexpected destination.");
        window.location.assign(destination.toString());
        return;
      }
      checkoutAttempt.current = null;
      clearCart();
      router.push(`/checkout/success?checkout=${encodeURIComponent(result.checkout.number)}`);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not place the order. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (cart.length === 0) return <main className="container"><section className="page-intro"><div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><span>Your bag</span></div><span className="eyebrow">Your shortlist for something good</span><h1>Your bag is waiting.</h1></section><div className="empty-state" style={{ marginBottom: 55 }}><ShoppingBag size={25} /><h2>Nothing here yet</h2><p>Explore local stores and add something that catches your eye.</p><Link href="/products" className="button-primary">Explore the marketplace <ArrowRight size={15} /></Link></div></main>;

  return <main className="container">
    <section className="page-intro"><div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><span>Your bag</span></div><span className="eyebrow">One checkout, separate sellers</span><h1>Your shopping bag</h1><p>{cart.length} {cart.length === 1 ? "item" : "items"} from {sellerCount} {sellerCount === 1 ? "store" : "stores"}. Each store fulfils and tracks its own order.</p></section>
    <div className="cart-layout"><section><div className="cart-lines">{cart.map((line) => <article className="cart-line" key={line.id}><Link href={`/products/${line.slug}`}><img src={line.image} alt={line.name} /></Link><div><Link href={`/products/${line.slug}`}><h3>{line.name}</h3></Link><p>{line.sellerName}</p><div className="cart-qty"><button onClick={() => setQuantity(line.id, line.quantity - 1)} aria-label={`Decrease ${line.name} quantity`}><Minus size={13} /></button><span>{line.quantity}</span><button onClick={() => setQuantity(line.id, line.quantity + 1)} aria-label={`Increase ${line.name} quantity`}><Plus size={13} /></button></div><button className="cart-remove" onClick={() => removeFromCart(line.id)}><Trash2 size={12} style={{ display: "inline", marginRight: 4 }} />Remove</button></div><div className="cart-line-price">{formatUGX(Number(line.discountPrice || line.price) * line.quantity)}</div></article>)}</div><Link href="/products" className="section-link" style={{ marginTop: 15 }}>Continue shopping <ArrowRight size={14} /></Link></section>
      <aside className="checkout-card"><h2>Checkout</h2><div className="summary-row"><span>Items subtotal · {sellerCount} seller orders</span><strong>{formatUGX(subtotal)}</strong></div><div className="summary-row"><span>Delivery</span><span>Confirmed with seller</span></div><div className="summary-row total"><span>Estimated total</span><span>{formatUGX(subtotal)}</span></div><p className="small-print">Final delivery charges are confirmed by each seller and are not included in this item subtotal. Payment and prices are recalculated securely by ZELVANTA when you place the order.</p>
        <form className="checkout-fields" onSubmit={placeOrder}>
          <label className="field-label">Fulfilment<select className="form-control" value={deliveryMode} onChange={(event) => setDeliveryMode(event.target.value)}><option value="seller_delivery">Seller delivery</option><option value="customer_collection">Customer collection</option></select></label>
          {deliveryMode === "seller_delivery" && <><label className="field-label">Recipient name<input className="form-control" required minLength={2} value={address.name} onChange={(event) => setAddress({ ...address, name: event.target.value })} /></label><label className="field-label">Ugandan phone number<input className="form-control" required minLength={7} maxLength={24} type="tel" value={address.phone} onChange={(event) => setAddress({ ...address, phone: event.target.value })} /></label><label className="field-label">District or city<input className="form-control" required minLength={2} value={address.district} onChange={(event) => setAddress({ ...address, district: event.target.value })} /></label><label className="field-label">Delivery address<textarea className="input-control" required minLength={5} value={address.address} onChange={(event) => setAddress({ ...address, address: event.target.value })} /></label></>}
          <div><strong style={{ fontSize: 11 }}>Payment method</strong><div className="checkout-methods"><label className="method-option"><input type="radio" name="method" value="cash_on_delivery" checked={method === "cash_on_delivery"} onChange={() => setMethod("cash_on_delivery")} /><span><strong>Cash on delivery / collection</strong><span>Seller-confirmed cash collection; not marked paid until confirmed.</span></span></label>{([["mtn_mobile_money", "MTN Mobile Money"], ["airtel_money", "Airtel Money"], ["card", "Visa or Mastercard"]] as [Method, string][]).map(([value, label]) => <label className="method-option" key={value} style={!onlineEnabled ? { opacity: .55 } : undefined}><input type="radio" name="method" value={value} disabled={!onlineEnabled} checked={method === value} onChange={() => setMethod(value)} /><span><strong>{label}</strong><span>{onlineEnabled ? "Redirect to secure Pesapal checkout" : onlineNotice}</span></span></label>)}</div></div>
          {!signedIn && <div className="form-message">You’ll be asked to sign in before placing the order.</div>}
          {error && <div className="form-message error" role="alert">{error}</div>}
          <button className="button-primary" disabled={busy || (method !== "cash_on_delivery" && !onlineEnabled)}>{busy ? "Preparing secure order…" : `Place order · ${formatUGX(subtotal)}`}<ArrowRight size={15} /></button>
        </form><div className="small-print"><ShieldCheck size={12} style={{ display: "inline", verticalAlign: "-2px", marginRight: 4 }} />No card numbers or CVV are stored by ZELVANTA.</div>
      </aside>
    </div>
  </main>;
}
