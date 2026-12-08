"use client";

import { RegisterForm } from "@/components/auth/RegisterForm";
import { Logo } from "@/components/brand";

export default function RegisterPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#fbfbfb] px-4 py-12 transition-colors">
      <div className="w-full max-w-md space-y-8">
        <div className="flex flex-col items-center space-y-2 text-center">
          <Logo size="lg" href="/" />
          <h1 className="text-sm font-normal text-[#666666]">
            Регистрация компании и личного поддомена
          </h1>
        </div>

        <div className="rounded-[16px] border border-[#e5e5e5] bg-white p-8 shadow-2xs transition-colors">
          <RegisterForm />
        </div>
      </div>
    </div>
  );
}
