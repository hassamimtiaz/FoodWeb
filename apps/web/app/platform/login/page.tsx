import type { Metadata } from "next";
import { LoginScreen } from "@/components/auth/login-screen";
import { serverEnv } from "@/lib/server/env";

export const metadata: Metadata = { title: "Platform sign in", robots: { index: false } };

export default async function PlatformLoginPage({ searchParams }: PageProps<"/platform/login">) {
  const { next } = await searchParams;
  return (
    <LoginScreen
      productName={serverEnv().PRODUCT_NAME}
      title="Platform sign in"
      description="For platform operators. Restaurant staff sign in on the restaurant admin."
      headline="Onboard restaurants and keep every business running."
      points={[
        "Review requests and onboard new businesses",
        "See each business's status, owner and address",
        "Every platform action recorded in the audit log",
      ]}
      next={typeof next === "string" ? next : "/"}
    />
  );
}
