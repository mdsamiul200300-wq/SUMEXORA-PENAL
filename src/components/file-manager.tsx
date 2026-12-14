"use client";
import { useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { FileCode2, FileImage, File, Folder, Search, Save, Rocket, Plus, Trash2, Upload, RotateCcw, Code2 } from "lucide-react";
import { listProjectFiles, readProjectFile, saveProjectFiles } from "@/lib/client/projects";
import { useLoad, useUI, Empty, Loading, Spinner, formatBytes, cx } from "./ui";

type Change = { path: string; content?: string; base64?: string; delete?: boolean };

export function FileManager({ projectId, onSaved }: { projectId: string; onSaved?: () => void }) {
  const { act, confirm, toast } = useUI();
  const { data, reload } = useLoad(() => listProjectFiles(projectId), [projectId]);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<{ path: string; kind: "text" | "image" | "binary"; content: string; original: string } | null>(null);
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [busy, setBusy] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const upRef = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLDivElement>(null);

  const files = useMemo(() => {
    const base = (data?.files ?? []).filter((f) => !changes[f.path]?.delete);
    const added = Object.values(changes).filter((c) => !c.delete && !base.some((b) => b.path === c.path)).map((c) => ({ path: c.path, size: (c.content ?? "").length, text: c.content !== undefined }));
    return [...base, ...added].filter((f) => f.path.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.path.localeCompare(b.path));
  }, [data, changes, q]);

  const openFile = async (path: string) => {
    const pending = changes[path];
    if (pending?.content !== undefined) { setOpen({ path, kind: "text", content: pending.content, original: pending.content }); return; }
    setLoadingFile(true);
    const r = await act(readProjectFile(projectId, path));
    setLoadingFile(false);
    if (r) setOpen({ path, kind: r.kind, content: r.content, original: r.content });
  };
  const edit = (content: string) => {
    if (!open) return;
    setOpen({ ...open, content });
    setChanges((c) => ({ ...c, [open.path]: { path: open.path, content } }));
  };
  const save = async (deploy: boolean) => {
    const list = Object.values(changes);
    if (!list.length) return toast("info", "No unsaved changes");
    setBusy(true);
    const r = await act(saveProjectFiles(projectId, list, `Edited ${list.map((c) => c.path.split("/").pop()).join(", ").slice(0, 70)}`, deploy), deploy ? "Saved — new version deploying" : "Saved as new version");
    setBusy(false);
    if (r) { setChanges({}); reload(); onSaved?.(); if (open) setOpen({ ...open, original: open.content }); }
  };
  const newFile = () => {
    const path = prompt("New file path (e.g. pages/about.html)")?.trim();
    if (!path) return;
    setChanges((c) => ({ ...c, [path]: { path, content: "" } }));
    setOpen({ path, kind: "text", content: "", original: "" });
  };
  const del = async (path: string) => {
    if (!(await confirm({ title: `Delete ${path}?`, message: "Takes effect when you save (a backup is created first).", danger: true, confirmText: "Mark for deletion" }))) return;
    setChanges((c) => ({ ...c, [path]: { path, delete: true } }));
    if (open?.path === path) setOpen(null);
  };
  const upload = (f: File, target?: string) => {
    if (f.size > 10 * 1024 * 1024) return toast("error", "File exceeds 10 MB");
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const path = target ?? (prompt("Save as path", f.name)?.trim() || "");
      if (!path) return;
      setChanges((c) => ({ ...c, [path]: { path, base64: dataUrl.split(",")[1] } }));
      if (f.type.startsWith("image/")) setOpen({ path, kind: "image", content: dataUrl, original: "" });
      toast("success", `${path} staged — save to apply`);
    };
    reader.readAsDataURL(f);
  };

  if (!data) return <Loading />;
  const pending = Object.keys(changes).length;
  const lines = open?.kind === "text" ? open.content.split("\n").length : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <div className="flex max-h-[620px] flex-col rounded-2xl border border-line" style={{ background: "color-mix(in srgb, var(--bg) 45%, transparent)" }}>
        <div className="flex items-center gap-2 border-b border-line p-2.5">
          <div className="relative flex-1"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-dim" /><input className="input !h-9 pl-8 text-xs" placeholder="Search files" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <button className="btn btn-sm btn-icon" title="New file" onClick={newFile}><Plus className="size-4" /></button>
          <button className="btn btn-sm btn-icon" title="Upload file / image" onClick={() => upRef.current?.click()}><Upload className="size-4" /></button>
          <input ref={upRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
        </div>
        <div className="flex-1 overflow-y-auto p-1.5">
          {files.length === 0 ? <div className="p-4 text-center text-xs text-dim">No files</div> : files.map((f) => {
            const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "";
            const name = f.path.slice(dir.length);
            const Icon = /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(f.path) ? FileImage : f.text ? FileCode2 : File;
            const changed = !!changes[f.path];
            return (
              <div key={f.path} className={cx("group flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition", open?.path === f.path ? "bg-accent/15 text-fg" : "text-muted hover:bg-[var(--panel-hi)] hover:text-fg")}>
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => openFile(f.path)}>
                  <Icon className="size-3.5 shrink-0 text-accent" />
                  <span className="min-w-0 truncate">{dir && <span className="text-dim">{dir}</span>}{name}</span>
                  {changed && <span className="size-1.5 shrink-0 rounded-full bg-warn" />}
                </button>
                <span className="shrink-0 text-[0.6rem] text-dim group-hover:hidden">{formatBytes(f.size)}</span>
                <button className="hidden shrink-0 text-dim hover:text-bad group-hover:block" onClick={() => del(f.path)}><Trash2 className="size-3.5" /></button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5 border-t border-line p-2 text-[0.68rem] text-dim"><Folder className="size-3.5" />{data.files.length} files · active version</div>
      </div>

      <div className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-line" style={{ background: "#07061a" }}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2" style={{ background: "color-mix(in srgb, var(--panel-hi) 60%, transparent)" }}>
          <Code2 className="size-4 text-accent" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#c4b5fd]">{open?.path ?? "Select a file"}</span>
          {open?.kind === "text" && open.content !== open.original && <button className="btn btn-sm btn-ghost" onClick={() => edit(open.original)}><RotateCcw className="size-3.5" />Revert</button>}
          {open?.kind === "image" && <label className="btn btn-sm cursor-pointer"><Upload className="size-3.5" />Replace image<input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f && open) upload(f, open.path); e.target.value = ""; }} /></label>}
          <AnimatePresence>{pending > 0 && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} className="chip text-warn">{pending} unsaved</motion.span>}</AnimatePresence>
          <button className="btn btn-sm" disabled={busy || !pending} onClick={() => save(false)}>{busy ? <Spinner className="size-3.5" /> : <Save className="size-3.5" />}Save</button>
          <button className="btn btn-sm btn-primary" disabled={busy || !pending} onClick={() => save(true)}><Rocket className="size-3.5" />Save & Deploy</button>
        </div>
        <div className="relative flex-1">
          {loadingFile ? <div className="p-6"><Loading rows={6} /></div> : !open ? (
            <Empty icon={<FileCode2 className="size-6" />} title="Open a file to view or edit its source" />
          ) : open.kind === "text" ? (
            <div className="absolute inset-0 flex overflow-hidden">
              <div ref={gutter} className="code select-none overflow-hidden border-r border-line py-3 pl-3 pr-2 text-right text-[#4c4a7a]" style={{ minWidth: 48 }}>
                {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
              </div>
              <textarea value={open.content} onChange={(e) => edit(e.target.value)} spellCheck={false}
                onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
                onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); const t = e.currentTarget; const s = t.selectionStart; const v = t.value.slice(0, s) + "  " + t.value.slice(t.selectionEnd); edit(v); requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2; }); } if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(false); } }}
                className="code h-full flex-1 resize-none whitespace-pre bg-transparent p-3 text-[#e2e0ff] outline-none" style={{ tabSize: 2 }} />
            </div>
          ) : open.kind === "image" ? (
            <div className="grid h-full place-items-center p-6" style={{ backgroundImage: "repeating-conic-gradient(#ffffff08 0 25%, transparent 0 50%)", backgroundSize: "20px 20px" }}>
              {open.content ? <img src={open.content} alt={open.path} className="max-h-[440px] max-w-full rounded-xl shadow-2xl" /> : <span className="text-sm text-dim">Image too large to preview</span>}
            </div>
          ) : <Empty icon={<File className="size-6" />} title="Binary file — replace it by uploading a new file with the same path" />}
        </div>
      </div>
    </div>
  );
}
