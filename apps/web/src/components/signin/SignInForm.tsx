"use client";

import { useId, useState, type FormEvent } from "react";
import { ActionButton } from "@/components/site/Button";
import { TextField } from "@/components/site/Field";
import { form, signIn } from "@/content/contact";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Scaffold. Validates in the browser and submits nowhere — on submit it says so plainly
 * rather than faking a success state.
 *
 * SSO sits above GitHub because the handoff calls it: "SSO first for enterprise tenants."
 */
export function SignInForm() {
  const id = useId();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState(false);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(false);

    if (!email.trim()) {
      setError(form.errors.required);
      return;
    }
    if (!EMAIL.test(email)) {
      setError(form.errors.email);
      return;
    }

    setError(undefined);
    setNotice(true);
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
      <TextField
        id={`${id}-email`}
        label={signIn.emailLabel}
        type="email"
        name="email"
        autoComplete="email"
        placeholder="you@company.com"
        value={email}
        error={error}
        onChange={(event) => setEmail(event.target.value)}
      />

      <ActionButton type="submit" variant="solid" size="block">
        {signIn.continueLabel}
      </ActionButton>

      <div aria-hidden="true" className="my-1 flex items-center gap-3">
        <span className="h-px flex-1 bg-ink/12" />
        <span className="micro text-[10px] text-faint">{signIn.divider}</span>
        <span className="h-px flex-1 bg-ink/12" />
      </div>

      <ActionButton
        type="button"
        variant="outline"
        size="block"
        onClick={() => setNotice(true)}
      >
        {signIn.sso}
      </ActionButton>
      <ActionButton
        type="button"
        variant="outline"
        size="block"
        onClick={() => setNotice(true)}
      >
        {signIn.github}
      </ActionButton>

      {notice ? (
        <p
          role="status"
          className="rounded-field border border-ink/10 bg-inset px-3.5 py-2.5 text-[13px] leading-[1.55] text-muted"
        >
          {signIn.scaffoldNotice}
        </p>
      ) : null}
    </form>
  );
}
