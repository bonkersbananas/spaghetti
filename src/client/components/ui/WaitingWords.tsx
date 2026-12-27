/** Under a field that adds things: the words of one that couldn't be added, while the field is busy (decision 0083). */
export function WaitingWords({ words }: { words: string }) {
  if (!words) return null;
  return (
    <p role="status" className="text-small text-ink-faint line-clamp-3 px-1 break-words">
      <span className="text-ink font-medium">{words}</span> goes back in the field when you leave it.
    </p>
  );
}
