import { signOut } from "./login/actions";

export function SignOutButton() {
  return (
    <form action={signOut}>
      <button type="submit" className="text-sm text-neutral-600 underline">Sign out</button>
    </form>
  );
}
