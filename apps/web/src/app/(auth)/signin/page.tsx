import type { Metadata } from "next";
import Link from "next/link";
import { SignInForm } from "@/components/signin/SignInForm";
import { Wordmark } from "@/components/site/Wordmark";
import { signIn } from "@/content/contact";

export const metadata: Metadata = {
  title: "Sign in",
  description: signIn.sub,
};

export default function SignInPage() {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16 md:px-10">
      <div className="w-full max-w-[400px]">
        <div className="rounded-panel border border-ink/8 bg-raised px-7 py-10 md:px-10">
          <div className="mb-7 flex flex-col items-center gap-4 text-center">
            <Wordmark href={null} />
            <div>
              <h1 className="text-[24px] font-[450] tracking-[-0.025em]">
                {signIn.heading}
              </h1>
              <p className="mt-2 text-[14px] leading-[1.55] text-body">
                {signIn.sub}
              </p>
            </div>
          </div>

          <SignInForm />

          <p className="mt-7 text-center text-[12.5px] leading-[1.55] text-faint">
            {signIn.legal}
          </p>
        </div>

        <p className="mt-6 text-center text-[14px] text-body">
          {signIn.noAccount}{" "}
          <Link
            href="/download"
            className="border-b border-ink/30 pb-px transition-colors duration-150 hover:border-ink hover:text-black"
          >
            {signIn.noAccountCta}
          </Link>
        </p>
      </div>
    </div>
  );
}
