import type { Metadata } from "next";
import { ForgotPasswordScreen } from "@/components/auth/recovery-screens";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false } };

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/platform/forgot-password">) {
  const { expired } = await searchParams;
  return <ForgotPasswordScreen portal="platform" expired={expired === "1"} />;
}
