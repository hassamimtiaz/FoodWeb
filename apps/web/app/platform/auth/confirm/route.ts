import type { NextRequest } from "next/server";
import { handleAuthConfirm } from "@/lib/auth/confirm";

/** Supabase Auth email links (password reset) on the platform host; sign-in cookies are per host. */
export function GET(request: NextRequest) {
  return handleAuthConfirm(request);
}
