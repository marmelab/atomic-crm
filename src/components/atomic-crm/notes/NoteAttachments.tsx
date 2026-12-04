import { Paperclip } from "lucide-react";
import { useState } from "react";

import type { AttachmentNote, ContactNote, DealNote } from "../types";

/**
 * Displays persisted note attachments in note show/list views.
 *
 * This component receives a full note record and renders all attachments.
 *
 * @param props.note - Note record containing attachments to render.
 * @returns `null` when there are no attachments, otherwise attachment previews and links.
 */
export const NoteAttachments = ({ note }: { note: ContactNote | DealNote }) => {
  if (!note.attachments || note.attachments.length === 0) {
    return null;
  }

  const imageAttachments = note.attachments.filter(
    (attachment: AttachmentNote) => isImageMimeType(attachment.type),
  );
  const otherAttachments = note.attachments.filter(
    (attachment: AttachmentNote) => !isImageMimeType(attachment.type),
  );

  return (
    <div className="mt-2 flex flex-col gap-2">
      {imageAttachments.length > 0 && (
        <div className="grid grid-cols-4 gap-8">
          {imageAttachments.map((attachment: AttachmentNote, index: number) => (
            <ImageAttachment key={index} attachment={attachment} />
          ))}
        </div>
      )}
      {otherAttachments.length > 0 &&
        otherAttachments.map((attachment: AttachmentNote, index: number) => (
          <FileAttachment key={index} attachment={attachment} />
        ))}
    </div>
  );
};

/**
 * An image preview linking to the file. An image the browser can't display,
 * e.g. a Google Drive file of the Google Sheets edition, shows as a file link.
 */
const ImageAttachment = ({ attachment }: { attachment: AttachmentNote }) => {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (failedSrc === attachment.src) {
    return <FileAttachment attachment={attachment} />;
  }
  return (
    <div>
      <a
        href={attachment.src}
        title={attachment.title}
        target="_blank"
        rel="noopener noreferrer"
        className="block"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={attachment.src}
          alt={attachment.title}
          onError={() => setFailedSrc(attachment.src)}
          className="w-[200px] h-[100px] object-cover cursor-pointer object-left border border-border"
        />
      </a>
    </div>
  );
};

const FileAttachment = ({ attachment }: { attachment: AttachmentNote }) => (
  <div className="flex items-center gap-2">
    <Paperclip className="w-4 h-4" />
    <a
      href={attachment.src}
      target="_blank"
      rel="noopener noreferrer"
      className="underline hover:no-underline"
      onClick={(e) => e.stopPropagation()}
    >
      {attachment.title}
    </a>
  </div>
);

/**
 * Checks whether a mime type corresponds to an image.
 *
 * @param mimeType - The attachment mime type.
 * @returns `true` when the mime type starts with `image/`.
 */
const isImageMimeType = (mimeType?: string): boolean => {
  if (!mimeType) {
    return false;
  }
  return mimeType.startsWith("image/");
};
