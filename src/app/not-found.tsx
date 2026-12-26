import Link from "next/link";
import { T } from "@/lib/i18n/client";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold"><T k="Page not found" /></h1>
      <p className="text-muted-foreground text-sm"><T k="It may have been deleted, or it belongs to another account." /></p>
      <Link className="underline" href="/"><T k="Go to your projects" /></Link>
    </main>
  );
}
