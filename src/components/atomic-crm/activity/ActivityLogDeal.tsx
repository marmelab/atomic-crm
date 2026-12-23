import { useTranslate } from "ra-core";

import { useIsMobile } from "@/hooks/use-mobile";
import { RelativeDate } from "../misc/RelativeDate";
import type { Activity } from "../types";
import { useActivityLogContext } from "./ActivityLogContext";
import { ActivityLink, useActivityMessage } from "./ActivityLogParts";

export function ActivityLogDeal({ activity }: { activity: Activity }) {
  const context = useActivityLogContext();
  const isMobile = useIsMobile();
  const translate = useTranslate();
  const message = useActivityMessage(activity, "deal");
  return (
    <div className="p-0">
      <div className="flex flex-row gap-2 items-start w-full">
        <div className="w-[20px] h-[20px] bg-gray-300 rounded-full shrink-0" />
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
                  {translate(
                    activity.type === "deal.deleted"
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
