"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type CartProduct = {
  id: string;
  slug: string;
  name: string;
  price: string;
  discountPrice: string | null;
  image: string;
  sellerId: string;
  sellerName: string;
  stock: number;
};
export type CartLine = CartProduct & { quantity: number };
type StoreContext = {
  cart: CartLine[];
  wishlist: string[];
  addToCart: (product: CartProduct, quantity?: number) => void;
  removeFromCart: (id: string) => void;
  setQuantity: (id: string, quantity: number) => void;
  toggleWishlist: (id: string) => void;
  clearCart: () => void;
  notice: string;
  dismissNotice: () => void;
};
const Context = createContext<StoreContext | null>(null);

function readStored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

export function MarketplaceProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    const parsedCart = readStored<unknown>("zelvanta_cart_v1", []);
    const parsedWishlist = readStored<unknown>("zelvanta_wishlist_v1", []);
    queueMicrotask(() => {
      if (!active) return;
      if (Array.isArray(parsedCart)) setCart(parsedCart.filter((item): item is CartLine => Boolean(item && typeof item.id === "string" && Number.isInteger(item.quantity) && item.quantity > 0)));
      if (Array.isArray(parsedWishlist)) setWishlist(parsedWishlist.filter((item): item is string => typeof item === "string"));
      setHydrated(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem("zelvanta_cart_v1", JSON.stringify(cart));
    localStorage.setItem("zelvanta_wishlist_v1", JSON.stringify(wishlist));
  }, [cart, wishlist, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" }).then((response) => response.json()).then(async (account) => {
      if (!active || !account.user) return;
      const response = await fetch("/api/wishlist", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json() as { items: Array<{ id: string }> };
      const serverIds = data.items.map((item) => item.id);
      const localIds = readStored<unknown>("zelvanta_wishlist_v1", []);
      const safeLocalIds = Array.isArray(localIds) ? localIds.filter((item): item is string => typeof item === "string") : [];
      for (const id of safeLocalIds.filter((item) => !serverIds.includes(item))) {
        void fetch("/api/wishlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: id }) });
      }
      if (active) setWishlist(Array.from(new Set([...serverIds, ...safeLocalIds])));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [hydrated]);

  const addToCart = useCallback((product: CartProduct, quantity = 1) => {
    const amount = Math.max(1, Math.min(Math.trunc(quantity), Math.max(product.stock, 1)));
    setCart((current) => {
      const existing = current.find((line) => line.id === product.id);
      if (existing) return current.map((line) => line.id === product.id ? { ...line, quantity: Math.min(line.quantity + amount, Math.max(product.stock, 1)) } : line);
      return [...current, { ...product, quantity: amount }];
    });
    setNotice("Added to your bag");
  }, []);
  const removeFromCart = useCallback((id: string) => setCart((current) => current.filter((line) => line.id !== id)), []);
  const setQuantity = useCallback((id: string, quantity: number) => {
    if (quantity < 1) return removeFromCart(id);
    setCart((current) => current.map((line) => line.id === id ? { ...line, quantity: Math.min(Math.trunc(quantity), Math.max(line.stock, 1)) } : line));
  }, [removeFromCart]);
  const toggleWishlist = useCallback((id: string) => {
    const removing = wishlist.includes(id);
    setWishlist((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    void fetch("/api/wishlist", { method: removing ? "DELETE" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: id }) }).catch(() => undefined);
    setNotice("Wishlist updated");
  }, [wishlist]);
  const clearCart = useCallback(() => setCart([]), []);
  const dismissNotice = useCallback(() => setNotice(""), []);
  const value = useMemo(() => ({ cart, wishlist, addToCart, removeFromCart, setQuantity, toggleWishlist, clearCart, notice, dismissNotice }), [cart, wishlist, addToCart, removeFromCart, setQuantity, toggleWishlist, clearCart, notice, dismissNotice]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useMarketplace() {
  const context = useContext(Context);
  if (!context) throw new Error("useMarketplace must be used inside MarketplaceProvider");
  return context;
}
