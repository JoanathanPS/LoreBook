import { FileText } from "lucide-react";
import styles from "./CitedChat.module.css";

export function CitedChat() {
  return (
    <div className={styles.panel}>
      <div className={styles.panelChrome}>
        <span className={styles.chromeLabel}>thermodynamics-week6.pdf — chat</span>
      </div>
      <div className={styles.panelBody}>
        <div className={styles.bubbleUser}>why does entropy increase in an irreversible process?</div>
        <div className={styles.bubbleAi}>
          <span>
            Because irreversible processes generate entropy internally — the Clausius inequality
            gives dS &gt; δQ/T, so total entropy (system + surroundings) always rises.
          </span>
          <span className={styles.citation}>
            <FileText size={12} />
            p. 14, eq. 6.2
          </span>
        </div>
      </div>
    </div>
  );
}
