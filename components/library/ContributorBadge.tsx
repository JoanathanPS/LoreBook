import styles from "./ContributorBadge.module.css";

/**
 * "added by you" / "added by Priya" on a document in a shared course.
 * `name` comes from get_my_course_contributors() (migration 0021); it is
 * null when the uploader has left the course or the RPC isn't available.
 */
export function ContributorBadge({
  uploaderId,
  currentUserId,
  name,
}: {
  uploaderId: string;
  currentUserId: string;
  name: string | null;
}) {
  const label = uploaderId === currentUserId ? "you" : (name ?? "a classmate");
  return (
    <span className={styles.badge} title={`Added by ${label}`}>
      added by {label}
    </span>
  );
}
