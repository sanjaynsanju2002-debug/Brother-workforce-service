import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { apiPatch } from "@/lib/api";
import { formatIndianDate } from "@/lib/calendarDate";
import { indiaToday } from "@/lib/finance";
import { operationError } from "@/lib/operations";
import type { AdminCompanyRequest } from "@/types";

export const enquiryEmailLabel = {
  queued: "Awaiting send confirmation",
  sent: "Sent",
  failed: "Send unconfirmed",
  skipped: "Not sent",
};

export default function EnquiryFollowUp({ enquiry, canEdit, onSaved }: {
  enquiry: AdminCompanyRequest;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState("");
  const saved = enquiry.follow_up_on;
  const today = indiaToday();
  const save = useMutation({
    mutationFn: (followUpOn: string | null) => apiPatch<AdminCompanyRequest>(`/admin/company-requests/${enquiry.id}/follow-up`, { follow_up_on: followUpOn }),
    onSuccess: () => { setEditing(false); onSaved(); },
  });
  if (enquiry.status === "Closed") return <span className="text-xs text-slate-500">Closed</span>;
  return <div className="min-w-36 whitespace-normal text-xs">
    {saved ? <span className={saved <= today ? "font-medium text-orange-800" : "text-slate-600"}>
      {formatIndianDate(saved)}{saved < today ? " · Overdue" : saved === today ? " · Due today" : ""}
    </span> : <span className="text-slate-500">None scheduled</span>}
    {canEdit && (editing ? <form className="mt-2 space-y-2" onSubmit={event => { event.preventDefault(); save.mutate(date); }}>
      <DateInput value={date} onValueChange={setDate} disabled={save.isPending} required aria-label={`Follow-up date for ${enquiry.company_name}`} />
      <div className="flex flex-wrap gap-1">
        <Button size="sm" type="submit" disabled={save.isPending || !date}>{save.isPending ? "Saving…" : "Save"}</Button>
        <Button size="sm" type="button" variant="ghost" disabled={save.isPending} onClick={() => { save.reset(); setEditing(false); }}>Cancel</Button>
        {saved && <Button size="sm" type="button" variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>Clear date</Button>}
      </div>
      {save.isError && <p role="alert" className="text-red-700">{operationError(save.error)}</p>}
    </form> : <Button type="button" variant="link" className="block h-auto px-0 py-1" onClick={() => { setDate(saved ?? today); setEditing(true); }}>
      {saved ? "Change date" : "Set follow-up"}
    </Button>)}
  </div>;
}
