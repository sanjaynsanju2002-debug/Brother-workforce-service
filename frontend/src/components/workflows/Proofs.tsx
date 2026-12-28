import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut } from "@/lib/api";
import { employeeGet, employeePost } from "@/attendance/employeeApi";
import { Button } from "@/components/ui/button";

type Row = {
  id: string;
  employee_name: string;
  kind: string;
  masked: string;
  status: string;
  revision: number;
};
const formats: Record<string, string> = {
  UAN: "12 digits",
  ESI: "10 digits",
  PAN: "10 characters",
  Bank: "IFSC followed by a space and account number",
  Aadhaar: "Last 4 digits only",
};
const employee = "/employee-attendance/self-service/proofs",
  owner = "/admin/employee-services/proofs";
export function Proofs({
  company,
  assignment,
}: {
  company?: string;
  assignment?: string;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("UAN");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<
    Row & { value: string; photo: string }
  >();
  const q = useQuery({
    queryKey: ["private-proofs", company, assignment],
    enabled: open,
    queryFn: () =>
      company
        ? apiGet<Row[]>(owner + "?company_id=" + encodeURIComponent(company))
        : employeeGet<Row[]>(employee),
  });
  const rows = Array.isArray(q.data) ? q.data : [];
  const current = rows.find((r) => r.kind === kind);
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch {
      setError(
        "Could not complete this action. Check the format and refresh the list.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border bg-white p-4 space-y-3">
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => {
          setOpen(!open);
          setDetail(undefined);
        }}
      >
        {open
          ? "Close documents"
          : company
            ? "Review employee documents"
            : "My statutory documents"}
      </Button>
      {open && (
        <>
          {q.isFetching
            ? "Refreshing…"
            : q.isError
              ? "Unable to load documents."
              : null}
          {error && <p role="alert">{error}</p>}
          {rows.map((r) => (
            <div key={r.id} className="border-t pt-2">
              {company && r.employee_name + " · "}
              {r.kind} {r.masked} · {r.status}{" "}
              {company && (
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() =>
                    void act(async () =>
                      setDetail(await apiPost(owner + "/" + r.id + "/view")),
                    )
                  }
                >
                  Review
                </Button>
              )}
              {detail?.id === r.id && (
                <div className="p-3 bg-slate-50 break-all">
                  {detail.value}
                  {detail.photo && (
                    <img
                      alt="Supporting proof"
                      className="max-h-96"
                      src={"data:image/jpeg;base64," + detail.photo}
                    />
                  )}
                  {detail.status === "Pending" &&
                    ["Verified", "Resubmit"].map((status) => (
                      <Button
                        key={status}
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await apiPut(
                              owner +
                                "/" +
                                r.id +
                                "?revision=" +
                                detail.revision +
                                "&status=" +
                                status,
                            );
                            setDetail(undefined);
                            await q.refetch();
                          })
                        }
                      >
                        {status === "Verified"
                          ? "Approve"
                          : "Request correction"}
                      </Button>
                    ))}
                  <Button
                    variant="outline"
                    onClick={() => setDetail(undefined)}
                  >
                    Hide
                  </Button>
                </div>
              )}
            </div>
          ))}
          {!company && q.isSuccess && (
            <form
              key={kind}
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = new FormData(form);
                void act(async () => {
                  const file = data.get("proof");
                  let photo = "";
                  if (file instanceof File && file.size) {
                    if (file.size > 500000) throw Error();
                    photo = await new Promise<string>((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () =>
                        resolve(String(reader.result).split(",")[1]);
                      reader.onerror = reject;
                      reader.readAsDataURL(file);
                    });
                  }
                  await employeePost(employee, {
                    kind,
                    value: data.get("value"),
                    photo,
                    revision: current?.revision ?? null,
                  });
                  form.reset();
                  await q.refetch();
                });
              }}
            >
              <p>
                Only submit your own details. The owner can review them.
                Replacing a verified entry requires a new review.
              </p>
              <select
                aria-label="Document type"
                className="border p-2"
                value={kind}
                disabled={busy}
                onChange={(e) => setKind(e.target.value)}
              >
                {Object.keys(formats).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <label>
                {formats[kind]}
                <input
                  className="block border p-2 w-full"
                  name="value"
                  required
                  autoComplete="off"
                  maxLength={kind === "Aadhaar" ? 4 : 32}
                />
              </label>
              {kind !== "Aadhaar" && (
                <label>
                  Optional JPEG or PNG up to 500 KB. Never attach Aadhaar or
                  unrelated details.
                  <input
                    className="block w-full"
                    type="file"
                    name="proof"
                    accept="image/jpeg,image/png"
                  />
                </label>
              )}
              <Button
                type="submit"
                disabled={busy || current?.status === "Pending"}
              >
                Submit for verification
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
