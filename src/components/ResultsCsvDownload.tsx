"use client";

import { useMemo, useState } from "react";

export type ResultsCsvOption = {
  value: string;
  label: string;
};

/**
 * Dropdown + download for handing a list (or all lists) back with outcomes/notes.
 */
export function ResultsCsvDownload({
  kind,
  options,
  defaultValue,
  label = "Download results CSV",
}: {
  kind: "recovery" | "additional";
  options: ResultsCsvOption[];
  defaultValue?: string;
  label?: string;
}) {
  const allValue = "all";
  const choices = useMemo(
    () => [{ value: allValue, label: "All lists (one file)" }, ...options],
    [options],
  );
  const [selected, setSelected] = useState(
    defaultValue && choices.some((c) => c.value === defaultValue)
      ? defaultValue
      : choices[0]?.value || allValue,
  );

  const href = useMemo(() => {
    if (kind === "additional") {
      if (selected === allValue) return "/api/additional-lists/export?scope=all";
      return `/api/additional-lists/export?list=${encodeURIComponent(selected)}`;
    }
    if (selected === allValue) return "/api/lists/results-export?scope=all";
    return `/api/lists/results-export?status=${encodeURIComponent(selected)}`;
  }, [kind, selected]);

  if (options.length === 0) return null;

  return (
    <div
      className="row"
      style={{
        flexWrap: "wrap",
        gap: "0.65rem",
        alignItems: "center",
        marginBottom: "0.85rem",
      }}
    >
      <label className="muted" style={{ fontSize: "0.9rem", margin: 0 }}>
        {label}
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          style={{ marginLeft: "0.5rem" }}
          aria-label={label}
        >
          {choices.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
      <a className="btn secondary" href={href}>
        Download CSV
      </a>
      <span className="muted" style={{ fontSize: "0.85rem" }}>
        Includes last outcome, notes, attempts, and dialed today — full list for handoff.
      </span>
    </div>
  );
}
