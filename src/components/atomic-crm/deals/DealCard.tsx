import { Draggable } from "@hello-pangea/dnd";
import { isBefore, parseISO, startOfToday } from "date-fns";
import { useRedirect, RecordContextProvider, useTranslate } from "ra-core";
import { ReferenceField } from "@/components/admin/reference-field";
import { NumberField } from "@/components/admin/number-field";
import { Card, CardContent } from "@/components/ui/card";

import { CompanyAvatar } from "../companies/CompanyAvatar";
import { useConfigurationContext } from "../root/ConfigurationContext";
import type { Deal } from "../types";
import {
  formatDealCategories,
  formatISODateString,
  isISODateString,
} from "./dealUtils";

/**
 * Whether an open deal should have closed before today. Won, lost and archived
 * deals are closed, so their closing date no longer needs attention.
 */
const isPastClosingDate = (deal: Deal) =>
  !deal.archived_at &&
  !["won", "lost"].includes(deal.stage) &&
  isISODateString(deal.expected_closing_date) &&
  isBefore(parseISO(deal.expected_closing_date), startOfToday());

export const DealCard = ({ deal, index }: { deal: Deal; index: number }) => {
  if (!deal) return null;

  return (
    <Draggable draggableId={String(deal.id)} index={index}>
      {(provided, snapshot) => (
        <DealCardContent provided={provided} snapshot={snapshot} deal={deal} />
      )}
    </Draggable>
  );
};

export const DealCardContent = ({
  provided,
  snapshot,
  deal,
}: {
  provided?: any;
  snapshot?: any;
  deal: Deal;
}) => {
  const { dealCategories, currency } = useConfigurationContext();
  const redirect = useRedirect();
  const translate = useTranslate();
  const handleClick = () => {
    redirect(`/deals/${deal.id}/show`, undefined, undefined, undefined, {
      _scrollToTop: false,
    });
  };

  return (
    <div
      className="cursor-pointer"
      {...provided?.draggableProps}
      {...provided?.dragHandleProps}
      ref={provided?.innerRef}
      onClick={handleClick}
    >
      <RecordContextProvider value={deal}>
        <Card
          className={`py-3 transition-all duration-200 ${
            snapshot?.isDragging
              ? "opacity-90 transform rotate-1 shadow-lg"
              : "shadow-sm hover:shadow-md"
          }`}
        >
          <CardContent className="px-3 flex flex-col">
            <div className="flex-1 flex">
              <p className="flex-1 text-sm font-medium mb-2">
                <ReferenceField
                  source="company_id"
                  reference="companies"
                  link={false}
                />
                {deal.company_id != null && " - "}
                {deal.name}
              </p>
              <ReferenceField
                source="company_id"
                reference="companies"
                link={false}
              >
                <CompanyAvatar width={20} height={20} />
              </ReferenceField>
            </div>
            <p className="text-xs text-muted-foreground">
              <NumberField
                source="amount"
                options={{
                  notation: "compact",
                  style: "currency",
                  currency,
                  currencyDisplay: "narrowSymbol",
                  minimumSignificantDigits: 3,
                }}
              />
              {deal.amount != null && deal.categories?.length ? ", " : ""}
              {formatDealCategories(dealCategories, deal.categories)}
            </p>
            {isPastClosingDate(deal) ? (
              <p className="text-xs text-destructive mt-1">
                {translate("resources.deals.past_closing_date", {
                  date: formatISODateString(deal.expected_closing_date!),
                })}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </RecordContextProvider>
    </div>
  );
};
