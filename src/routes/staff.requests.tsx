import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Calendar, CheckCircle2, Clock, MapPin, Search, ShieldAlert, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell, PageHeader } from "@/components/AppShell";
import { EmptyState, ErrorBlock, LoadingBlock, StatusBadge, formatDate, listOf } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, qs } from "@/lib/api";
import { useAuth, useRequireRole } from "@/lib/auth";
import { useRealtime } from "@/lib/socket";
import type { ServiceRequest, SeminarHall } from "@/lib/types";

export const Route = createFileRoute("/staff/requests")({
  head: () => ({
    meta: [
      { title: "Request Management · Campus Service Copilot" },
      {
        name: "description",
        content: "Staff view to triage department service requests, verify venue schedules, and approve bookings.",
      },
      { property: "og:title", content: "Request Management · Campus Service Copilot" },
      { property: "og:description", content: "Triage and update department service requests." },
    ],
  }),
  component: StaffRequests,
});

const filters = ["all", "open", "in_progress", "pending", "pending_approval", "completed", "resolved", "rejected"];
const nextStatuses = ["in_progress", "pending_approval", "completed", "resolved", "rejected"];

function formatRequestTitle(r: ServiceRequest): string {
  if (r.title) return r.title;
  const reqType = r.request_type ?? r.type ?? "";
  if (reqType === "lab_booking") return "Lab Slot Booking";
  if (reqType === "seminar_hall") return "Seminar Hall / Auditorium Reservation";
  if (reqType === "auditorium_booking") return "Main Auditorium Booking";
  if (reqType === "venue_booking") return "Venue & Conference Hall Booking";
  if (reqType === "hostel_maintenance") return "Hostel Maintenance Request";
  if (reqType === "academic_evaluation") return "Academic Re-Evaluation Request";
  if (reqType === "grievance") return "Institutional Grievance";
  return reqType ? reqType.replace(/_/g, " ") : "Service Request";
}

function StaffRequests() {
  const { user, loading } = useRequireRole(["staff", "warden", "lab_incharge", "admin"]);
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("all");

  // Venue Schedule & Availability Checker State for Staff
  const [showChecker, setShowChecker] = useState(true);
  const [checkVenueId, setCheckVenueId] = useState<string>("99999999-9999-4999-8999-111111111111");
  const [checkDate, setCheckDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [checkStartTime, setCheckStartTime] = useState<string>("09:00");
  const [checkEndTime, setCheckEndTime] = useState<string>("13:00");

  const query = useQuery({
    queryKey: ["staff-requests", status],
    queryFn: () => api<unknown>(`/requests${qs({ page: 1, limit: 20, status: status === "all" ? "" : status })}`),
    enabled: Boolean(user),
  });

  const hallsQuery = useQuery({
    queryKey: ["seminar-halls-staff"],
    queryFn: () => api<unknown>("/seminar-halls"),
    enabled: Boolean(user),
  });

  const venueList = listOf<SeminarHall>(hallsQuery.data ?? [
    { id: "99999999-9999-4999-8999-111111111111", name: "Main Auditorium", capacity: 400, location: "Admin Block, Ground Floor" },
    { id: "hall-2222-3333-4444-555555555555", name: "CSE Seminar Hall", capacity: 80, location: "CS Block, 3rd Floor" },
    { id: "hall-3333-4444-5555-666666666666", name: "ECE Conference Room", capacity: 40, location: "ECE Block, 1st Floor" },
  ]);

  const activeVenueObj = venueList.find((v) => v.id === checkVenueId) ?? venueList[0];

  const availabilityQuery = useQuery({
    queryKey: ["venue-availability-staff", checkVenueId, checkDate, checkStartTime, checkEndTime],
    queryFn: () =>
      api<{ available: boolean; hallName: string; capacity: number; approvalRequired: boolean }>(
        `/seminar-halls/availability${qs({
          hall_id: checkVenueId,
          start_time: `${checkDate}T${checkStartTime}:00`,
          end_time: `${checkDate}T${checkEndTime}:00`,
        })}`,
      ),
    enabled: Boolean(user && checkVenueId && checkDate && checkStartTime && checkEndTime),
  });

  const hallBookingsQuery = useQuery({
    queryKey: ["venue-bookings-staff", checkVenueId, checkDate],
    queryFn: () =>
      api<{ items: Array<{ id: string; purpose: string; startTime: string; endTime: string; status: string; bookedByUser?: { name: string } }> }>(
        `/seminar-halls/bookings${qs({ hall_id: checkVenueId, date: checkDate })}`,
      ),
    enabled: Boolean(user && checkVenueId && checkDate),
  });

  useRealtime(authUser?.id, (event) => {
    if (event.type === "status.changed") void queryClient.invalidateQueries({ queryKey: ["staff-requests"] });
    if (event.type === "seminar_hall.booked") {
      void queryClient.invalidateQueries({ queryKey: ["venue-availability-staff"] });
      void queryClient.invalidateQueries({ queryKey: ["venue-bookings-staff"] });
    }
  });

  const update = useMutation({
    mutationFn: (input: { id: string; status: string }) =>
      api(`/requests/${input.id}/status`, { method: "PATCH", body: { status: input.status } }),
    onSuccess: () => {
      toast.success("Status updated");
      void queryClient.invalidateQueries({ queryKey: ["staff-requests"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Update failed"),
  });

  if (loading || !user) return null;
  const isWarden = user.role === "warden";
  const requests = listOf<ServiceRequest>(query.data);
  const scheduledBookings = hallBookingsQuery.data?.items ?? [];

  return (
    <AppShell>
      <PageHeader
        title={isWarden ? "Hostel Request Management" : "Request & Venue Booking Management"}
        description={
          isWarden
            ? "Review and triage hostel maintenance, room, and mess requests."
            : "Review department requests, verify live auditorium/lab schedules, and triage slot approvals."
        }
        actions={
          <div className="flex items-center gap-2">
            {!isWarden ? (
              <Button variant="outline" size="sm" onClick={() => setShowChecker(!showChecker)}>
                <Building2 className="mr-1.5 size-3.5" />
                {showChecker ? "Hide Venue Checker" : "Check Venue Availability"}
              </Button>
            ) : null}
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {filters.map((s) => (
                  <SelectItem key={s} value={s} className="capitalize">
                    {s.replace(/_/g, " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      />

      <div className="space-y-6 p-6">
        {/* Staff Venue Availability & Schedule Checker Widget */}
        {!isWarden && showChecker ? (
          <section className="panel space-y-4 border-primary/40 bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h2 className="font-display text-sm font-semibold flex items-center gap-1.5">
                  <Building2 className="size-4 text-primary" /> Live Venue Schedule &amp; Availability Inspector
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Check if auditoriums, seminar halls, or labs are already booked before confirming student/faculty requests.
                </p>
              </div>
              {availabilityQuery.data ? (
                availabilityQuery.data.available ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                    <CheckCircle2 className="size-3.5" /> Venue Available for Requested Time
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-600 dark:text-rose-400 border border-rose-500/30">
                    <ShieldAlert className="size-3.5" /> SLOT CONFLICT — Venue Already Booked
                  </span>
                )
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label className="text-xs">Select Venue / Hall</Label>
                <Select value={checkVenueId} onValueChange={setCheckVenueId}>
                  <SelectTrigger className="w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {venueList.map((v) => (
                      <SelectItem key={v.id} value={v.id} className="text-xs">
                        {v.name} (Cap: {v.capacity})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="chk-date" className="text-xs">Requested Date</Label>
                <Input
                  id="chk-date"
                  type="date"
                  value={checkDate}
                  onChange={(e) => setCheckDate(e.target.value)}
                  className="text-xs h-9"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="chk-start" className="text-xs">Start Time</Label>
                <Input
                  id="chk-start"
                  type="time"
                  value={checkStartTime}
                  onChange={(e) => setCheckStartTime(e.target.value)}
                  className="text-xs h-9"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="chk-end" className="text-xs">End Time</Label>
                <Input
                  id="chk-end"
                  type="time"
                  value={checkEndTime}
                  onChange={(e) => setCheckEndTime(e.target.value)}
                  className="text-xs h-9"
                />
              </div>
            </div>

            {/* Scheduled Venue Bookings List for Selected Date */}
            <div className="pt-2 border-t border-border space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <Calendar className="size-3.5 text-primary" /> Booked Schedule for {activeVenueObj?.name} on {checkDate}
              </p>
              {hallBookingsQuery.isLoading ? <LoadingBlock label="Checking schedule" /> : null}
              {scheduledBookings.length === 0 && !hallBookingsQuery.isLoading ? (
                <p className="text-xs text-muted-foreground italic py-1">
                  No existing reservations on this date. Venue is 100% open.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {scheduledBookings.map((b) => (
                    <div key={b.id} className="panel p-3 text-xs space-y-1 border-primary/30">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{b.purpose}</span>
                        <StatusBadge value={b.status} />
                      </div>
                      <p className="text-muted-foreground flex items-center gap-1">
                        <Clock className="size-3" /> {formatDate(b.startTime)} → {formatDate(b.endTime)}
                      </p>
                      {b.bookedByUser ? (
                        <p className="text-muted-foreground">Booked by: {b.bookedByUser.name}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        ) : null}

        {/* Requests List Section */}
        <section className="space-y-3">
          <h2 className="font-display text-sm font-semibold">Incoming Request Queue</h2>

          {query.isLoading ? <LoadingBlock /> : null}
          {query.error ? <ErrorBlock error={query.error} /> : null}
          {!query.isLoading && requests.length === 0 ? <EmptyState title="No requests in this filter" /> : null}

          {requests.map((r) => {
            const reqTitle = formatRequestTitle(r);
            const dept = r.department_id ?? r.departmentId ?? r.department ?? "—";
            const slaDue = r.slaDueAt ?? r.sla_due_at;
            const reqType = r.request_type ?? r.type ?? "";
            const isBookingReq = ["lab_booking", "seminar_hall", "auditorium_booking", "venue_booking"].includes(reqType);

            return (
              <div key={r.id} className="panel flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <Link
                      to="/requests/$requestId"
                      params={{ requestId: r.id }}
                      className="truncate font-semibold text-sm hover:underline"
                    >
                      {reqTitle}
                    </Link>
                    {isBookingReq ? (
                      <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 font-semibold text-xs text-primary border border-primary/20">
                        <Building2 className="size-3" /> Venue Reservation
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground line-clamp-1">{r.description}</p>
                  <p className="text-xs text-muted-foreground">
                    #{r.id.slice(0, 8)} · {dept} · SLA {formatDate(slaDue)}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <StatusBadge value={r.status} />
                  <Select value="" onValueChange={(v) => update.mutate({ id: r.id, status: v })}>
                    <SelectTrigger className="w-44">
                      <SelectValue placeholder="Update status" />
                    </SelectTrigger>
                    <SelectContent>
                      {nextStatuses.map((s) => (
                        <SelectItem key={s} value={s} className="capitalize">
                          {s.replace(/_/g, " ")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button variant="ghost" size="sm" asChild>
                    <Link to="/requests/$requestId" params={{ requestId: r.id }}>
                      Open
                    </Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </AppShell>
  );
}

