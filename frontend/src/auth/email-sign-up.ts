import type { AuthClient } from "@supabase/auth-js";
import type { AuthDriver, SignUpDetails } from "./account-session.ts";

/**
 * Sign-up by e-mail and the code from the mail. `client` keeps no session: signing in is left to the login
 * client. `stage` keeps what was answered at sign-up until the first request that can carry it.
 */
export function emailSignUp(client: () => InstanceType<typeof AuthClient>, stage: (userId: string, details: SignUpDetails) => Promise<void>) {
  return {
    signUp: async ({ email, password, ...details }) => {
      const { data: { user, session }, error } = await client().signUp({ email, password });
      // For an address already in use the service makes up a user without identities.
      if (!error && user && user.identities?.length !== 0) await stage(user.id, details).catch(() => undefined);
      return { data: { user, session }, error };
    },
    verifySignUpCode: (email, token) => client().verifyOtp({ email, token, type: "email" }),
    resendSignUpCode: email => client().resend({ type: "signup", email }),
  } satisfies Partial<AuthDriver>;
}
