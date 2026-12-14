"use client";
import { useState } from "react";
import { ScrollText, Search } from "lucide-react";
import { listLogs } from "@/lib/client/system";
import { Card, PageHeader, useLoad, StatusBadge, Empty, Loading, Pager, fmtDate } from "@/components/ui";

export default function Activity() {
  const [q, setQ] = useState({ category: "all", result: "all", search: "", page: 1 });
  const { data, loading } = useLoad(() => listLogs(q), [q]);
  return (
    <div className="space-y-5">
      <PageHeader title="Activity Logs" />
      <Card>
        <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <div className="relative"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-dim" /><input className="input pl-9" placeholder="Search action, actor or project" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value, page: 1 })} /></div>
          <select className="input sm:w-44" value={q.category} onChange={(e) => setQ({ ...q, category: e.target.value, page: 1 })}><option value="all">All categories</option>{data?.categories.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <select className="input sm:w-36" value={q.result} onChange={(e) => setQ({ ...q, result: e.target.value, page: 1 })}><option value="all">All results</option><option value="success">Success</option><option value="failure">Failure</option></select>
        </div>
        {loading || !data ? <Loading /> : data.rows.length === 0 ? <Empty icon={<ScrollText className="size-6" />} title="No log entries" /> : (
          <>
            <div className="overflow-x-auto">
              <table className="table min-w-[820px]">
                <thead><tr><th>Timestamp</th><th>Actor</th><th>Category</th><th>Action</th><th>Project</th><th>Result</th><th>IP</th></tr></thead>
                <tbody>{data.rows.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap text-xs text-muted">{fmtDate(l.createdAt)}</td><td className="font-medium">{l.actorName}</td><td><span className="chip">{l.category}</span></td>
                    <td><div>{l.action}</div>{l.details && <div className="max-w-md truncate text-xs text-dim" title={l.details}>{l.details}</div>}</td>
                    <td className="text-sm text-muted">{l.projectName ?? "—"}</td><td><StatusBadge status={l.result} /></td><td className="font-mono text-xs text-dim">{l.ip}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <Pager page={data.page} total={data.total} size={25} onPage={(page) => setQ({ ...q, page })} />
          </>
        )}
      </Card>
    </div>
  );
}
