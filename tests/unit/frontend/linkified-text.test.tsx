import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LinkifiedText } from "@/components/LinkifiedText";

describe("LinkifiedText", () => {
  it("turns http(s) links into tappable links (new tab) and leaves the rest as text", () => {
    const html = renderToStaticMarkup(<LinkifiedText text="Seated early. Watch live: https://youtube.com/live/abc?feature=share" />);
    expect(html).toBe(
      'Seated early. Watch live: <a href="https://youtube.com/live/abc?feature=share" target="_blank" rel="noopener noreferrer" class="link [overflow-wrap:anywhere]">https://youtube.com/live/abc?feature=share</a>',
    );
  });
  it("text without links is unchanged (and escaped)", () => {
    expect(renderToStaticMarkup(<LinkifiedText text="A & B <c>" />)).toBe("A &amp; B &lt;c&gt;");
  });
});
