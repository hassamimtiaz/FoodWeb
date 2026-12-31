import type { Metadata } from "next";
import { LoginScreen } from "@/components/auth/login-screen";
import { linkNotice } from "@/components/auth/link-notice";
import { PORTAL_COPY } from "@/components/auth/portal-copy";
import { serverEnv } from "@/lib/server/env";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  const params = await searchParams;
  const { next } = params;
  return (
    <LoginScreen
      productName={serverEnv().PRODUCT_NAME}
      title="Sign in"
      description="Welcome back. Sign in to manage your business."
      footnote="New to the team? Your business owner sends you an invitation."
      headline={PORTAL_COPY.admin.headline}
      points={[...PORTAL_COPY.admin.points]}
      next={typeof next === "string" ? next : "/"}
      notice={linkNotice(params)}
    />
  );
}
