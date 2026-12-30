import type { NextRequest } from "next/server";
import { handleAuthConfirm } from "@/lib/auth/confirm";

/** Supabase Auth email links (sign-up confirmation, password reset) on the admin host. */
export function GET(request: NextRequest) {
  return handleAuthConfirm(request);
}
