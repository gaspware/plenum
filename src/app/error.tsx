"use client";

import { T } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

export default function Error({ retry }: { error: Error; retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold"><T k="Something went wrong" /></h1>
      <p className="text-muted-foreground text-sm"><T k="Try again. If it keeps happening, the server log says why." /></p>
      <Button type="button" onClick={() => retry()}><T k="Try again" /></Button>
    </main>
  );
}
