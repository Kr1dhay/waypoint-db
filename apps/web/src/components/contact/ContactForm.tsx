"use client";

import { useId, useState, type FormEvent } from "react";
import { ActionButton } from "@/components/site/Button";
import {
  SelectField,
  TextField,
  TextareaField,
} from "@/components/site/Field";
import {
  AE_THRESHOLD_VALUES,
  CONSUMER_EMAIL_DOMAINS,
  dataStacks,
  form,
  routing,
  teamSizes,
} from "@/content/contact";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Errors = Partial<Record<"firstName" | "lastName" | "email" | "company", string>>;

/**
 * Scaffold. Validates in the browser, routes nothing, and submits nowhere.
 *
 * Team size drives the routing hint the handoff describes ("under 50 seats goes to
 * self-serve, above to an AE") — the copy under the select changes live, which is the part
 * of that behaviour a marketing page can honestly show.
 */
export function ContactForm() {
  const id = useId();
  const [values, setValues] = useState({
    firstName: "",
    lastName: "",
    email: "",
    company: "",
    teamSize: "",
    dataStack: "",
    question: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [submitted, setSubmitted] = useState(false);

  const set = (key: keyof typeof values) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setSubmitted(false);
  };

  const assisted = AE_THRESHOLD_VALUES.includes(values.teamSize);
  const routingHint = values.teamSize
    ? assisted
      ? routing.assisted
      : routing.selfServe
    : undefined;

  function onSubmit(event: FormEvent) {
    event.preventDefault();

    const next: Errors = {};
    if (!values.firstName.trim()) next.firstName = form.errors.required;
    if (!values.lastName.trim()) next.lastName = form.errors.required;
    if (!values.company.trim()) next.company = form.errors.required;

    if (!values.email.trim()) {
      next.email = form.errors.required;
    } else if (!EMAIL.test(values.email)) {
      next.email = form.errors.email;
    } else {
      const domain = values.email.split("@")[1]?.toLowerCase();
      if (domain && CONSUMER_EMAIL_DOMAINS.includes(domain)) {
        next.email = form.errors.workEmail;
      }
    }

    setErrors(next);
    setSubmitted(Object.keys(next).length === 0);
  }

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="rounded-panel border border-ink/8 bg-raised p-6 md:p-8"
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            id={`${id}-first`}
            label={form.firstName}
            name="firstName"
            autoComplete="given-name"
            value={values.firstName}
            error={errors.firstName}
            onChange={(event) => set("firstName")(event.target.value)}
          />
          <TextField
            id={`${id}-last`}
            label={form.lastName}
            name="lastName"
            autoComplete="family-name"
            value={values.lastName}
            error={errors.lastName}
            onChange={(event) => set("lastName")(event.target.value)}
          />
        </div>

        <TextField
          id={`${id}-email`}
          label={form.email}
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={values.email}
          error={errors.email}
          onChange={(event) => set("email")(event.target.value)}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            id={`${id}-company`}
            label={form.company}
            name="company"
            autoComplete="organization"
            value={values.company}
            error={errors.company}
            onChange={(event) => set("company")(event.target.value)}
          />
          <SelectField
            id={`${id}-size`}
            label={form.teamSize}
            name="teamSize"
            value={values.teamSize}
            onChange={(event) => set("teamSize")(event.target.value)}
          >
            <option value="">Select…</option>
            {teamSizes.map((size) => (
              <option key={size.value} value={size.value}>
                {size.label}
              </option>
            ))}
          </SelectField>
        </div>

        {routingHint ? (
          <p
            aria-live="polite"
            className="rounded-field border border-ink/10 bg-inset px-3.5 py-2.5 text-[13px] leading-[1.55] text-muted"
          >
            {routingHint}
          </p>
        ) : null}

        <SelectField
          id={`${id}-stack`}
          label={form.dataStack}
          name="dataStack"
          value={values.dataStack}
          onChange={(event) => set("dataStack")(event.target.value)}
        >
          <option value="">Select…</option>
          {dataStacks.map((stack) => (
            <option key={stack.value} value={stack.value}>
              {stack.label}
            </option>
          ))}
        </SelectField>

        <TextareaField
          id={`${id}-question`}
          label={form.question}
          name="question"
          rows={4}
          placeholder={form.questionPlaceholder}
          value={values.question}
          onChange={(event) => set("question")(event.target.value)}
        />

        <ActionButton type="submit" variant="solid" size="block" className="mt-1">
          {form.submit}
        </ActionButton>

        <p className="text-[13px] leading-[1.55] text-faint">{form.promise}</p>

        {submitted ? (
          <p
            role="status"
            className="rounded-field border border-ink/10 bg-inset px-3.5 py-2.5 text-[13px] leading-[1.55] text-muted"
          >
            {form.scaffoldNotice}
          </p>
        ) : null}
      </div>
    </form>
  );
}
