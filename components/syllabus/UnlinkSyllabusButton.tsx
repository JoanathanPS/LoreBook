"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { linkCourseTemplate } from "@/lib/actions/syllabus";
import styles from "./Syllabus.module.css";

export function UnlinkSyllabusButton({ courseId }: { courseId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={styles.linkBtn}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await linkCourseTemplate(courseId, null);
          if (!res.error) router.refresh();
        })
      }
    >
      Change syllabus
    </button>
  );
}
