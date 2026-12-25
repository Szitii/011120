import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard } from "react-native";
import type { LegalDocument } from "../../../contracts/legal";
import { hapticImpactMedium, hapticSelection } from "../utils/haptics";
import type { AccountView, SelfServiceResult } from "./account-session";
import { isComplete, type AuthPage } from "./auth-form";
import { versionsOf, type LegalVersion } from "./legal-consent";

type FocusedField = "email" | "otp" | "password" | "confirm" | null;

export interface AuthRequests {
  onSignIn: (email: string, password: string) => void;
  onRegister: (email: string, password: string, agreed: readonly LegalVersion[], birthDate: string) => Promise<SelfServiceResult & { needsCode?: boolean }>;
  onConfirmRegister: (email: string, code: string, password: string) => Promise<SelfServiceResult>;
  onResendCode: (email: string) => Promise<SelfServiceResult>;
  onRecover: (email: string) => Promise<SelfServiceResult>;
  onCompleteRecovery: (email: string, token: string, password: string) => Promise<SelfServiceResult>;
}

/** Signing in, signing up and a forgotten password: which step it is, what was typed, and sending it, one request at a time. */
export function useAuthForm(state: Exclude<AccountView, { kind: "signed-in" }>,
  { onSignIn, onRegister, onConfirmRegister, onResendCode, onRecover, onCompleteRecovery }: AuthRequests, documents: readonly LegalDocument[]) {
  const [page, setPage] = useState<AuthPage>("login");
  // The second step of signing up and of a forgotten password: the code from the mail.
  const [codeStep, setCodeStep] = useState(false);
  const [recoveryDone, setRecoveryDone] = useState(false);
  const [otp, setOtp] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [agreed, setAgreed] = useState<LegalDocument[]>([]);
  const [focusedField, setFocusedField] = useState<FocusedField>(null);
  const [result, setResult] = useState<SelfServiceResult>();
  const [sending, setSending] = useState(false);
  const pending = useRef(false);

  const formVisible = state.kind === "signed-out" || state.kind === "signing-in";
  const login = page === "login";
  const register = page === "register";
  const confirming = register && codeStep;
  const recoveringReset = page === "recover" && codeStep;
  const editable = state.kind === "signed-out" && !sending && !recoveryDone;
  const submitting = (login && state.kind === "signing-in") || sending;
  const canSubmit = editable && isComplete({ page, codeStep, email, password, confirmation, otp, agreed }, documents);

  const changePage = useCallback((next: AuthPage) => {
    if (pending.current) return;
    hapticSelection();
    Keyboard.dismiss();
    setFocusedField(null);
    setPassword("");
    setConfirmation("");
    setOtp("");
    setCodeStep(false);
    setRecoveryDone(false);
    setBirthDate("");
    setAgreed([]);
    setResult(undefined);
    setPage(next);
  }, []);

  // Back to where an earlier sign-up stopped, with the address and password just typed.
  function enterCode() {
    hapticSelection();
    setPage("register");
    setCodeStep(true);
    setResult({ ok: true, message: "输入注册时收到的验证码。没收到或已过期，点「重发验证码」。" });
  }

  useEffect(() => {
    if (formVisible) return;
    setPassword("");
    setConfirmation("");
  }, [formVisible]);

  useEffect(() => {
    if (login || !formVisible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      changePage("login");
      return true;
    });
    return () => subscription.remove();
  }, [changePage, formVisible, login]);

  async function submit() {
    if (!canSubmit || pending.current) return;
    hapticImpactMedium();
    setFocusedField(null);
    if (login) {
      onSignIn(email, password);
      return;
    }
    if (((register && !codeStep) || recoveringReset) && confirmation !== password) {
      setResult({ ok: false, message: "两次输入的密码不一致。" });
      return;
    }
    pending.current = true;
    setSending(true);
    setResult(undefined);
    Keyboard.dismiss();
    try {
      if (register) {
        const response: SelfServiceResult & { needsCode?: boolean } = codeStep ? await onConfirmRegister(email, otp, password)
          : await onRegister(email, password, versionsOf(agreed), birthDate);
        if (response.ok && response.needsCode) {
          setCodeStep(true);
          setResult(response);
        } else if (response.ok) {
          // Signed in by now. If that last step failed, the login page says why and keeps what was typed.
          setCodeStep(false);
          setOtp("");
          setPage("login");
        } else setResult(response);
        return;
      }
      const response = recoveringReset ? await onCompleteRecovery(email, otp, password) : await onRecover(email);
      setResult(response);
      if (response.ok && !recoveringReset) {
        setCodeStep(true);
        setResult({ ok: true, message: "验证码已发送至邮箱，请输入验证码并设置新密码。" });
      } else if (response.ok) {
        setRecoveryDone(true);
        setOtp("");
        setPassword("");
        setConfirmation("");
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  async function resendCode() {
    if (pending.current) return;
    pending.current = true;
    setSending(true);
    try {
      setResult(await onResendCode(email));
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  /** Back to the step that sends the code. */
  function askForCodeAgain() {
    setCodeStep(false);
    setResult(undefined);
  }

  return {
    page, codeStep, recoveryDone, otp, setOtp, email, setEmail, password, setPassword, confirmation, setConfirmation, birthDate, setBirthDate, agreed, setAgreed,
    focusedField, setFocusedField, result, setResult, sending, formVisible, login, register, confirming, recoveringReset, editable, submitting, canSubmit,
    changePage, enterCode, submit, resendCode, askForCodeAgain,
  };
}
