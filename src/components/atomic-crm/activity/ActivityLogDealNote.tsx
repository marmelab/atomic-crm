import { useTranslate } from "ra-core";

import { useIsMobile } from "@/hooks/use-mobile";
import { RelativeDate } from "../misc/RelativeDate";
import type { Activity } from "../types";
import { useActivityLogContext } from "./ActivityLogContext";
import { ActivityLogNote } from "./ActivityLogNote";
import {
  ActivityCompanyAvatar,
  ActivityLink,
  useActivityMessage,
} from "./ActivityLogParts";

export function ActivityLogDealNote({ activity }: { activity: Activity }) {
  const context = useActivityLogContext();
  const isMobile = useIsMobile();
  const translate = useTranslate();
  const message = useActivityMessage(activity, "note_about_deal");
  return (
    <ActivityLogNote
      header={
        <div className="flex flex-row items-start gap-2 flex-grow">
          <ActivityCompanyAvatar activity={activity} />

          <span className="text-muted-foreground text-sm flex-grow">
            {message}{" "}
            <ActivityLink
              resource="deals"
              id={activity.deal_id}
              name={activity.deal_name}
              link={!isMobile}
            />
            {context !== "company" && (
              <>
                {activity.company_name != null && (
                  <>
                    {" "}
                    {translate("crm.activity.at_company")}{" "}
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
      }
      activity={activity}
      source="deal_note_id"
      reference="deal_notes"
      link={
        isMobile || activity.deal_id == null
          ? false
          : `/deals/${activity.deal_id}/show`
      }
    />
  );
}
