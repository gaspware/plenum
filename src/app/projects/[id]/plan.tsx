"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

export function PlanApproval({ content, onApprove }: { content: string; onApprove: (plan: string) => Promise<void> }) {
  const [plan, setPlan] = useState(content);
  return (
    <section className="space-y-2 rounded-md border p-3">
      <textarea
        aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)} rows={10}
        className="w-full rounded-md border p-2"
      />
      <Button type="button" disabled={!plan.trim()} onClick={() => void onApprove(plan)}>Approve and implement</Button>
    </section>
  );
}
