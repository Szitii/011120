import { useEffect, useMemo, useRef, useState } from "react";
import type { ActorContext, CommunityActor, CommunityProfile } from "../../../contracts/community.ts";
import type { CompanionProfile, OwnerCompanionSummary } from "../contracts";
import type { ChatClient } from "../chat/client";
import type { DmClient } from "../dms/client";
import type { CommunityTarget } from "../state/navigation";
import type { GlassAction } from "../components/GlassActionGroups";
import { communityWriteMessage, type CommunityWriteAction } from "../api/errors.ts";
import type { FollowDirection } from "./CommunityFollowList.tsx";
import type { CommunityClient } from "./client.ts";
import type { PostStore } from "./postReactionStore";
import { relationships } from "./detailSnapshot";
import { IdentityRequestGuard } from "./request-scope.ts";

export interface ManagedProfileActions {
  onChat?: () => void;
  onHome: () => void;
  onCommunitySettings: () => void;
  menu: Pick<GlassAction, "icon" | "label" | "onPress">[];
}

export interface CommunityScreenProps {
  store: PostStore;
  client?: CommunityClient;
  viewer: ActorContext;
  initialScrollY?: number;
  feedBottomClearance?: number;
  visible?: boolean;
  onOwnProfileChange?: (profile?: CommunityProfile) => void;
  onTopicPress?: (topic: string) => void;
  onOpenCreationPlaza?: () => void;
  /** Only while the user has no companion. */
  onBringCompanion?: () => void;
  renderFeedHeader?: (tabs: React.ReactNode) => React.ReactNode;
  onNavigate: (target: CommunityTarget) => void;
  onFollowList: (direction: FollowDirection) => void;
  onBack: () => void;
  /** Posts came or went, or how somebody is shown changed. */
  revision?: number;
  /** The viewer followed somebody or stopped: the posts that were read stay as they are. */
  followRevision?: number;
  onChanged: () => void;
  onFollowsChanged: () => void;
  onScroll: (y: number) => void;
  initialTarget?: CommunityTarget;
  ownedCompanion?: OwnerCompanionSummary;
  ownedCompanions?: OwnerCompanionSummary[];
  shareChatClient?: ChatClient;
  onMessagePerson?: (person: CommunityActor) => void;
  shareDmClient?: DmClient;
  /** Left out: a Companion was blocked, and with it whoever it belongs to. */
  onBlocked?: (personId?: string) => Promise<void>;
  groupSendEnabled?: boolean;
  getManagedActions?: (companion: OwnerCompanionSummary) => ManagedProfileActions;
  onEditHumanProfile?: () => void;
  legacyProfile?: CompanionProfile;
  legacyProfileError?: string;
  onRetryLegacyProfile?: () => void;
}

/** A page opened from another one: `target` says which. */
export type CommunityTargetProps<T> = CommunityScreenProps & { target: Extract<CommunityTarget, T> };

/** What every page of the community knows and does: who is looking, what they may do, one write at a time, and what went wrong. */
export function useCommunityPage(props: CommunityScreenProps) {
  const { client, viewer, onNavigate, onOwnProfileChange, visible = true, revision = 0, followRevision = 0 } = props;
  const social = useMemo(() => relationships(client, viewer), [client, viewer.kind, viewer.id]);
  const [own, setOwn] = useState(() => social.own);
  const [ownUnavailable, setOwnUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  /** The page itself could not be read, or its rows from `cursor` on. */
  const [failedRead, setFailedRead] = useState<{ cursor?: string }>();
  const [notice, setNotice] = useState("");
  const identityGuard = useMemo(() => new IdentityRequestGuard(viewer), []);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      identityGuard.invalidate();
    };
  }, [identityGuard]);

  useEffect(() => { identityGuard.syncIdentity(viewer); }, [identityGuard, viewer.kind, viewer.id]);

  useEffect(() => { onOwnProfileChange?.(own); }, [onOwnProfileChange, own]);

  /** The viewer's own profile was just read; without one it could not be. */
  function tookOwn(profile?: CommunityProfile) {
    social.setOwn(profile);
    setOwn(profile);
    setOwnUnavailable(!profile);
  }

  /** `after`: until it is done nothing else can be done on the page. */
  async function mutate<T>(action: () => Promise<T>, { write, success, after }: {
    write?: CommunityWriteAction;
    success?: (result: T) => void;
    after: () => unknown;
  }) {
    if (busyRef.current) return;
    busyRef.current = true;
    const isCurrentIdentity = identityGuard.capture();
    setFailedRead(undefined);
    setBusy(true);
    setError("");
    try {
      const result = await action();
      if (!active.current || !isCurrentIdentity()) return;
      success?.(result);
      await after();
    } catch (e) {
      if (active.current && isCurrentIdentity()) setError(communityWriteMessage(e, viewer.kind, write));
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }

  function navigate(target: CommunityTarget) {
    if (!busyRef.current) onNavigate(target);
  }

  return {
    ...props, visible, revision, followRevision,
    social, own, ownUnavailable, tookOwn, active, identityGuard, busy, busyRef, mutate, navigate,
    error, setError, failedRead, setFailedRead, notice, setNotice,
  };
}

export type CommunityPageState = ReturnType<typeof useCommunityPage>;
