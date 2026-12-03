import { Check, Copy, KeyRound, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../../lib/auth";
import { useManageLogin, useRefreshAfterHandover, type LoginResult } from "../../lib/logins";
import { Button } from "../form";
import { ErrorNote } from "../ui";

interface Props {
  employeeId: string;
  branchId: string | null;
  firstName: string;
  hasLogin: boolean;
  status: string;
  /** Smaller button for lists (dashboard card). */
  compact?: boolean;
}

/** "Create login" / "Reset password" for HR, with a one-time slip to hand over in person. */
export default function LoginAccess({ employeeId, branchId, firstName, hasLogin, status, compact }: Props) {
  const { canFor, profile } = useAuth();
  const manage = useManageLogin();
  const refresh = useRefreshAfterHandover();
  const [confirmReset, setConfirmReset] = useState(false);
  const [result, setResult] = useState<LoginResult | null>(null);

  if (status !== "active" || employeeId === profile?.employee_id || !canFor("hr.login.manage", branchId)) return null;

  const run = (action: "create" | "reset") =>
    manage.mutate(
      { action, employeeId },
      {
        onSuccess: (r) => {
          setResult(r);
          setConfirmReset(false);
        },
      },
    );

  if (result)
    return (
      <LoginSlip
        result={result}
        firstName={firstName}
        onDone={() => {
          setResult(null);
          refresh();
        }}
      />
    );

  const size = compact ? "py-1 text-xs" : "";
  return (
    <div className="space-y-2">
      {!hasLogin ? (
        <Button variant={compact ? "secondary" : "primary"} className={size} busy={manage.isPending} onClick={() => run("create")}>
          <KeyRound className="size-4" /> Create login
        </Button>
      ) : confirmReset ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {firstName}'s current password will stop working.
          <Button variant="danger" className="py-1 text-xs" busy={manage.isPending} onClick={() => run("reset")}>
            Reset password
          </Button>
          <Button variant="ghost" className="py-1 text-xs" onClick={() => setConfirmReset(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button className={size} onClick={() => setConfirmReset(true)}>
          <RotateCcw className="size-4" /> Reset password
        </Button>
      )}
      {manage.error && <ErrorNote error={manage.error} />}
    </div>
  );
}

function LoginSlip({ result, firstName, onDone }: { result: LoginResult; firstName: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `Panoy Balutan IBMS\nLogin ID: ${result.login_id}\nTemporary password: ${result.temporary_password}\nYou will choose your own password when you sign in.`;

  return (
    <div className="max-w-md space-y-3 rounded-xl border-2 border-dashed border-brand-200 bg-brand-50 p-4" role="status">
      <p className="text-sm font-medium text-brand-900">Login ready for {result.employee_name}</p>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
        <dt className="text-xs text-stone-500">Login ID</dt>
        <dd className="num font-mono text-base font-semibold">{result.login_id}</dd>
        <dt className="text-xs text-stone-500">Temporary password</dt>
        <dd className="num font-mono text-lg font-semibold tracking-wider whitespace-nowrap">{result.temporary_password}</dd>
      </dl>
      <p className="text-xs text-stone-600">
        Give this to {firstName} in person, not in a group chat. It is shown only once. {firstName} must choose a new
        password at first sign-in.
      </p>
      <div className="flex gap-2">
        <Button
          className="py-1.5 text-xs"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => setCopied(true));
          }}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="primary" className="py-1.5 text-xs" onClick={onDone}>
          Done, I've handed it over
        </Button>
      </div>
    </div>
  );
}
