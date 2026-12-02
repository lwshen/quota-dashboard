"use client";

import { useRouter } from "next/navigation";
import { LoginPanel } from "@/components/auth/LoginPanel";

export default function LoginPage() {
  const router = useRouter();
  return (
    <main className="app auth-page">
      <LoginPanel
        onSuccess={() => {
          router.replace("/");
          router.refresh();
        }}
        onBack={() => router.replace("/")}
      />
    </main>
  );
}
