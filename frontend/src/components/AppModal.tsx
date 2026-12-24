import { Modal as NativeModal, type ModalProps } from "react-native";
import { useInterruptionHold } from "../state/useInterruption";

/** React Native's Modal. iOS cannot put a second one on top, so while one is open no sheet opens by itself. */
export function Modal(props: ModalProps) {
  useInterruptionHold(props.visible !== false);
  return <NativeModal {...props} />;
}
