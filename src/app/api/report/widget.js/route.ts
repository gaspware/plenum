import { WIDGET } from "@/lib/reports/snippets";

export function GET() {
  return new Response(WIDGET, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "public, max-age=300",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
