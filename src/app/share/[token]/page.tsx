import { notFound } from "next/navigation";

import { Page } from "@/components/page";
import { Transcript } from "@/components/transcript";
import { getDb } from "@/db";
import { readShare } from "@/lib/share";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared conversation", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

/** Open to anyone with the link, signed in or not. */
export default async function SharedConversation({ params }: PageProps<"/share/[token]">) {
  const share = await readShare(getDb(), (await params).token);
  if (!share) notFound();
  return (
    <Page title={share.title} intro="A read-only copy of a Plenum conversation.">
      <Transcript events={share.events} />
    </Page>
  );
}
