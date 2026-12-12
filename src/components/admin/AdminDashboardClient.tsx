"use client";

import { useState } from "react";
import { getCsrfHeaders } from "@/lib/client-csrf";

export interface AdminIssueRow {
  id: string;
  type: string;
  status: string;
  guestLabel: string;
  message: string;
  resolution: string | null;
  eventTitle: string;
  studioName: string;
  photoId: string | null;
  photoHidden: boolean;
  isOverduePrivacy: boolean;
  createdAtIso: string;
}

export interface AdminAuditRow {
  id: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  createdAtIso: string;
}

export function AdminDashboardClient({
  initialIssues,
  initialAuditLogs,
}: {
  initialIssues: AdminIssueRow[];
  initialAuditLogs: AdminAuditRow[];
}) {
  const [issues, setIssues] = useState(initialIssues);
  const [tab, setTab] = useState<"issues" | "audit">("issues");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  async function takeAction(issueId: string, action: "HIDE_PHOTO" | "RESOLVE" | "DISMISS") {
    setBusyId(issueId);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/issues", {
        method: "PATCH",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ issueId, action }),
      });
      if (res.ok) {
        setIssues((prev) =>
          prev.map((item) =>
            item.id === issueId
              ? {
                  ...item,
                  status: action === "DISMISS" ? "DISMISSED" : "RESOLVED",
                  photoHidden: action === "HIDE_PHOTO" ? true : item.photoHidden,
                  isOverduePrivacy: false,
                  resolution:
                    action === "HIDE_PHOTO"
                      ? "Photo hidden by admin"
                      : action === "DISMISS"
                        ? "Dismissed by admin"
                        : "Resolved by admin",
                }
              : item
          )
        );
        setBanner("Action applied and logged to audit trail.");
      }
    } finally {
      setBusyId(null);
    }
  }

  const overdueCount = issues.filter((i) => i.isOverduePrivacy).length;
  const openCount = issues.filter((i) => i.status === "OPEN").length;

  return (
    <main className="mx-auto max-w-5xl px-5 py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
            Compliance &amp; Safety Console
          </p>
          <h1 className="mt-1 text-3xl">Admin Moderation</h1>
        </div>
        <div className="flex gap-2">
          <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
            {openCount} open issues
          </span>
          {overdueCount > 0 && (
            <span className="rounded-full bg-danger-soft px-3 py-1 text-xs font-semibold text-danger">
              {overdueCount} overdue privacy (&gt;48h)
            </span>
          )}
        </div>
      </header>

      <div className="mb-5 flex gap-2 border-b border-line">
        <button
          type="button"
          onClick={() => setTab("issues")}
          className={`border-b-2 px-4 py-2 text-sm font-semibold ${
            tab === "issues" ? "border-accent text-accent" : "border-transparent text-mute"
          }`}
        >
          Reported issues ({issues.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("audit")}
          className={`border-b-2 px-4 py-2 text-sm font-semibold ${
            tab === "audit" ? "border-accent text-accent" : "border-transparent text-mute"
          }`}
        >
          Audit log (non-PII)
        </button>
      </div>

      {banner && (
        <div className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-xs font-medium text-accent-dark">
          {banner}
        </div>
      )}

      {tab === "issues" ? (
        <section className="surface-card divide-y divide-line p-5">
          {issues.length === 0 ? (
            <p className="py-8 text-center text-sm text-mute">No reported issues.</p>
          ) : (
            issues.map((item) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-start justify-between gap-3 py-3.5 ${
                  item.isOverduePrivacy ? "rounded-xl bg-danger-soft/40 px-3" : ""
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-semibold ${
                        item.type === "PRIVACY"
                          ? "bg-danger-soft text-danger"
                          : "bg-accent-soft text-accent"
                      }`}
                    >
                      {item.type.replaceAll("_", " ")}
                    </span>
                    <span className="font-semibold text-ink">{item.eventTitle}</span>
                    <span className="text-mute">· {item.studioName}</span>
                    {item.isOverduePrivacy && (
                      <span className="rounded-full bg-danger px-2 py-0.5 text-[10px] font-bold text-white">
                        OVERDUE &gt;48h
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm text-ink">{item.message}</p>
                  <p className="mt-0.5 text-xs text-mute">
                    {item.guestLabel} ·{" "}
                    {new Date(item.createdAtIso).toLocaleString("en-GB")}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {item.status === "OPEN" ? (
                    <>
                      {item.photoId && !item.photoHidden && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void takeAction(item.id, "HIDE_PHOTO")}
                          className="rounded-lg bg-danger px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Hide photo
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void takeAction(item.id, "RESOLVE")}
                        className="btn-primary px-3 py-1.5 text-xs"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void takeAction(item.id, "DISMISS")}
                        className="btn-ghost px-3 py-1.5 text-xs"
                      >
                        Dismiss
                      </button>
                    </>
                  ) : (
                    <span className="rounded-full bg-[#ece5d8] px-2.5 py-1 text-xs font-semibold text-mute">
                      {item.resolution || item.status}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      ) : (
        <section className="surface-card overflow-x-auto p-5">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-mute">
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {initialAuditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 pr-3 text-mute">
                    {new Date(log.createdAtIso).toLocaleString("en-GB")}
                  </td>
                  <td className="py-2 pr-3 font-mono">{log.actor}</td>
                  <td className="py-2 pr-3 font-semibold">{log.action}</td>
                  <td className="py-2 font-mono text-mute">
                    {log.entity}:{log.entityId.slice(0, 8)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
