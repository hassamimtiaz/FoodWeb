import type { Metadata } from "next";
import { LoginScreen } from "@/components/auth/login-screen";
import { serverEnv } from "@/lib/server/env";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  const { next } = await searchParams;
  return (
    <LoginScreen
      productName={serverEnv().PRODUCT_NAME}
      title="Sign in"
      description="Welcome back. Sign in to manage your business."
      footnote="New to the team? Your business owner sends you an invitation."
      headline="Everything your restaurant runs on, in one place."
      points={[
        "Menu, prices and availability in one place",
        "Orders from every branch, as they arrive",
        "The right access for every role on your team",
      ]}
      next={typeof next === "string" ? next : "/"}
    />
  );
}
