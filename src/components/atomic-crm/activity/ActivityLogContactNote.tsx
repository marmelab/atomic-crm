import { useIsMobile } from "@/hooks/use-mobile";
import { RelativeDate } from "../misc/RelativeDate";
import type { Activity } from "../types";
import { useActivityLogContext } from "./ActivityLogContext";
import { ActivityLogNote } from "./ActivityLogNote";
import {
  ActivityContactAvatar,
  ActivityLink,
  useActivityMessage,
} from "./ActivityLogParts";

export function ActivityLogContactNote({ activity }: { activity: Activity }) {
  const context = useActivityLogContext();
  const isMobile = useIsMobile();
  const message = useActivityMessage(activity, "note");
  const link =
    activity.contact_id == null
      ? false
      : isMobile
        ? `/contacts/${activity.contact_id}/notes/${activity.contact_note_id}`
        : `/contacts/${activity.contact_id}/show`;
  return (
    <ActivityLogNote
      header={
        <div className="flex items-start gap-2 w-full">
          <ActivityContactAvatar activity={activity} />

          <span className="text-muted-foreground text-sm flex-grow">
            {message}{" "}
            <ActivityLink
              resource="contacts"
              id={activity.contact_id}
              name={activity.contact_name}
            />
            {context !== "company" && (
              <>
                {" "}
                <RelativeDate date={activity.date} />
              </>
            )}
          </span>

          {context === "company" && (
            <span className="text-muted-foreground text-sm">
              <RelativeDate date={activity.date} />
            </span>
          )}
        </div>
      }
      activity={activity}
      source="contact_note_id"
      reference="contact_notes"
      link={link}
    />
  );
}
