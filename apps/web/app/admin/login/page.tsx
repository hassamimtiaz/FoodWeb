import type { Metadata } from "next";
import { CheckIcon, ProductMark, ThemeToggle } from "@/components/ui";
import { serverEnv } from "@/lib/server/env";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

const POINTS = [
  "Menu, prices and availability in one place",
  "Orders from every branch, as they arrive",
  "The right access for every role on your team",
];

export default async function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  const { next } = await searchParams;
  const product = serverEnv().PRODUCT_NAME;

  return (
    <div className="grid min-h-screen flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col px-6 py-6 sm:px-10">
        <header className="flex items-center justify-between">
          <ProductMark name={product} />
          <ThemeToggle />
        </header>

        <main className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-sm">
            <h1 className="text-[1.75rem] font-semibold tracking-tight">Sign in</h1>
            <p className="mt-2 text-[0.9375rem] text-ink-muted">Welcome back. Sign in to manage your business.</p>
            <div className="mt-8">
              <LoginForm next={typeof next === "string" ? next : "/"} />
            </div>
            <p className="mt-8 border-t border-line pt-6 text-sm text-ink-muted">
              New to the team? Your business owner sends you an invitation.
            </p>
          </div>
        </main>
      </div>

      <aside aria-hidden="true" className="relative hidden overflow-hidden bg-panel text-panel-fg lg:flex lg:flex-col lg:justify-end lg:p-14">
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(var(--panel-line) 1px, transparent 1px), linear-gradient(90deg, var(--panel-line) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            maskImage: "radial-gradient(ellipse at 70% 30%, black 10%, transparent 70%)",
          }}
        />
        <div className="absolute -right-24 -top-24 size-[32rem] rounded-full" style={{ background: "radial-gradient(circle, var(--glow), transparent 65%)" }} />

        <div className="relative max-w-md">
          <p className="text-3xl font-semibold leading-tight tracking-tight">Everything your restaurant runs on, in one place.</p>
          <ul className="mt-8 space-y-3.5">
            {POINTS.map((point) => (
              <li key={point} className="flex items-center gap-3 text-[0.9375rem] text-panel-muted">
                <span className="grid size-6 place-items-center rounded-full border border-panel-line bg-panel text-accent">
                  <CheckIcon className="size-3.5" />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
