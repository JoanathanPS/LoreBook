/** Marketing pages keep the serif display voice; the app uses the sans. */
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-surface="marketing" style={{ display: "contents" }}>
      {children}
    </div>
  );
}
