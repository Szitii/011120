import { useEffect, useRef, useState } from "react";
import type { PlatformFeatures } from "../../../contracts/chat";
import { openPushDestination, pushStep } from "../push/destination";
import { usePushResponses } from "../push/usePush";
import type { useIdentity } from "./useIdentity";
import type { useNavigation } from "./useNavigation";

/** Opens the page a tapped notification is about, as soon as the app is ready for it. Returns the tap that still waits. */
export function usePushTaps({ signedIn, active, identity, features, navigation: { nav, setNav }, covered }: {
  signedIn: boolean;
  active: boolean;
  identity: ReturnType<typeof useIdentity>;
  features: PlatformFeatures | undefined;
  navigation: Pick<ReturnType<typeof useNavigation>, "nav" | "setNav">;
  /** A sheet or the switching mist lies over the pages. */
  covered: boolean;
}): unknown {
  const [tapped, setTapped] = useState<unknown>();
  const askedForOwner = useRef(false);
  usePushResponses(signedIn, data => {
    askedForOwner.current = false;
    setTapped(data);
  });
  const { authenticatedOwner, viewer, switching } = identity;
  useEffect(() => {
    if (!tapped || !active || !viewer || switching) return;
    const step = pushStep(tapped, { features, ownerId: authenticatedOwner, viewerKind: viewer.kind, stack: nav.stack, covered,
      askedForOwner: askedForOwner.current });
    if (step === "wait") return;
    if (step === "switch") {
      askedForOwner.current = true;
      void identity.switchTo({ kind: "OWNER" });
      return;
    }
    setTapped(undefined);
    if (step !== "drop") setNav(current => openPushDestination(current, step));
  }, [tapped, features, active, authenticatedOwner, viewer?.kind, switching, nav.stack, covered]);
  return tapped;
}
