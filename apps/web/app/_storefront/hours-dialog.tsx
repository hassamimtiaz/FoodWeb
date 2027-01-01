"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ClockIcon, MapPinIcon, XIcon, cn } from "@/components/ui";

/** One branch, worked out on the server (status in the business's time zone). */
export type BranchInfo = {
  id: string;
  name: string;
  statusText: string;
  open: boolean;
  address: string | null;
  mapsUrl: string | null;
  week: { day: string; text: string; today: boolean }[];
  chips: string[];
};

/** "Hours & locations": every branch's status, address, directions and weekly hours. */
export function HoursDialog({ branches, className }: { branches: BranchInfo[]; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn("inline-flex items-center gap-1.5 text-sm font-bold underline-offset-4 hover:underline", className)}>
        <ClockIcon className="size-4" /> Hours &amp; locations
      </button>
      {open && <Sheet branches={branches} onClose={() => setOpen(false)} />}
    </>
  );
}

function Sheet({ branches, onClose }: { branches: BranchInfo[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        "mx-auto mt-auto mb-0 max-h-[90dvh] w-full max-w-lg overflow-y-auto bg-surface p-0 text-ink shadow-pop",
        "rounded-t-[calc(var(--brand-radius)+8px)] sm:m-auto sm:rounded-[calc(var(--brand-radius)+8px)] backdrop:bg-backdrop",
      )}
    >
      <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
        <h2 id={titleId} className="text-xl font-bold">Hours &amp; locations</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-subtle"><XIcon /></button>
      </div>
      <div className="divide-y divide-line">
        {branches.map((b) => (
          <section key={b.id} aria-label={b.name} className="space-y-3 px-5 py-5">
            <div>
              {branches.length > 1 && <h3 className="text-lg font-bold">{b.name}</h3>}
              <p className="flex items-center gap-2 text-sm font-bold">
                <span aria-hidden="true" className={cn("size-2 rounded-full", b.open ? "bg-accent" : "bg-line-strong")} />
                {b.statusText}
              </p>
            </div>
            {b.address && (
              <p className="flex gap-2 text-sm">
                <MapPinIcon className="mt-0.5 size-4 shrink-0" />
                <span>
                  <span className="whitespace-pre-line">{b.address}</span>
                  {b.mapsUrl && (
                    <a href={b.mapsUrl} target="_blank" rel="noopener noreferrer" className="mt-0.5 block font-semibold underline-offset-4 hover:underline">Get directions</a>
                  )}
                </span>
              </p>
            )}
            {b.chips.length > 0 && (
              <ul className="flex flex-wrap gap-2 text-xs font-semibold">
                {b.chips.map((c) => <li key={c} className="rounded-full bg-subtle px-2.5 py-1">{c}</li>)}
              </ul>
            )}
            <table className="w-full text-sm">
              <caption className="sr-only">Opening hours</caption>
              <tbody>
                {b.week.map((d) => (
                  <tr key={d.day} className={cn(d.today && "font-bold")}>
                    <th scope="row" className="py-0.5 pr-4 text-left font-[inherit]">{d.day}</th>
                    <td className="py-0.5 text-right tabular-nums">{d.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </dialog>
  );
}
