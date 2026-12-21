"use client";

import { useActionState } from "react";
import { Alert, Button } from "@/components/ui";
import { runDailyJobsAction } from "@/server/actions/contribution-actions";

export function RunJobsForm() {
  const [state, action, pending] = useActionState(runDailyJobsAction, { status: "idle" });
  return (
    <form action={action} className="space-y-3">
      <Button type="submit" disabled={pending}>
        {pending ? "Running…" : "Run daily jobs now"}
      </Button>
      {state.status === "error" && <Alert tone="error">{state.message}</Alert>}
      {state.status === "success" && (
        <Alert tone="success">
          Scheduled {state.data.contributionsScheduled} contributions and {state.data.payoutsScheduled} payouts, opened{" "}
          {state.data.checksOpened} proof-of-life checks, suspended {state.data.policiesSuspended} policies, sent{" "}
          {state.data.remindersSent} reminders and queued {state.data.jobsQueued} jobs: {state.data.jobs.succeeded}{" "}
          succeeded, {state.data.jobs.retrying} will retry, {state.data.jobs.dead} failed permanently. Sent{" "}
          {state.data.eventsDelivered} events to the Claims System.
        </Alert>
      )}
    </form>
  );
}
