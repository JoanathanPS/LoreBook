"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Lockup } from "@/components/brand/Logo";
import styles from "./Nav.module.css";

/** Share of the ride spent shrinking, so the logo is small before it meets the bar. */
const SHRINK_BY = 0.7;

/**
 * The nav logo. On the landing page the big cover logo travels here: it
 * scrolls up with the page while shrinking towards the left, and this one
 * takes over the moment it docks. The slot keeps its size throughout, so
 * nothing else in the bar moves.
 */
export function NavBrand() {
  const onLanding = usePathname() === "/";
  const [docked, setDocked] = useState(false);
  const slotRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const cover = document.querySelector<HTMLElement>("[data-cover-logo]");
    const coverLockup = cover?.firstElementChild;
    const slotLockup = slotRef.current?.firstElementChild;
    if (!onLanding || !cover || !coverLockup || !slotLockup) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let from = 0;
    let to = 0;
    let originX = 0;
    let insetX = 0;
    let centreY = 0;
    let endScale = 1;
    let distance = 1;

    const update = () => {
      const y = Math.max(0, window.scrollY);
      const isDocked = y >= distance;
      setDocked(isDocked);
      cover.style.visibility = isDocked ? "hidden" : "";
      if (still) return;
      const t = Math.min(1, y / (distance * SHRINK_BY));
      const eased = t * t * (3 - 2 * t);
      const scale = 1 + (endScale - 1) * eased;
      const left = from + (to - from) * eased;
      const x = left - originX - scale * insetX;
      cover.style.transform = `translate(${x}px, ${centreY * (1 - scale)}px) scale(${scale})`;
    };

    const measure = () => {
      cover.style.transform = "none";
      const box = cover.getBoundingClientRect();
      const big = coverLockup.getBoundingClientRect();
      const small = slotLockup.getBoundingClientRect();
      from = big.left;
      to = small.left;
      originX = box.left;
      insetX = big.left - box.left;
      centreY = big.top - box.top + big.height / 2;
      endScale =
        parseFloat(getComputedStyle(slotLockup).fontSize) /
        parseFloat(getComputedStyle(cover).fontSize);
      distance = Math.max(
        1,
        big.top + big.height / 2 + window.scrollY - (small.top + small.height / 2),
      );
      update();
    };

    measure();
    let active = true;
    document.fonts.ready.then(() => active && measure());
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      active = false;
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", measure);
      cover.style.transform = "";
      cover.style.visibility = "";
    };
  }, [onLanding]);

  return (
    <Link ref={slotRef} href="/" className={styles.brand} data-hidden={onLanding && !docked}>
      <Lockup className={styles.logoImg} />
    </Link>
  );
}
