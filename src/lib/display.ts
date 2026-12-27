export function formatUGX(amount: string | number) {
  const value = typeof amount === "number" ? amount : Number(amount);
  return new Intl.NumberFormat("en-UG", { style: "currency", currency: "UGX", maximumFractionDigits: 0 }).format(Number.isFinite(value) ? value : 0);
}

export function firstImage(images: string[] | null | undefined) {
  return images?.[0] || "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=80";
}
