import { LockIcon } from "@/components/ui";
import { StatusPage } from "./status-page";

export default function Forbidden() {
  return (
    <StatusPage code="403" icon={LockIcon} title="No access">
      Your role doesn&apos;t allow this. Ask the business owner if you need it.
    </StatusPage>
  );
}
