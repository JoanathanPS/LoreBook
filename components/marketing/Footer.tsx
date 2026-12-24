import { Lockup } from "@/components/brand/Logo";
import styles from "./Footer.module.css";

const COLUMNS = [
  {
    title: "Product",
    links: [
      { label: "Chapters", href: "/#chapters" },
      { label: "How it works", href: "/#how-it-works" },
      { label: "Try without signing up", href: "/try" },
      { label: "Android app", href: "https://github.com/JoanathanPS/LoreBook/releases/latest" },
    ],
  },
  {
    title: "Account",
    links: [
      { label: "Sign in", href: "/login" },
      { label: "Create an account", href: "/login?mode=signup" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: "/privacy" },
      { label: "Terms", href: "/terms" },
    ],
  },
] as const;

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.columns}>
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <div className={styles.columnTitle}>{col.title}</div>
              <div className={styles.columnLinks}>
                {col.links.map((link) => (
                  <a key={link.label} href={link.href}>
                    {link.label}
                  </a>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className={styles.colophon}>
          <Lockup className={styles.mark} />
          <span>© {year} LoreBook — free for every classroom.</span>
        </div>
      </div>
    </footer>
  );
}
