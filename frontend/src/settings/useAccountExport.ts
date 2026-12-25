import { useRef, useState } from "react";
import { Platform } from "react-native";
import { saveAccountExport } from "./account-export";
import { exportProblem } from "./settings-words";

/** Everything of the account as one file, given to the system to keep or share. */
export function useAccountExport(exportAccount?: () => Promise<string>) {
  const exporting = useRef(false);
  const [exportingData, setExportingData] = useState(false);
  const [exportDone, setExportDone] = useState(false);
  const [exportNotice, setExportNotice] = useState("");

  async function exportData() {
    if (!exportAccount || exporting.current) return;
    exporting.current = true;
    setExportingData(true);
    setExportDone(false);
    setExportNotice("");
    try {
      const saved = await saveAccountExport(exportAccount);
      if (saved) {
        setExportDone(true);
        setExportNotice(Platform.OS === "web" ? "浏览器已开始下载。" : "已交给系统保存或分享。");
      }
    } catch (error) {
      setExportNotice(exportProblem(error));
    } finally {
      exporting.current = false;
      setExportingData(false);
    }
  }

  return { start: exportData, busy: exportingData, done: exportDone, notice: exportNotice };
}
