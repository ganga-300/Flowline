import { AuthLayout } from "@/components/auth/AuthLayout";
import { SignedIn } from "@/components/auth/SignedIn";

export const metadata = { title: "Signing in" };

export default function SignedInPage() {
  return (
    <AuthLayout>
      <SignedIn />
    </AuthLayout>
  );
}
