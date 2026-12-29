"use client";

import { useActionState } from "react";
import { Button, Card, Notice, inputClass } from "@/components/ui";
import { askAssistant, confirmProposal, type AssistantState } from "./actions";

export function Ask({ slug, configured }: { slug: string; configured: boolean }) {
  const [asked, ask, asking] = useActionState<AssistantState, FormData>(askAssistant.bind(null, slug), {});
  const [confirmed, confirm, confirming] = useActionState<AssistantState, FormData>(
    confirmProposal.bind(null, slug),
    {},
  );

  return (
    <Card>
      <h2 className="text-lg font-semibold">Ask the assistant</h2>
      <p className="mt-1 text-sm text-stone-600">
        It answers from this organization&apos;s requests and knowledge base, and only from what your role can
        see. It cannot change anything without your confirmation.
      </p>
      {!configured && (
        <div className="mt-3">
          <Notice kind="error">No model credentials are set on this server, so questions are disabled.</Notice>
        </div>
      )}
      <form action={ask} className="mt-4 flex gap-2">
        <input
          name="question"
          required
          maxLength={2000}
          placeholder="Which requests are still open?"
          className={inputClass}
          defaultValue={asked.question}
        />
        <Button disabled={asking || !configured}>{asking ? "Thinking…" : "Ask"}</Button>
      </form>

      <div className="mt-4 space-y-3" aria-live="polite">
        {asked.notice && <Notice kind={asked.notice.kind}>{asked.notice.text}</Notice>}
        {asked.answer && <p className="whitespace-pre-wrap text-sm">{asked.answer}</p>}
        {asked.proposals?.map((proposal, index) => (
          <form
            key={index}
            action={confirm}
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm"
          >
            <span>
              <span className="font-medium">Proposed change:</span> {proposal.summary}
            </span>
            <input type="hidden" name="proposal" value={JSON.stringify(proposal)} />
            <Button variant="ghost" disabled={confirming}>
              Confirm
            </Button>
          </form>
        ))}
        {confirmed.notice && <Notice kind={confirmed.notice.kind}>{confirmed.notice.text}</Notice>}
      </div>
    </Card>
  );
}
