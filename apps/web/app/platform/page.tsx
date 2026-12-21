import { redirect } from "next/navigation";

// The console opens on the business list (spec 13.4 platform routes).
export default function PlatformHome() {
  redirect("/tenants");
}
