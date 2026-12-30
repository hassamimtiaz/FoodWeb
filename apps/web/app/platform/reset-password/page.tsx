import type { Metadata } from "next";
import { ResetPasswordScreen } from "@/components/auth/recovery-screens";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };

export default function ResetPasswordPage() {
  return <ResetPasswordScreen portal="platform" />;
}
