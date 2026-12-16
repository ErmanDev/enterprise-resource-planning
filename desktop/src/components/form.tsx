import { Eye, EyeOff } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Spinner } from "./ui";

const control =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600 disabled:bg-stone-50 disabled:text-stone-500";

export function Field({
  label,
  hint,
  required,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-stone-700">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${control} ${props.className ?? ""}`} />;
}

/** A password box with an eye that turns showing it on and off: open eye = the password can be read, crossed out = hidden. */
export function PasswordInput({ "aria-label": label = "Password", ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? Eye : EyeOff;
  return (
    <span className="relative block">
      <Input {...props} aria-label={label} type={shown ? "text" : "password"} spellCheck={false} autoCapitalize="none" className="pr-10!" />
      <button
        type="button"
        aria-label={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`}
        title={shown ? "Hide" : "Show"}
        onMouseDown={(e) => e.preventDefault()} // keep typing where you were
        onClick={() => setShown(!shown)}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-stone-500 hover:text-stone-800 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
      >
        <Icon className="size-4" />
      </button>
    </span>
  );
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${control} ${props.className ?? ""}`} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...props} className={`${control} ${props.className ?? ""}`} />;
}

type Variant = "primary" | "secondary" | "success" | "danger" | "ghost";

const variants: Record<Variant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700",
  secondary: "border border-stone-300 bg-white text-stone-700 hover:bg-stone-50",
  success: "bg-emerald-700 text-white hover:bg-emerald-800",
  danger: "bg-red-600 text-white hover:bg-red-700",
  ghost: "text-stone-600 hover:bg-stone-100",
};

/** Button look for anything that can't be a <Button>, e.g. a router <Link>. */
export const buttonClass = (variant: Variant = "secondary", className = "") =>
  `inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-60 ${variants[variant]} ${className}`;

export function Button({
  variant = "secondary",
  busy,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || busy} className={buttonClass(variant, className)}>
      {busy && <Spinner className={variant === "secondary" || variant === "ghost" ? "" : "text-white"} />}
      {children}
    </button>
  );
}

/** Converts "" to null for optional text fields. */
export const blankToNull = (v: string): string | null => (v.trim() === "" ? null : v.trim());
