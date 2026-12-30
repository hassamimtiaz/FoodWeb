import { z } from "zod";

/** New-password rules shared by invitation sign-up and password reset (Supabase allows up to 72 bytes). */
export const newPassword = z
  .object({
    password: z.string().min(8, "Use at least 8 characters.").max(72, "Use at most 72 characters."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "The passwords don't match.", path: ["confirm"] });
