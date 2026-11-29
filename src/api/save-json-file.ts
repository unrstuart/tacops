import { isTauri } from "@tauri-apps/api/core";

// Hands the user a JSON file to keep: a native save dialog on desktop, a download on the web.
export async function saveJsonFile(contents: string, defaultFileName: string): Promise<void> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await save({ defaultPath: defaultFileName, filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path) return; // user cancelled the dialog
    await invoke("write_text_file", { path, contents });
  } else {
    const blob = new Blob([contents], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = defaultFileName;
    link.click();
    URL.revokeObjectURL(url);
  }
}
