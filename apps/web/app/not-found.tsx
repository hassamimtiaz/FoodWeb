import { SearchOffIcon } from "@/components/ui";
import { StatusPage } from "./status-page";

export default function NotFound() {
  return (
    <StatusPage code="404" icon={SearchOffIcon} title="Page not found">
      There&apos;s nothing at this address. Check the link, or go back to where you came from.
    </StatusPage>
  );
}
