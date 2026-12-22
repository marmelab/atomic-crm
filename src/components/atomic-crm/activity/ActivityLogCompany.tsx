import { RelativeDate } from "../misc/RelativeDate";
import type { Activity } from "../types";
import { useActivityLogContext } from "./ActivityLogContext";
import {
  ActivityCompanyAvatar,
  ActivityLink,
  useActivityMessage,
} from "./ActivityLogParts";

export function ActivityLogCompany({ activity }: { activity: Activity }) {
  const context = useActivityLogContext();
  const message = useActivityMessage(activity, "company");
  return (
    <div className="p-0">
      <div className="flex flex-row gap-2 items-start w-full">
        <ActivityCompanyAvatar activity={activity} />

        <span className="text-muted-foreground text-sm flex-grow">
          {message}{" "}
          <ActivityLink
            resource="companies"
            id={activity.company_id}
            name={activity.company_name}
          />
          {context === "all" && (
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
    </div>
  );
}
