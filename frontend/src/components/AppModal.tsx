import { useContext } from "react";
import { Modal as NativeModal, type ModalProps } from "react-native";
import { PageInFront } from "../state/KeptPage";
import { useInterruptionHold } from "../state/useInterruption";

/** React Native's Modal. iOS cannot put a second one on top, so while one is open no sheet opens by itself. */
export function Modal(props: ModalProps) {
  const visible = useContext(PageInFront) && props.visible !== false;
  useInterruptionHold(visible);
  return <NativeModal {...props} visible={visible} />;
}
