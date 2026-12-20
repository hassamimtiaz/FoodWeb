import { notFound } from "next/navigation";

// Storefronts arrive in M3 (verified host -> tenant via the registry). Until then: 404.
export default function Storefront() {
  notFound();
}
