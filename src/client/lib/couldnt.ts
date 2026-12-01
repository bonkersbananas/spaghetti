import { toast } from "@/components/ui/Toast";
import { noticeFor } from "./notice-words";

/**
 * The toast for a write that failed. When the server answered with a refusal it truly didn't happen, so the notice says
 * "Couldn't …" and what the screen did about it. When no answer came (or the server broke on it) the save layer can't
 * know: the request may have landed, so the notice says that and asks the person to look again. See docs/save-layer.md.
 */
export function couldnt(error: unknown, title: string, description?: string, whenLost?: string) {
  const [say, text] = noticeFor(error, title, description, whenLost);
  toast.error(say, text);
}
