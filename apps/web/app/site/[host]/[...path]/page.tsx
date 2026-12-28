import { notFound } from "next/navigation";

// Storefront pages other than the home page arrive with ordering (M4). Until then: 404.
export default function OtherStorefrontPages() {
  notFound();
}
