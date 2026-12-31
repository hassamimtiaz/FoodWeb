import type { Metadata } from "next";
import { LoginScreen } from "@/components/auth/login-screen";
import { linkNotice } from "@/components/auth/link-notice";
import { PORTAL_COPY } from "@/components/auth/portal-copy";
import { serverEnv } from "@/lib/server/env";

export const metadata: Metadata = { title: "Platform sign in", robots: { index: false } };

export default async function PlatformLoginPage({ searchParams }: PageProps<"/platform/login">) {
  const params = await searchParams;
  const { next } = params;
  return (
    <LoginScreen
      productName={serverEnv().PRODUCT_NAME}
      title="Platform sign in"
      description="For platform operators. Restaurant staff sign in on the restaurant admin."
      headline={PORTAL_COPY.platform.headline}
      points={[...PORTAL_COPY.platform.points]}
      next={typeof next === "string" ? next : "/"}
      notice={linkNotice(params)}
    />
  );
}
