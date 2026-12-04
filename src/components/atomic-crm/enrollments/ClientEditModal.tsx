import { useRef } from "react";

import {
  EditBase,
  Form,
  required,
  useDataProvider,
  useNotify,
  useRefresh,
  useSaveContext,
} from "ra-core";
import type { MutableRefObject, ReactNode } from "react";
import type { Identifier } from "ra-core";

import { DateInput } from "@/components/admin/date-input";
import { SelectInput } from "@/components/admin/select-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type { Enrollment } from "../types";
import { enrollmentStatuses } from "./enrollmentConstants";
import { ProjectedFinalWeekField } from "./ProjectedFinalWeekField";
import { ClientCohortInput } from "./ClientCohortInput";
import { NO_COHORT_STATE, type ClientCohortState } from "./clientCohortState";
import {
  cohortRefusalMessage,
  saveClientWithCohort,
  type SaveClientWithCohortResult,
} from "./assignClientCohort";
import { assessEnrollmentSave, saveOutcomeMessage } from "./savedWhatWasStated";
import {
  balanceScheduleNotice,
  scheduleBalanceForOpportunity,
} from "../deals/scheduleBalance";

// The three operational facts about a client Leif actually edits: where they
// are in the programme, the week they start, and the day they finished if
// they have.
//
// A modal over the client's own page, never a page of its own (AGENTS.md ->
// Operational UX conventions): this is a handful of fields about the record
// already on screen, and walking Leif to a separate screen to set a Start
// Week is how a Start Week ends up never being set. /enrollments/:id/edit is
// a thin wrapper around this same component for a direct link or a reload.
//
// Saving IS the owner statement. Whatever date is left in the Start Week
// field is, by the act of saving, a date Leif has stated — which is what
// promotes it to the canonical `owner` provenance the capacity ledger is
// allowed to plan around. Clearing it returns the Enrollment to having no
// Start Week, with no source, which is the only honest way to say "not
// decided yet": there is no second field, and nothing anywhere infers one
// from a booking.
const ownerStatesTheStartWeek = (data: Partial<Enrollment>) => ({
  ...data,
  start_date_source: data.start_date ? ("owner" as const) : null,
});

export const ClientEditModal = ({
  enrollmentId,
  onOpenChange,
}: {
  enrollmentId: Identifier | null;
  onOpenChange: (open: boolean) => void;
}) => {
  const notify = useNotify();
  const refresh = useRefresh();
  // What the Cohort field knew about this client when it rendered: whether
  // their programme has rounds, which Deal, and the round they are in now.
  const cohortState = useRef<ClientCohortState>(NO_COHORT_STATE);
  // What the form last submitted. A ref, not state: it is written during
  // the submit that is already in flight and read when that submit comes
  // back, and re-rendering on it would do nothing but discard the record.
  const stated = useRef<Partial<Enrollment> | null>(null);

  // What follows ANY saved edit, whichever path saved it.
  //
  // THE DATE IS THE FACT; THE SCHEDULE IS A CONSEQUENCE. A deposit-paying
  // client's remaining balance is anchored on the first of their programme
  // start month, so saving a start week is exactly the moment that anchor
  // becomes knowable. Asked for here so the schedule exists straight away
  // rather than up to an hour later.
  //
  // Deliberately not awaited and never allowed to change the verdict: the
  // edit has been saved and Leif has been told so truthfully. Every refusal
  // is a legitimate answer (no deposit on this agreement, deposit not paid,
  // the 1st already passed, a balance payment already succeeded), the call
  // is idempotent, and plan_balance_schedule() in Postgres decides — the
  // Edge Function touches Stripe only when it answers "ready".
  //
  // But the answer is not thrown away. Four of those outcomes are things she
  // can act on, and a toast she might miss is not where they live either:
  // the Opportunity carries a durable artefact for each. This just says it
  // while she is still looking.
  //
  // Only the request is shared. Closing and refreshing stay written out in
  // each verified-success branch, so a save that did not happen can never
  // reach them by way of a helper.
  const requestBalanceSchedule = (
    opportunityId: Identifier | null | undefined,
  ) => {
    if (opportunityId == null) return;
    void scheduleBalanceForOpportunity(opportunityId).then((outcome) => {
      const notice = balanceScheduleNotice(outcome.status);
      if (notice) {
        notify(notice, { type: "warning", autoHideDuration: 0 });
      }
    });
  };

  if (enrollmentId == null) return null;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit client</DialogTitle>
        </DialogHeader>
        <EditBase
          resource="enrollments"
          id={enrollmentId}
          actions={false}
          redirect={false}
          // THIS is why Todd Jacobsen's start week vanished, and it was
          // never the database.
          //
          // EditBase defaults to mutationMode="undoable". In that mode
          // ra-core patches its own cache, calls onSuccess with the
          // OPTIMISTIC record, and QUEUES the real dataProvider.update to
          // be run by whichever notification is raised next. Notification
          // pops it with takeMutation() and then runs it only
          // `if (undoable)` (notification.tsx).
          //
          // This modal's onSuccess raised a plain notify("Client updated").
          // So the queued write was taken off the queue by a toast that did
          // not know it was holding one, and dropped. Not delayed — gone.
          // Verified: dataProvider.update was never called, not after nine
          // seconds, and the record still said null. Leif read "Client
          // updated" over a write that never happened.
          //
          // (TaskEdit has the same shape and survives only because its
          // notify passes undoable: true. That is a trap, not a pattern.)
          //
          // Pessimistic: ask the database first, and let what it says be
          // the answer. This modal is a handful of fields and a Save
          // button; there is no list that needs to feel instant, and a
          // start week is a decision Leif needs recorded, not animated.
          mutationMode="pessimistic"
          transform={(
            data: Partial<Enrollment> & { cohort_id?: Identifier | "" },
          ) => {
            // The round is on the Deal, not the Enrollment. When it changes,
            // CohortAwareForm saves everything in one transaction and this
            // path never runs; when it does not, it is simply not sent.
            const { cohort_id: _cohort, ...enrollmentData } = data;
            // Keep what was sent, so success can be checked against it
            // rather than against what the form happens to hold now.
            const sent = ownerStatesTheStartWeek(enrollmentData);
            stated.current = sent;
            return sent;
          }}
          mutationOptions={{
            // ra-core hands onSuccess the record the dataProvider returned,
            // which for PostgREST is the row the database actually wrote.
            // That record — not the absence of an error — is what entitles
            // the CRM to say "Client updated".
            //
            // Leif set Todd Jacobsen's start week, read "Client updated",
            // and the week was not there. A save message that can be wrong
            // is worse than the missing save: it sends him away believing
            // the decision is recorded.
            onSuccess: (saved: Partial<Enrollment>) => {
              const verdict = assessEnrollmentSave({
                stated: stated.current ?? {},
                saved,
                intendedId: enrollmentId,
              });
              const message = saveOutcomeMessage(verdict);
              if (verdict.kind === "saved") {
                notify(message, { type: "info" });
                requestBalanceSchedule(saved.opportunity_id);
                onOpenChange(false);
                refresh();
                return;
              }
              // Stay open, holding what he typed. Closing on a save that
              // did not happen loses the statement as well as hiding it,
              // and there is nothing he can do about it from the page
              // behind.
              //
              // And deliberately no refresh(): there is nothing new to
              // show, and refetching remounts the page that owns this
              // modal — which would close it and throw away what he
              // typed, the precise thing this branch exists to prevent.
              notify(message, { type: "warning", autoHideDuration: 0 });
            },
          }}
        >
          <CohortAwareForm
            enrollmentId={enrollmentId}
            cohortState={cohortState}
            onSaved={(opportunityId) => {
              // Reached only from the transaction's own "saved" answer.
              requestBalanceSchedule(opportunityId);
              onOpenChange(false);
              refresh();
            }}
          >
            <SelectInput
              source="status"
              choices={enrollmentStatuses}
              optionText="label"
              optionValue="value"
              helperText={false}
              validate={required()}
            />
            {/* Growing Yourself Up and any other group programme only. */}
            <ClientCohortInput stateRef={cohortState} />
            {/* One field per row, deliberately.
                These two were side by side, and at this dialog width the
                End column collapsed far enough that its own placeholder
                clipped: "mm/dd/yyyy" overlapping its border. Two date
                inputs sharing a row also implied they were the same kind
                of thing, which is the worse half of the problem — a start
                week is a plan and a recorded end is a fact about something
                that already happened. */}
            <DateInput
              source="start_date"
              label="resources.enrollments.fields.start_week"
              helperText="resources.enrollments.fields.start_week_help"
            />

            {/* What that week means, worked out while he chooses it, from
                the same function the Programme page's client rows use. */}
            <ProjectedFinalWeekField enrollmentId={enrollmentId} />

            {/* The ACTUAL end, which is a different fact from the
                projection above and is never written by it.
                enrollments.end_date is somebody's decision and outranks
                the calendar arithmetic entirely (individualCapacity.ts);
                endEnrollment refuses to invent one, because the day
                somebody stopped is not the day the CRM was told. This
                modal is the only editor it has, so it stays — below the
                projection, and saying what it is for. */}
            <DateInput
              source="end_date"
              label="resources.enrollments.fields.end_date"
              helperText="resources.enrollments.fields.end_date_help"
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Save
              </Button>
            </div>
          </CohortAwareForm>
        </EditBase>
      </DialogContent>
    </Dialog>
  );
};

/**
 * The form. When the round changes, the WHOLE save is one transaction.
 *
 * save_client_with_cohort() places the round, sets the start date it
 * implies, and saves the dialog's other fields (status, the recorded end)
 * together, so it is all of it or none of it: a refused round, or an
 * Enrollment change the lifecycle refuses, writes nothing and leaves the
 * dialog open with what was chosen. A lost response is safe to retry: the
 * round answers 'no-change' and writes no second history row. With the round
 * unchanged, the ordinary Enrollment save runs exactly as before.
 */
const CohortAwareForm = ({
  enrollmentId,
  cohortState,
  onSaved,
  children,
}: {
  enrollmentId: Identifier;
  cohortState: MutableRefObject<ClientCohortState>;
  onSaved: (opportunityId: Identifier) => void;
  children: ReactNode;
}) => {
  const { save } = useSaveContext();
  const dataProvider = useDataProvider();
  const notify = useNotify();

  const onSubmit = async (values: Record<string, unknown>) => {
    const cohort = cohortState.current;
    const chosen = values.cohort_id;
    const chosenId =
      chosen === "" || chosen == null ? null : (chosen as Identifier);
    const roundChanged =
      cohort.isGroup &&
      cohort.opportunityId != null &&
      String(chosenId ?? "") !== String(cohort.currentCohortId ?? "");
    if (!roundChanged) return save?.(values);

    let result: SaveClientWithCohortResult;
    try {
      result = await saveClientWithCohort(dataProvider, {
        enrollmentId,
        opportunityId: cohort.opportunityId!,
        cohortId: chosenId,
        status: String(values.status ?? ""),
        endDate: (values.end_date as string | null | undefined) || null,
      });
    } catch (error) {
      notify(
        `Nothing was saved: ${error instanceof Error ? error.message : "the save failed"}`,
        { type: "error", autoHideDuration: 0 },
      );
      return;
    }
    if (result.status !== "saved") {
      notify(cohortRefusalMessage(result), {
        type: "warning",
        autoHideDuration: 0,
      });
      return;
    }
    notify(
      result.start_date
        ? `Client updated — their round starts ${result.start_date}, and that is now their start week.`
        : "Client updated",
      { type: "info" },
    );
    onSaved(cohort.opportunityId!);
  };

  return (
    <Form className="flex flex-col gap-4" onSubmit={onSubmit}>
      {children}
    </Form>
  );
};
