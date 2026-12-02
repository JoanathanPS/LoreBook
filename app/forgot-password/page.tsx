import { GradientMesh } from "@/components/marketing/GradientMesh";
import { ForgotPasswordCard } from "@/components/auth/ForgotPasswordCard";

export const metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <GradientMesh />
      <ForgotPasswordCard />
    </>
  );
}
