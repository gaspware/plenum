import { PHP } from "@/lib/reports/snippets";

export function GET() {
  return new Response(PHP, {
    headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": 'attachment; filename="plenum.php"' },
  });
}
