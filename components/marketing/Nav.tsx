import Link from "next/link";
import { Lockup } from "@/components/brand/Logo";
import { ThemeToggle } from "@/components/app/ThemeToggle";
import { Button } from "@/components/ui/button";
import styles from "./Nav.module.css";

const LINKS = [
  { href: "/#chapters", label: "Chapters" },
  { href: "/#how-it-works", label: "How it works" },
];

export function Nav() {
  return (
    <header className={styles.nav}>
      <div className={styles.inner}>
        <Link href="/" className={styles.brand}>
          <Lockup className={styles.logoImg} />
        </Link>

        <nav className={styles.links}>
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href}>
              {link.label}
            </Link>
          ))}
        </nav>

        <div className={styles.actions}>
          <ThemeToggle />
          <Button
            render={<Link href="/login" />}
            nativeButton={false}
            variant="ghost"
            size="sm"
          >
            Sign in
          </Button>
          <Button
            render={<Link href="/login?mode=signup" />}
            nativeButton={false}
            size="sm"
          >
            Get started
          </Button>
        </div>
      </div>
    </header>
  );
}
