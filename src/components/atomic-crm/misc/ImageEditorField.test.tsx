import { Form } from "ra-core";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { StoryWrapper } from "@/test/StoryWrapper";

import ImageEditorField from "./ImageEditorField";

const createPicture = (width: number, height: number, type = "image/png") =>
  new Promise<File>((resolve) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#336699";
    context.fillRect(0, 0, width, height);
    canvas.toBlob(
      (blob) => resolve(new File([blob!], "picture.png", { type })),
      type,
    );
  });

const getImageSize = (src: string) =>
  new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () =>
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = reject;
    image.src = src;
  });

const renderEditor = async ({
  record = {},
  linkPosition = "bottom",
  type = "avatar",
}: {
  record?: Record<string, unknown>;
  linkPosition?: "bottom" | "none";
  type?: "avatar" | "image";
} = {}) => {
  const onSubmit = vi.fn();
  const screen = await render(
    <StoryWrapper>
      <Form record={record} onSubmit={onSubmit}>
        <ImageEditorField
          source="logo"
          type={type}
          emptyText="AC"
          linkPosition={linkPosition}
        />
        <button type="submit">Save</button>
      </Form>
    </StoryWrapper>,
  );
  return { screen, onSubmit };
};

describe("ImageEditorField", () => {
  it("removes an existing picture when clicking delete", async () => {
    const picture = await createPicture(64, 64);
    const { screen, onSubmit } = await renderEditor({
      record: {
        id: 1,
        logo: { src: URL.createObjectURL(picture), title: "picture.png" },
      },
    });

    await screen.getByRole("button", { name: "Change" }).click();
    await screen.getByRole("button", { name: "Delete" }).click();

    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(screen.getByText("AC")).toBeVisible();
    await screen.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].logo).toBeNull();
  });

  it("keeps the title of the picture when cropping it again", async () => {
    const picture = await createPicture(64, 64);
    const { screen, onSubmit } = await renderEditor({
      record: {
        id: 1,
        logo: { src: URL.createObjectURL(picture), title: "picture.png" },
      },
    });

    await screen.getByRole("button", { name: "Change" }).click();
    // The cropper can crop once its crop box is drawn
    await expect
      .poll(() => document.querySelector(".cropper-crop-box"))
      .toBeTruthy();
    await screen.getByRole("button", { name: "Update Image" }).click();
    await screen.getByRole("button", { name: "Save" }).click();

    await expect.poll(() => onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].logo).toMatchObject({
      src: expect.stringMatching(/^data:image\/png/),
      title: "picture.png",
    });
  });

  const pickLargePicture = async (type: "avatar" | "image") => {
    const picture = await createPicture(2000, 1500);
    const { screen, onSubmit } = await renderEditor({ type });

    await screen.getByRole("button", { name: "Change" }).click();
    const fileInput = screen
      .getByRole("dialog")
      .element()
      .querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(fileInput, picture);
    await expect
      .poll(() => document.querySelector(".cropper-crop-box"))
      .not.toBeNull();
    await screen.getByRole("button", { name: "Update Image" }).click();
    await screen.getByRole("button", { name: "Save" }).click();

    await expect.poll(() => onSubmit).toHaveBeenCalledTimes(1);
    return getImageSize(onSubmit.mock.calls[0][0].logo.src);
  };

  it("downsizes a large avatar instead of storing it at full resolution", async () => {
    const { width, height } = await pickLargePicture("avatar");

    expect(width).toBe(256);
    expect(height).toBe(256);
  });

  it("keeps the resolution of a picture that is not an avatar", async () => {
    const { width, height } = await pickLargePicture("image");

    expect(width).toBeGreaterThan(256);
    expect(height).toBe(width);
  });

  it("opens the editor from the keyboard when the change link is hidden", async () => {
    const { screen } = await renderEditor({ linkPosition: "none" });

    await userEvent.keyboard("{Tab}");
    await expect
      .element(screen.getByRole("button", { name: "Change" }))
      .toHaveFocus();
    await userEvent.keyboard("{Enter}");

    await expect.element(screen.getByRole("dialog")).toBeVisible();
  });

  it("shows a single change button when the change link is visible", async () => {
    const { screen } = await renderEditor({ linkPosition: "bottom" });

    await expect
      .element(screen.getByRole("button", { name: "Change" }))
      .toBeVisible();
    expect(
      screen.getByRole("button", { name: "Change" }).elements(),
    ).toHaveLength(1);
  });
});
