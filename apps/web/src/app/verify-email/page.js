import { AuthLayout } from "@/components/auth/AuthLayout";
import { VerifyEmail } from "@/components/auth/ConfirmEmail";

export const metadata = { title: "Confirm your email" };

// Opened from the signup email: /verify-email?token=...
export default async function VerifyEmailPage({ searchParams }) {
  const { token } = await searchParams;
  return (
    <AuthLayout>
      <VerifyEmail token={typeof token === "string" ? token : ""} />
    </AuthLayout>
  );
}
