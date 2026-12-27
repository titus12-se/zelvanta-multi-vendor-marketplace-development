"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Heart, Menu, Search, ShoppingBag, UserRound, X } from "lucide-react";
import { useMarketplace } from "@/components/marketplace-provider";

type HeaderUser = { role: "customer" | "seller" | "admin"; fullName: string } | null;

export function SiteHeader() {
  const { cart, wishlist } = useMarketplace();
  const [user, setUser] = useState<HeaderUser>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" }).then((response) => response.json()).then((data) => {
      if (active && data.user) setUser(data.user as HeaderUser);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  return <>
    <div className="announcement"><div className="container announcement-inner"><span>Made for Uganda, built for what’s next.</span><span>Secure shopping · Local sellers · UGX pricing</span></div></div>
    <header className="site-header">
      <div className="container header-main">
        <button className="mobile-menu-button icon-button" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>{open ? <X size={21} /> : <Menu size={21} />}</button>
        <Link href="/" className="brand" aria-label="ZELVANTA home"><span className="brand-mark">Z</span><span className="brand-word">ZELVANTA<span className="brand-dot">.</span><small>DISCOVER. SHOP. SELL. GROW.</small></span></Link>
        <form className="header-search" action="/products" role="search">
          <Search size={18} aria-hidden="true" />
          <input type="search" name="q" placeholder="Search products, stores and more..." aria-label="Search marketplace" />
          <button type="submit">Search</button>
        </form>
        <div className="header-actions">
          <Link className="header-action" href="/account?tab=wishlist" aria-label={`Wishlist, ${wishlist.length} items`}><span className="header-icon-wrap"><Heart size={21} /><i>{wishlist.length}</i></span><span>Wishlist</span></Link>
          <Link className="header-action" href={user ? "/account" : "/sign-in"}><UserRound size={21} /><span>{user ? user.fullName.split(" ")[0] : "Account"}</span></Link>
          <Link className="header-action cart-action" href="/cart" aria-label={`Shopping bag, ${cart.reduce((sum, line) => sum + line.quantity, 0)} items`}><span className="header-icon-wrap"><ShoppingBag size={21} /><i>{cart.reduce((sum, line) => sum + line.quantity, 0)}</i></span><span>Bag</span></Link>
        </div>
      </div>
      <div className={`nav-wrap ${open ? "nav-open" : ""}`}>
        <nav className="container primary-nav" aria-label="Main navigation">
          <Link href="/products">Shop all</Link>
          <Link href="/products?category=electronics">Electronics</Link>
          <Link href="/products?category=fashion">Fashion</Link>
          <Link href="/products?category=home-living">Home & living</Link>
          <Link href="/services">Services</Link>
          <Link href="/products?kind=digital">Digital goods</Link>
          <Link href="/stores">Stores</Link>
          <Link href="/sell" className="nav-seller">Become a seller <ArrowRight size={15} /></Link>
          {user?.role === "seller" && <Link href="/seller">Seller studio</Link>}
          {user?.role === "admin" && <Link href="/admin">Admin</Link>}
        </nav>
      </div>
    </header>
  </>;
}

export function SiteFooter() {
  return <footer className="site-footer">
    <div className="container footer-top">
      <div className="footer-brand-block"><Link href="/" className="brand footer-brand"><span className="brand-mark">Z</span><span className="brand-word">ZELVANTA<span className="brand-dot">.</span><small>DISCOVER. SHOP. SELL. GROW.</small></span></Link><p>Good things are closer than you think. Meet the people, products and services moving Uganda forward.</p><div className="footer-socials"><span>Instagram</span><span>Facebook</span><span>TikTok</span></div></div>
      <div className="footer-column"><h3>Explore</h3><Link href="/products">Shop products</Link><Link href="/services">Find a service</Link><Link href="/stores">Our stores</Link><Link href="/products?kind=digital">Digital goods</Link></div>
      <div className="footer-column"><h3>Sell with us</h3><Link href="/sell">Open a store</Link><Link href="/seller">Seller studio</Link><Link href="/legal/seller-agreement">Seller agreement</Link><Link href="/legal/prohibited-products">Prohibited items</Link></div>
      <div className="footer-column"><h3>Help & information</h3><Link href="/account">Your orders</Link><Link href="/legal/refund-policy">Refund policy</Link><Link href="/legal/delivery-policy">Delivery policy</Link><Link href="/legal/privacy">Privacy notice</Link></div>
    </div>
    <div className="container footer-bottom"><span>© {new Date().getFullYear()} ZELVANTA Marketplace. Made for Uganda.</span><span>Prices shown in UGX · English</span><span><Link href="/legal/terms">Terms</Link> · <Link href="/legal/cookies">Cookies</Link></span></div>
  </footer>;
}
