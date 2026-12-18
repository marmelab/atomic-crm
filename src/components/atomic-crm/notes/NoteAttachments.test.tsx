import { render } from "vitest-browser-react";

import type { ContactNote } from "../types";
import { NoteAttachments } from "./NoteAttachments";

const noteWithImage = (src: string) =>
  ({
    id: 1,
    attachments: [{ src, title: "photo.png", type: "image/png" }],
  }) as unknown as ContactNote;

const validImage = () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  return canvas.toDataURL("image/png");
};

describe("NoteAttachments", () => {
  it("previews image attachments", async () => {
    const screen = await render(
      <NoteAttachments note={noteWithImage(validImage())} />,
    );

    await expect
      .element(screen.getByRole("img", { name: "photo.png" }))
      .toBeVisible();
  });

  it("shows an image the browser can't display as a link to the file", async () => {
    const screen = await render(
      <NoteAttachments note={noteWithImage("data:image/png;base64,broken")} />,
    );

    await expect.element(screen.getByText("photo.png")).toBeVisible();
    await expect.element(screen.getByRole("img")).not.toBeInTheDocument();
  });
});
