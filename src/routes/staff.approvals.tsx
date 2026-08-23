import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell, PageHeader } from "@/components/AppShell";
import { EmptyState, ErrorBlock, LoadingBlock, StatusBadge, formatDate, listOf } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useAuth, useRequireRole } from "@/lib/auth";
import { useRealtime } from "@/lib/socket";
import type { Approval } from "@/lib/types";

export const Route = createFileRoute("/staff/approvals")({
  head: () => ({
    meta: [
      { title: "Approval Queue · Campus Service Copilot" },
      {
        name: "description",
        content: "Review agent reasoning, retrieved evidence, financial breakdown, and digital certificate payloads before approval.",
      },
      { property: "og:title", content: "Approval Queue · Campus Service Copilot" },
      { property: "og:description", content: "Human-in-the-loop review for medium and high-risk agent actions." },
    ],
  }),
  component: ApprovalQueue,
});

function ApprovalQueue() {
  const { user, loading } = useRequireRole(["staff", "warden", "lab_incharge", "admin"]);
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [question, setQuestion] = useState("");

  const query = useQuery({
    queryKey: ["approvals"],
    queryFn: () => api<unknown>("/approvals"),
    enabled: Boolean(user),
  });

  useRealtime(authUser?.id, (event) => {
    if (["approval.created", "approval.status", "approval.actioned"].includes(event.type))
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
  });

  const decide = useMutation({
    mutationFn: async (input: { id: string; action: "approve" | "reject" | "request-info"; body?: unknown }) => {
      return api(`/approvals/${input.id}/${input.action}`, { method: "POST", body: input.body ?? {} });
    },
    onSuccess: (data, variables) => {
      const serial = (data as { result?: { serial_number?: string } } | null)?.result?.serial_number;
      toast.success(
        variables.action === "approve"
          ? serial
            ? `Approved — certificate ${serial} signed and issued to student`
            : "Approved — step executed successfully"
          : variables.action === "reject"
            ? "Rejected step"
            : "Question sent back to the student session",
      );
      setReason("");
      setQuestion("");
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
      void queryClient.invalidateQueries({ queryKey: ["requests"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Decision failed"),
  });

  if (loading || !user) return null;

  const approvals = listOf<Approval>(query.data);
  const selected = approvals.find((a) => a.id === selectedId) ?? approvals[0] ?? null;

  const contextData = (selected?.contextJson ?? selected?.tool_args ?? {}) as Record<string, unknown>;

  return (
    <AppShell>
      <PageHeader
        title="Approval Queue &amp; HITL Sign-off"
        description="Verify financial evidence context, student identity, and certificate signatures before executing actions."
      />

      {query.isLoading ? <LoadingBlock /> : null}
      {query.error ? <ErrorBlock error={query.error} /> : null}

      {approvals.length === 0 ? (
        <div className="p-6">
          <EmptyState title="No pending approvals" hint="All high-risk agent steps have been reviewed and signed off." />
        </div>
      ) : (
        <div className="grid gap-6 p-6 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Approvals List Sidebar */}
          <ul className="space-y-2">
            {approvals.map((a) => {
              const toolName = a.workflowStep?.toolName ?? a.workflowStep?.tool_name ?? a.tool_name ?? a.workflowStep?.stepName ?? "Agent action";
              const riskLevel = a.workflowStep?.riskLevel ?? a.workflowStep?.risk_level ?? a.risk_level ?? "high";
              const status = a.decision ?? a.workflowStep?.status ?? a.status ?? "awaiting_approval";
              const createdAt = a.createdAt ?? a.created_at;

              return (
                <li key={a.id}>
                  <button
                    onClick={() => setSelectedId(a.id)}
                    className={`panel w-full p-3 text-left transition-colors hover:bg-secondary/60 ${
                      selected?.id === a.id ? "border-primary/50 bg-secondary/50" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <p className="truncate text-sm font-medium">{toolName}</p>
                      <StatusBadge value={riskLevel} />
                    </div>
                    <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                      {a.requester_name ?? "Student"} · {a.original_request ?? "Request"}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{formatDate(createdAt)}</span>
                      <StatusBadge value={status} />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

        {/* Selected Approval Detail View */}
        {selected ? (
          <div className="space-y-4">
            {/* Student Request Overview */}
            <div className="panel p-5 border-primary/20 bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div>
                  <h2 className="font-display text-sm font-semibold">Student Request Context</h2>
                  <p className="text-xs text-muted-foreground">
                    Requester: <span className="font-medium text-foreground">{selected.requester_name ?? "Student"}</span>
                    {contextData.registration_no ? ` (${contextData.registration_no})` : ""}
                    {selected.session_id ? ` · Session ${selected.session_id.slice(0, 10)}` : ""}
                  </p>
                </div>
                <StatusBadge value={selected.risk_level ?? "high"} />
              </div>
              <p className="mt-3 text-sm font-medium">"{selected.original_request ?? "Request description"}"</p>
            </div>

            {/* Structured Financial & Academic Evidence Drawer (contextJson) */}
            {contextData.registration_no ? (
              <div className="panel p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2">
                  <div className="flex items-center gap-2 font-display text-sm font-semibold">
                    <ShieldCheck className="size-4 text-emerald-500" />
                    <span>Verified Financial &amp; Academic Evidence Payload</span>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">contextJson</span>
                </div>

                <div className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4 pt-1">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Student Name</p>
                    <p className="font-medium">{String(contextData.student_name ?? "—")}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Registration No</p>
                    <p className="font-mono font-medium">{String(contextData.registration_no ?? "—")}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Batch Cohort</p>
                    <p className="font-medium">{String(contextData.batch_label ?? "—")} (Yr {String(contextData.year ?? "3")})</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Purpose</p>
                    <p className="font-medium capitalize">{String(contextData.purpose ?? "Loan").replace("_", " ")}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/60 p-3 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Annual Scheduled Fee vs Payment</p>
                    <p className="font-medium">
                      Scheduled: ₹{Number(contextData.total_annual_fee ?? 87000).toLocaleString("en-IN")}
                      {" | "}
                      Paid: <span className="text-emerald-600 dark:text-emerald-400 font-semibold">₹{Number(contextData.amount_paid ?? 87000).toLocaleString("en-IN")}</span>
                      {" | "}
                      Outstanding: <span className="font-semibold">₹{Number(contextData.outstanding_balance ?? 0).toLocaleString("en-IN")}</span>
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Agent Reasoning & Retrieved Citations */}
            <div className="panel p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold">Agent Workflow Rationale &amp; Knowledge Citations</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {selected.reasoning ?? selected.workflowStep?.rationale ?? "Agent step requires Human-In-The-Loop confirmation."}
              </p>

              {selected.evidence?.length ? (
                <ul className="mt-2 space-y-2">
                  {selected.evidence.map((e, i) => (
                    <li key={i} className="rounded-md border border-border p-3 text-xs bg-muted/30">
                      <p className="font-mono text-[11px] font-semibold text-primary">
                        doc: {e.document_id ?? "—"} · clause: {e.clause ?? "—"} (sim: {e.similarity?.toFixed(3)})
                      </p>
                      {e.text ? <p className="mt-1 text-muted-foreground">{e.text}</p> : null}
                    </li>
                  ))}
                </ul>
              ) : selected.cited_chunk_ids?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {selected.cited_chunk_ids.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                      <FileText className="size-3" /> {c}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Proposed Tool Call Raw Arguments */}
            <div className="panel p-5">
              <h2 className="font-display text-sm font-semibold">Proposed Tool Execution Payload</h2>
              <p className="mt-1 font-mono text-xs text-primary">
                {selected.workflowStep?.toolName ?? selected.tool_name ?? "Agent action"}
              </p>
              <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
                {JSON.stringify(contextData, null, 2)}
              </pre>
            </div>

            {/* Staff Action Controls */}
            <div className="panel space-y-4 p-5">
              <div className="space-y-2">
                <Textarea
                  rows={2}
                  placeholder="Rejection reason (minimum 10 characters)"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <Textarea
                  rows={2}
                  placeholder="Ask student a clarifying question"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: selected.id, action: "approve" })}
                >
                  Approve &amp; Sign Certificate
                </Button>
                <Button
                  variant="destructive"
                  disabled={decide.isPending || reason.trim().length < 10}
                  onClick={() => decide.mutate({ id: selected.id, action: "reject", body: { reason } })}
                >
                  Reject Action
                </Button>
                <Button
                  variant="outline"
                  disabled={decide.isPending || question.trim().length === 0}
                  onClick={() => decide.mutate({ id: selected.id, action: "request-info", body: { question } })}
                >
                  Request Clarification
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
      )}
    </AppShell>
  );
}
