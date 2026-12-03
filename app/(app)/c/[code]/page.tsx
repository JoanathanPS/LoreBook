import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { TEACHER_NEVER_SEES, TEACHER_SEES } from "@/lib/class/load";
import { JoinClassForm } from "@/components/class/JoinClassForm";
import styles from "@/components/class/class.module.css";

export const metadata = { title: "Join class" };

interface Preview {
  course_id: string;
  course_name: string;
  teacher_name: string;
  status: "ok" | "owner" | "member";
  roster: { id: string; name: string }[] | null;
}

/** /c/<CODE>: the link and QR a teacher shares with the class. */
export default async function JoinClassPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = raw.toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) notFound();

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/c/${code}`);

  const { data, error } = await supabase.rpc("class_preview", { p_code: code }).maybeSingle<Preview>();
  if (error) throw new Error(`Couldn't open this class: ${error.message}`);

  if (!data) {
    return (
      <div className={styles.joinWrap}>
        <div className={styles.joinCard}>
          <h1>Class not found</h1>
          <p className={styles.hint}>The code {code} doesn&apos;t match a class. Your teacher may have made a new code.</p>
        </div>
      </div>
    );
  }

  if (data.status !== "ok") {
    return (
      <div className={styles.joinWrap}>
        <div className={styles.joinCard}>
          <h1>You&apos;re already in {data.course_name}</h1>
          <div className={styles.joinForm}>
            <Button render={<Link href={data.status === "owner" ? `/class/${data.course_id}` : `/course/${data.course_id}`} />} nativeButton={false}>
              {data.status === "owner" ? "Open class dashboard" : "Open course"}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.joinWrap}>
      <div className={styles.joinCard}>
        <p className={styles.eyebrow}>Class</p>
        <h1>Join {data.course_name}</h1>
        <p className={styles.hint}>
          {data.teacher_name} set this up. You get their notes, quizzes and vivas in LoreBook.
        </p>
        <details className={styles.sees}>
          <summary>What {data.teacher_name} will see</summary>
          <ul>
            {TEACHER_SEES.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className={styles.muted} style={{ margin: "0.5rem 0 0" }}>
            Never: {TEACHER_NEVER_SEES.join(", ").toLowerCase()}.
          </p>
        </details>
        <JoinClassForm code={code} roster={data.roster} />
      </div>
    </div>
  );
}
