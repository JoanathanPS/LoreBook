"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveCourseList, approveOfficialDrafts, reviewTemplate } from "@/lib/actions/syllabus";
import styles from "./Syllabus.module.css";

export function ReviewButtons({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (status: "approved" | "rejected") =>
    start(async () => {
      const res = await reviewTemplate(id, status);
      setError(res.error ?? null);
      if (!res.error) router.refresh();
    });
  return (
    <span className={styles.row}>
      <button type="button" className={styles.btn} disabled={pending} onClick={() => act("approved")}>
        Approve
      </button>
      <button type="button" className={styles.btn} disabled={pending} onClick={() => act("rejected")}>
        Reject
      </button>
      {error && <span className={styles.error}>{error}</span>}
    </span>
  );
}

export function ApproveAllButton({ university, regulation, count }: { university: string; regulation: string; count: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className={styles.row}>
      <button
        type="button"
        className={styles.btn}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await approveOfficialDrafts(university, regulation);
            setMsg(res.error ?? `Approved ${res.count ?? 0}.`);
            if (!res.error) router.refresh();
          })
        }
      >
        Approve all {count} official {university} {regulation} drafts
      </button>
      {msg && <span className={styles.note}>{msg}</span>}
    </span>
  );
}

export function ApproveListButton({
  university,
  regulation,
  createdBy,
  count,
}: {
  university: string;
  regulation: string;
  createdBy: string;
  count: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className={styles.row}>
      <button
        type="button"
        className={styles.btn}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await approveCourseList(university, regulation, createdBy);
            setMsg(res.error ?? `Approved ${res.count ?? 0}.`);
            if (!res.error) router.refresh();
          })
        }
      >
        Approve this list of {count}
      </button>
      {msg && <span className={styles.note}>{msg}</span>}
    </span>
  );
}
