import { type ReactNode } from "react";
import { useRecordContext } from "ra-core";
import { Link } from "react-router";

import { ReferenceField } from "@/components/admin/reference-field";
import type { Activity } from "../types";

type ActivityLogNoteProps = {
  header: ReactNode;
  activity: Activity;
  source: "contact_note_id" | "deal_note_id";
  reference: "contact_notes" | "deal_notes";
  link: string | false;
};

/** An activity about a note: the text is shown as long as the note exists. */
export function ActivityLogNote({
  header,
  activity,
  source,
  reference,
  link,
}: ActivityLogNoteProps) {
  return (
    <div className="p-0">
      <div className="flex flex-col space-y-2 w-full">
        <div className="flex flex-row space-x-1 items-center w-full">
          {header}
        </div>
        <ReferenceField
          source={source}
          reference={reference}
          record={activity}
          link={false}
        >
          <NoteText link={link} />
        </ReferenceField>
      </div>
    </div>
  );
}

function NoteText({ link }: { link: string | false }) {
  const note = useRecordContext<{ id: number; text?: string }>();
  const plainText = note?.text?.replace(/\s+/g, " ").trim();
  if (!plainText) {
    return null;
  }

  const textElement = (
    <p className="text-sm line-clamp-3 overflow-hidden">{plainText}</p>
  );

  return (
    <div className="md:max-w-150 [&_p]:my-auto">
      {link !== false ? (
        <Link to={link} className="hover:bg-muted rounded transition-colors">
          {textElement}
        </Link>
      ) : (
        textElement
      )}
    </div>
  );
}
