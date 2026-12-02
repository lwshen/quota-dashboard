"use client";

import { useModalDialog } from "@/client/hooks";
import { LoginPanel } from "@/components/auth/LoginPanel";

export function LoginModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  // A native modal <dialog> traps focus and makes the page inert while signing in.
  const dialog = useModalDialog();
  return (
    <dialog ref={dialog} className="dlg dlg-auth" aria-labelledby="login-modal-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <LoginPanel titleId="login-modal-title" onSuccess={onSuccess} onBack={onClose} />
    </dialog>
  );
}
