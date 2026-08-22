import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CopyButton } from "@/components/dashboard/copy-button";

export function InboxAddressCard({ address }: { address: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your inbound address</CardTitle>
        <CardDescription>
          Forward emails here to turn them into tasks. Inbound processing
          arrives in Phase 4 — the address is ready and reserved for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <code className="bg-muted rounded-md px-2 py-1 font-mono text-sm break-all">
          {address}
        </code>
        <CopyButton value={address} />
      </CardContent>
    </Card>
  );
}
