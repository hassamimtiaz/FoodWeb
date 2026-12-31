import type { ReactNode } from "react";
import { Alert, CheckIcon, ProductMark, ThemeToggle } from "@/components/ui";
import { LoginForm } from "./login-form";

/**
 * Split-screen sign-in shared by the staff portals. Each portal supplies its own wording;
 * the session cookie is host-only, so signing in on one portal never signs in on another.
 * `children` replaces the sign-in form (the forgot and reset password pages use the same screen).
 * `notice` shows above the form, e.g. why an email link didn't work.
 */
export function LoginScreen({
  productName,
  title,
  description,
  footnote,
  headline,
  points,
  next = "/",
  notice,
  children,
}: {
  productName: string;
  title: string;
  description: string;
  footnote?: ReactNode;
  headline: string;
  points: string[];
  next?: string;
  notice?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grid min-h-screen flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col px-6 py-6 sm:px-10">
        <header className="flex items-center justify-between">
          <ProductMark name={productName} />
          <ThemeToggle />
        </header>

        <main className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-sm">
            <h1 className="text-[1.75rem] font-semibold tracking-tight">{title}</h1>
            <p className="mt-2 text-[0.9375rem] text-ink-muted">{description}</p>
            {notice && <Alert tone="warning" role="status" className="mt-6">{notice}</Alert>}
            <div className="mt-8">
              {children ?? <LoginForm next={next} />}
            </div>
            {footnote && <p className="mt-8 border-t border-line pt-6 text-sm text-ink-muted">{footnote}</p>}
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
          <p className="text-3xl font-semibold leading-tight tracking-tight">{headline}</p>
          <ul className="mt-8 space-y-3.5">
            {points.map((point) => (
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
