import { useTranslate } from "ra-core";

import { RelativeDate } from "../misc/RelativeDate";
import type { Activity } from "../types";
import { useActivityLogContext } from "./ActivityLogContext";
import {
  ActivityContactAvatar,
  ActivityLink,
  useActivityMessage,
} from "./ActivityLogParts";

export function ActivityLogContact({ activity }: { activity: Activity }) {
  const context = useActivityLogContext();
  const translate = useTranslate();
  const message = useActivityMessage(activity, "contact");
  return (
    <div className="p-0">
      <div className="flex flex-row gap-2 items-start w-full">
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
              {activity.company_name != null && (
                <>
                  {" "}
                  {translate(
                    activity.type === "contact.deleted"
                      ? "crm.activity.from"
                      : "crm.activity.to",
                  )}{" "}
                  <ActivityLink
                    resource="companies"
                    id={activity.company_id}
                    name={activity.company_name}
                  />
                </>
              )}{" "}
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
    </div>
  );
}
