import { AuthLayout } from "@/components/auth/AuthLayout";
import { DemoStart } from "@/components/auth/DemoStart";

export const metadata = { title: "Live demo" };

// "Try the live demo": creates a ready-made demo account and opens the app.
export default function DemoPage() {
  return (
    <AuthLayout>
      <DemoStart />
    </AuthLayout>
  );
}
