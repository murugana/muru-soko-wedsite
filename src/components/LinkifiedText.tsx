/** Plain text with any http(s) links made tappable (event descriptions, e.g. "Watch live: https://youtube.com/…"). */
const URL_RE = /(https?:\/\/[^\s]+)/g;

export function LinkifiedText({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="link [overflow-wrap:anywhere]">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
