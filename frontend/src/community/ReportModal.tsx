import type { ReportTarget } from "../../../contracts/community.ts";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { Modal } from "../components/AppModal";
import { useCommunityStyles } from "../components/kit.tsx";
import { SafeAreaView } from "../components/SafeArea";
import { useReducedMotion } from "../theme/motionTokens";
import { ReportForm } from "./ReportForm.tsx";
import type { CommunityPageState } from "./useCommunityPage";

/** Reporting a post, a comment or somebody, over the page. */
export function ReportModal({ page: { client, viewer }, target, onClose }: { page: CommunityPageState; target?: ReportTarget; onClose: () => void }) {
  const s = useCommunityStyles();
  const reducedMotion = useReducedMotion();
  return client && target ? (
    <Modal animationType={reducedMotion ? "fade" : "slide"} onRequestClose={onClose}>
      <SafeAreaView style={s.page}>
        <AmbientBackdrop />
        <ReportForm client={client} viewer={viewer} target={target} onClose={onClose} />
      </SafeAreaView>
    </Modal>
  ) : null;
}
