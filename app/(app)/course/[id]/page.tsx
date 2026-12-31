import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarCheck, FileText, GraduationCap, MessageSquare, Network, Radio } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadCourseContributors } from "@/lib/collab/contributors";
import { averageMasteryByCourse, type CourseMasteryRow } from "@/lib/study/course-mastery";
import { courseLineVar } from "@/lib/course-color";
import { DocumentLiveProvider } from "@/components/library/DocumentLiveProvider";
import { LiveDocumentStatus } from "@/components/library/LiveDocumentStatus";
import { UploadDropzone } from "@/components/library/UploadDropzone";
import { MediaSources } from "@/components/library/MediaSources";
import { ContributorBadge } from "@/components/library/ContributorBadge";
import { PastPaperChip } from "@/components/library/PastPaperChip";
import { SyllabusCard } from "@/components/syllabus/SyllabusCard";
import { SyllabusLinker } from "@/components/syllabus/SyllabusLinker";
import { syllabusDefaults } from "@/lib/colleges";
import { getTemplate } from "@/lib/syllabus/templates";
import { createAdminClient, hasAdminConfig } from "@/lib/supabase/admin";
import { ShareToLoreButton } from "@/components/lore/ShareToLoreButton";
import { InviteButton } from "@/components/collab/InviteButton";
import { DeleteCourseButton } from "@/components/library/DeleteCourseButton";
import { CourseTitle } from "@/components/library/CourseTitle";
import { ClassPanel } from "@/components/class/ClassPanel";
import { EnableClassButton } from "@/components/class/TeacherControls";
import styles from "./page.module.css";

interface DocRow {
  id: string;
  title: string;
  type: string;
  status: string;
  stage: string | null;
  progress: number | null;
  processing_started_at: string | null;
  error_message: string | null;
  user_id: string;
  created_at: string | null;
  is_exam_paper: boolean | null;
  document_chunks: { count: number }[];
}

interface CourseRow {
  id: string;
  name: string;
  user_id: string;
  template_id: string | null;
  documents: DocRow[] | null;
}

const TYPE_LABEL: Record<string, string> = {
  pdf: "PDF",
  pptx: "Slides",
  ppt: "Slides",
  docx: "Doc",
  image: "Image",
  audio: "Audio",
  video: "Video",
  text: "Notes",
};

const t = (v: string | null | undefined) => (v ? new Date(v).getTime() || 0 : 0);

/** A course's hub: its sources, its practice material, its people. */
export default async function CourseHubPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, { data: masteryRows }, contributors] = await Promise.all([
    supabase
      .from("courses")
      .select(
        "id, name, user_id, template_id, documents(id, title, type, status, stage, progress, processing_started_at, error_message, user_id, created_at, is_exam_paper, document_chunks(count))",
      )
      .eq("id", id)
      .maybeSingle<CourseRow>(),
    supabase
      .from("mastery_scores")
      .select("score, concepts!inner(course_id)")
      .eq("user_id", user.id)
      .eq("concepts.course_id", id)
      .returns<CourseMasteryRow[]>(),
    loadCourseContributors(supabase),
  ]);
  if (!course) notFound();

  const isOwner = course.user_id === user.id;
  const { data: classRow } = await supabase.from("classes").select("course_id").eq("course_id", id).maybeSingle();
  const isClass = !!classRow;
  const { data: claims } = isOwner && !isClass ? await supabase.auth.getClaims() : { data: null };
  const isTeacher = (claims?.claims?.user_metadata as Record<string, unknown> | undefined)?.role === "teacher";
  const template = course.template_id ? await getTemplate(supabase, course.template_id) : null;
  const needsTopics = !!template && template.units.length === 0;
  const { data: profile } =
    isOwner && !template
      ? await supabase.from("profiles").select("college").eq("user_id", user.id).maybeSingle<{ college: string | null }>()
      : { data: null };
  // Which of my sources are shared with this course's lore (server-only table).
  const myReadyIds = (course.documents ?? []).filter((d) => d.user_id === user.id && d.status === "ready").map((d) => d.id);
  const sharedIds = new Set<string>();
  if (template && myReadyIds.length && hasAdminConfig()) {
    const { data: shares } = await createAdminClient().from("lore_shares").select("document_id").in("document_id", myReadyIds);
    for (const r of shares ?? []) sharedIds.add(r.document_id as string);
  }
  const docs = [...(course.documents ?? [])].sort((a, b) => t(b.created_at) - t(a.created_at));
  const people = contributors.get(course.id) ?? new Map<string, string>();
  const isGroup = !isOwner || people.size > 1;
  const mastery = averageMasteryByCourse(masteryRows).get(course.id) ?? null;
  const ready = docs.filter((d) => d.status === "ready").length;
  const syllabusSection = (
        <section className={styles.section} aria-labelledby="syllabus">
          <div className={styles.sectionHead}>
            <h2 id="syllabus">Syllabus</h2>
            {template && !needsTopics && (
              <span className={styles.count}>
                {template.units.length} {template.units.length === 1 ? "unit" : "units"}
              </span>
            )}
          </div>
          {template && <SyllabusCard template={template} courseId={course.id} canEdit={isOwner} />}
          {isOwner && (!template || needsTopics) && (
            <SyllabusLinker
              courseId={course.id}
              suggestion={template?.code ?? course.name}
              defaults={template ?? syllabusDefaults(profile?.college)}
              listed={needsTopics}
            />
          )}
        </section>
  );

  const sources = docs.filter((d) => !d.is_exam_paper);
  const papers = docs.filter((d) => d.is_exam_paper);

  const docList = (list: DocRow[]) => (
    <ul className={styles.table}>
      {list.map((doc) => (
        <li key={doc.id} className={styles.docRow}>
          <FileText size={16} className={styles.docIcon} aria-hidden />
          <Link href={`/document/${doc.id}`} className={styles.docTitle} title={doc.title}>
            {doc.title}
          </Link>
          <span className={styles.docType}>{TYPE_LABEL[doc.type] ?? doc.type}</span>
          <PastPaperChip
            documentId={doc.id}
            isExamPaper={!!doc.is_exam_paper}
            canEdit={doc.user_id === user.id}
          />
          {template && doc.user_id === user.id && doc.status === "ready" && (
            <ShareToLoreButton documentId={doc.id} shared={sharedIds.has(doc.id)} />
          )}
          {isGroup && (
            <ContributorBadge
              uploaderId={doc.user_id}
              currentUserId={user.id}
              name={people.get(doc.user_id) ?? null}
            />
          )}
          <span className={styles.docStatus}>
            <LiveDocumentStatus
              initial={{
                id: doc.id,
                status: doc.status,
                stage: doc.stage,
                progress: doc.progress ?? 0,
                error_message: doc.error_message,
                processing_started_at: doc.processing_started_at,
              }}
              title={doc.title}
              chunkCount={doc.document_chunks[0]?.count ?? 0}
              canManage={doc.user_id === user.id}
            />
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className={styles.page} style={{ "--line": courseLineVar(course.id) } as React.CSSProperties}>
      <header className={styles.head}>
        <span className={styles.lineMark} aria-hidden />
        <div className={styles.titleRow}>
          <div>
            <CourseTitle courseId={course.id} name={course.name} canEdit={isOwner} />
            <p className={styles.sub}>
              {ready} {ready === 1 ? "source" : "sources"} ready
              {mastery !== null && <> · {Math.round(mastery * 100)}% mastered</>}
              {people.size > 1 && <> · {people.size} riders</>}
            </p>
          </div>
          <Link href={`/chat/${course.id}`} className={styles.ask}>
            <MessageSquare size={17} /> Ask this course
          </Link>
        </div>
        <nav className={styles.tools} aria-label="Course tools">
          <Link href={`/map/${course.id}`} className={styles.tool}>
            <Network size={15} /> Line map
          </Link>
          <Link href="/plan" className={styles.tool}>
            <CalendarCheck size={15} /> Timetable
          </Link>
          <Link href={`/live/new?course=${course.id}`} className={styles.tool}>
            <Radio size={15} /> Live quiz
          </Link>
          {isOwner && isClass && (
            <Link href={`/class/${course.id}`} className={styles.tool} data-testid="class-dashboard-link">
              <GraduationCap size={15} /> Class dashboard
            </Link>
          )}
          {isOwner && !isClass && <InviteButton courseId={course.id} />}
          {isOwner && !isClass && isTeacher && <EnableClassButton courseId={course.id} />}
        </nav>
        {isClass && !isOwner && (
          <ClassPanel supabase={supabase} courseId={course.id} userId={user.id} teacherName={people.get(course.user_id) ?? null} />
        )}
      </header>

      {template && syllabusSection}

      <DocumentLiveProvider userId={user.id}>
        <section className={styles.section} aria-labelledby="sources">
          <div className={styles.sectionHead}>
            <h2 id="sources">Sources</h2>
            <span className={styles.count}>{sources.length}</span>
          </div>
          <UploadDropzone courseId={course.id} compact={sources.length > 0} />
          <MediaSources courseId={course.id} />
          {sources.length > 0 ? (
            docList(sources)
          ) : (
            <p className={styles.hint}>
              Drop in lecture slides and notes, paste a YouTube lecture, or record one. Answers cite the page, or the second in the video.
            </p>
          )}
        </section>

        <section className={styles.section} aria-labelledby="papers">
          <div className={styles.sectionHead}>
            <h2 id="papers">Past papers</h2>
            <span className={styles.count}>{papers.length}</span>
          </div>
          <p className={styles.lead}>
            Old university papers, internals and question banks sharpen the exam forecast on the Line map.
            Papers dropped in Sources are spotted automatically.
          </p>
          <UploadDropzone courseId={course.id} compact examPaper />
          {papers.length > 0 && docList(papers)}
        </section>
      </DocumentLiveProvider>

      {!template && isOwner && syllabusSection}


      {people.size > 1 && (
        <section className={styles.section} aria-labelledby="riders">
          <div className={styles.sectionHead}>
            <h2 id="riders">Riders</h2>
            <span className={styles.count}>{people.size}</span>
          </div>
          <ul className={styles.people}>
            {[...people.entries()].map(([uid, name]) => (
              <li key={uid}>
                <span className={styles.avatar} aria-hidden>
                  {(name || "?").slice(0, 1).toUpperCase()}
                </span>
                {uid === user.id ? "You" : name}
                {uid === course.user_id && <span className={styles.ownerTag}>owner</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {isOwner && (
        <section className={styles.danger} aria-labelledby="danger">
          <div>
            <h2 id="danger">Delete course</h2>
            <p className={styles.hint}>Removes its sources, chats and practice material for everyone in it.</p>
          </div>
          <DeleteCourseButton courseId={course.id} courseName={course.name} />
        </section>
      )}
    </div>
  );
}
