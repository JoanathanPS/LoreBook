import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

/**
 * Landing-page scroll motion: Lenis smooth scroll, section reveals, the line
 * that fills, and the magnetic button. Wires itself onto the data-reveal,
 * data-line and data-magnetic attributes and returns a cleanup function.
 */
export function startLandingMotion() {
  gsap.registerPlugin(ScrollTrigger);

  const lenis = new Lenis({ duration: 1.1, smoothWheel: true });
  lenis.on("scroll", ScrollTrigger.update);
  const raf = (time: number) => lenis.raf(time * 1000);
  gsap.ticker.add(raf);
  gsap.ticker.lagSmoothing(0);

  // Lenis runs its own scroll loop, so clicks on in-page links go through it;
  // a native jump would race it. A #hash in the first URL needs nothing: the
  // browser has already jumped there, and Lenis starts from that position.
  const NAV_OFFSET = -72;

  const onAnchorClick = (e: MouseEvent) => {
    const anchor = (e.target as HTMLElement).closest('a[href^="#"]');
    if (!anchor) return;
    const id = anchor.getAttribute("href");
    if (!id || id === "#" || !document.querySelector(id)) return;
    e.preventDefault();
    lenis.scrollTo(id, { offset: NAV_OFFSET });
  };
  document.addEventListener("click", onAnchorClick);

  const ctx = gsap.context(() => {
    gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) => {
      // This file arrives after first paint: never hide what is already on screen.
      if (el.getBoundingClientRect().top < window.innerHeight) return;
      gsap.from(el, {
        y: 28,
        opacity: 0,
        duration: 0.6,
        ease: "power2.out",
        scrollTrigger: { trigger: el, start: "top 88%" },
      });
    });

    // The course line fills as you ride down it.
    gsap.from("[data-line-fill]", {
      scaleY: 0,
      ease: "none",
      scrollTrigger: { trigger: "[data-line]", start: "top 75%", end: "bottom 65%", scrub: true },
    });

    // The wrapper stays put and is what we measure and listen on; only its
    // child moves. Moving and measuring the same element made the target
    // chase the cursor, and the shifting hit area fired mouseleave at the
    // edges, so the button jittered.
    document.querySelectorAll<HTMLElement>("[data-magnetic]").forEach((el) => {
      const target = (el.firstElementChild as HTMLElement | null) ?? el;
      const xTo = gsap.quickTo(target, "x", { duration: 0.5, ease: "power3.out" });
      const yTo = gsap.quickTo(target, "y", { duration: 0.5, ease: "power3.out" });
      const MAX_SHIFT = 6;
      const clamp = gsap.utils.clamp(-MAX_SHIFT, MAX_SHIFT);

      const onMove = (e: MouseEvent) => {
        const rect = el.getBoundingClientRect();
        xTo(clamp((e.clientX - (rect.left + rect.width / 2)) * 0.12));
        yTo(clamp((e.clientY - (rect.top + rect.height / 2)) * 0.2));
      };
      const onLeave = () => {
        xTo(0);
        yTo(0);
      };

      el.addEventListener("mousemove", onMove);
      el.addEventListener("mouseleave", onLeave);
    });
  });

  return () => {
    document.removeEventListener("click", onAnchorClick);
    ctx.revert();
    gsap.ticker.remove(raf);
    lenis.destroy();
  };
}
