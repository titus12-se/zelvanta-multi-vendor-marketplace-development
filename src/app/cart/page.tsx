import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { CartExperience } from "@/components/cart-experience";

export const metadata: Metadata = {
  title: "Your bag",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

export default async function CartPage() {
  const user = await getCurrentUser();
  return <CartExperience signedIn={Boolean(user)} />;
}
