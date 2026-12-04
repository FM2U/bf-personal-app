"use client";

import { useEffect, useState } from "react";
import { dealLinkChoices } from "@/app/actions/broker-links";
import { linkChoices, linkDefault, type LinkRecord } from "@/lib/work/deal-of-contact";

/**
 * The Deal field of the Log a call, Log a meeting and Email windows (release 2b, Bram 2026-12-04;
 * claude/2026-12-04-report-counts-release-2b-build-plan.md): the open deal, job or lead the entry is linked to. Once
 * a person is chosen the field starts on that person's deal when they are the Broker or the Associate on exactly one
 * open deal; the person's own deals are listed first, then every other open record; "No deal" is always allowed. A
 * choice made by hand is kept when the person changes. The records are read when the window opens.
 */
export function DealField({ id, contactId, value, onChange, className, testId = "deal-field", keep = false }: { id: string; contactId: string | null; value: string | null; onChange: (dealId: string | null) => void; className?: string; testId?: string; /** The window opened with a deal already set (an email written from a deal's page): the field keeps it. */ keep?: boolean }) {
  const [records, setRecords] = useState<LinkRecord[] | null>(null);
  const [touched, setTouched] = useState(keep);
  useEffect(() => {
    let on = true;
    dealLinkChoices()
      .then((r) => on && setRecords(r.ok ? r.records : []))
      .catch(() => on && setRecords([]));
    return () => {
      on = false;
    };
  }, []);
  // Until a deal is chosen by hand, the field follows the person: their one open deal, else none.
  const auto = records ? linkDefault(records, contactId) : null;
  useEffect(() => {
    if (records && !touched && auto !== value) onChange(auto);
  }, [records, touched, auto, value, onChange]);
  const { own, groups } = linkChoices(records ?? [], contactId);
  return (
    <select
      id={id}
      value={value ?? ""}
      disabled={!records}
      onChange={(e) => {
        setTouched(true);
        onChange(e.target.value || null);
      }}
      className={className}
      data-testid={testId}
      data-auto={!touched && !!auto ? "1" : "0"}
    >
      <option value="">{records ? "No deal" : "Reading your deals..."}</option>
      {own.length ? (
        <optgroup label="This person's deals">
          {own.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      {groups.map((g) => (
        <optgroup key={g.label} label={own.length ? `Other: ${g.label}` : g.label}>
          {g.items.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
