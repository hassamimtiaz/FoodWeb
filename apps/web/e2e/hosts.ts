// Hosts the tests visit. E2E_PORT points them at an already running dev server
// (Next.js allows one `next dev` per app folder), e.g. E2E_PORT=3000 pnpm test:e2e.
export const PORT = process.env.E2E_PORT ?? "3100";
export const ADMIN = `http://admin.localhost:${PORT}`;
export const PLATFORM = `http://platform.localhost:${PORT}`;
export const storefront = (slug: string) => `http://${slug}.localhost:${PORT}`;
