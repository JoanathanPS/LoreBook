import { Skeleton } from "@/components/ui/skeleton";
import s from "../../../route-skeletons.module.css";

/** Mirrors ChatPanel: header, one message column, composer. */
export default function ChatLoading() {
  return (
    <div className={s.chat} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading chat…</span>
      <div className={s.chatMain}>
        <div className={s.chatMessages}>
          <Skeleton className={s.bubbleUser} />
          <Skeleton className={s.bubbleAssistant} />
          <Skeleton className={s.bubbleUser} />
          <Skeleton className={s.bubbleAssistant} />
        </div>
        <div className={s.chatComposer}>
          <Skeleton style={{ height: "3.5rem", borderRadius: "1.5rem" }} />
        </div>
      </div>
    </div>
  );
}
