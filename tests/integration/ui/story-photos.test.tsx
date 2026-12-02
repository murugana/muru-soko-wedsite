/**
 * Home page "From our travels" photos: thumbnails open a lightbox with the whole photo; Esc / close button / tap
 * outside close it (focus back on the thumbnail), arrows / buttons / swipe move between photos, Tab stays inside.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StoryPhotos } from "@/components/StoryPhotos";
import uiJson from "../../../content/ui.json";

const photos = uiJson.storyPhotos;

function setup() {
  const user = userEvent.setup();
  render(<StoryPhotos photos={photos} />);
  const thumbs = screen.getAllByRole("button", { name: /^View photo: / });
  return { user, thumbs };
}
const dialog = () => screen.getByRole("dialog");
const caption = () => dialog().getAttribute("aria-label");

describe("<StoryPhotos>", () => {
  afterEach(() => {
    document.body.style.overflow = "";
  });

  it("thumbnails keep their arch-cropped images and get an accessible 'View photo' button", () => {
    const { thumbs } = setup();
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]).toHaveAccessibleName(`View photo: ${photos[0].alt}`);
    expect(thumbs[0]).toHaveAttribute("aria-haspopup", "dialog");
    const img = within(thumbs[0]).getByRole("img");
    expect(img).toHaveClass("object-cover");
    expect(img.style.objectPosition).toBe(photos[0].position);
    expect(screen.getByText(photos[1].caption).tagName).toBe("FIGCAPTION");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the full, uncropped photo with its caption; focus on Close; page scroll locked", async () => {
    const { user, thumbs } = setup();
    await user.click(thumbs[1]);
    const d = dialog();
    expect(d).toHaveAttribute("aria-modal", "true");
    expect(caption()).toBe(`Photo: ${photos[1].caption}`);
    expect(d).toHaveAccessibleDescription(photos[1].caption);
    const full = within(d).getByTestId("photo-lightbox-image");
    expect(full).toHaveAttribute("alt", photos[1].alt);
    expect(full).toHaveClass("object-contain");
    expect(full.getAttribute("sizes")).toBe("100vw");
    expect(within(d).getByText("2 / 3")).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Close photo" })).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("Esc closes and returns focus to the thumbnail; scroll unlocked", async () => {
    const { user, thumbs } = setup();
    await user.click(thumbs[2]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(thumbs[2]).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("the close button closes", async () => {
    const { user, thumbs } = setup();
    await user.click(thumbs[0]);
    await user.click(screen.getByRole("button", { name: "Close photo" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(thumbs[0]).toHaveFocus();
  });

  it("a tap on the backdrop closes; a tap on the caption doesn't", async () => {
    const { user, thumbs } = setup();
    await user.click(thumbs[0]);
    await user.click(within(dialog()).getByText(photos[0].caption, { selector: "p" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("photo-lightbox-stage"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("arrow keys and the prev/next buttons move between photos, wrapping around", async () => {
    const { user, thumbs } = setup();
    await user.click(thumbs[0]);
    await user.keyboard("{ArrowRight}");
    expect(caption()).toBe(`Photo: ${photos[1].caption}`);
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(caption()).toBe(`Photo: ${photos[2].caption}`);
    await user.click(screen.getByRole("button", { name: "Next photo" }));
    expect(caption()).toBe(`Photo: ${photos[0].caption}`);
    await user.click(screen.getByRole("button", { name: "Previous photo" }));
    expect(caption()).toBe(`Photo: ${photos[2].caption}`);
    expect(within(dialog()).getByTestId("photo-lightbox-image")).toHaveAttribute("alt", photos[2].alt);
    // Closing returns focus to the thumbnail that opened it.
    await user.keyboard("{Escape}");
    expect(thumbs[0]).toHaveFocus();
  });

  it("swipe left = next, swipe right = previous; a short or vertical drag does nothing and doesn't close", () => {
    const { thumbs } = setup();
    fireEvent.click(thumbs[0]);
    const stage = screen.getByTestId("photo-lightbox-stage");
    const swipe = (fromX: number, toX: number, dy = 0) => {
      fireEvent.pointerDown(stage, { clientX: fromX, clientY: 300, pointerId: 1 });
      fireEvent.pointerUp(stage, { clientX: toX, clientY: 300 + dy, pointerId: 1 });
      fireEvent.click(stage, { clientX: toX, clientY: 300 + dy }); // the click a mouse drag produces
    };
    swipe(300, 100);
    expect(caption()).toBe(`Photo: ${photos[1].caption}`);
    swipe(100, 320);
    expect(caption()).toBe(`Photo: ${photos[0].caption}`);
    swipe(300, 100, 200); // mostly vertical
    expect(screen.queryByRole("dialog")).toBeNull(); // not a swipe → it was a tap on the backdrop
  });

  it("Tab stays inside the lightbox", async () => {
    const { user, thumbs } = setup();
    await user.click(thumbs[0]);
    const close = screen.getByRole("button", { name: "Close photo" });
    const next = screen.getByRole("button", { name: "Next photo" });
    expect(close).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Previous photo" })).toHaveFocus();
    await user.tab();
    expect(next).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(next).toHaveFocus();
  });
});
