import { supabaseDataProvider } from "ra-supabase-core";
import {
  withLifecycleCallbacks,
  type DataProvider,
  type GetListParams,
  type GetManyParams,
  type SortPayload,
  type Identifier,
  type ResourceCallbacks,
} from "ra-core";
import type {
  ContactNote,
  Deal,
  DealNote,
  RAFile,
  Sale,
  SalesFormData,
  SignUpData,
} from "../../types";
import type { ConfigurationContextValue } from "../../root/ConfigurationContext";
import {
  refuseContactDelete,
  refuseContactMerge,
} from "../../contacts/contactSafety";
import type { AddKitTagResult } from "../../applications/kitTagActions";
import type {
  AssignClientCohortResult,
  SaveClientWithCohortInput,
  SaveClientWithCohortResult,
} from "../../enrollments/assignClientCohort";
import { ATTACHMENTS_BUCKET } from "../commons/attachments";
import { getIsInitialized } from "./authProvider";
import { getSupabaseClient } from "./supabase";
import {
  fetchAllPages,
  getManyInChunks,
  isTruncatedFirstPage,
} from "../commons/fetchAllPages";

const getBaseDataProvider = () =>
  supabaseDataProvider({
    instanceUrl: import.meta.env.VITE_SUPABASE_URL,
    apiKey: import.meta.env.VITE_SB_PUBLISHABLE_KEY,
    supabaseClient: getSupabaseClient(),
    sortOrder: "asc,desc.nullslast" as any,
  });

const processCompanyLogo = async (params: any) => {
  const logo = params.data.logo;

  if (logo?.rawFile instanceof File) {
    await uploadToBucket(logo);
  }

  return {
    ...params,
    data: {
      ...params.data,
      logo,
    },
  };
};

/**
 * The caller's sort, made unique so offset pages cannot overlap or skip.
 *
 * ra-data-postgrest renders a sort as `${field}.${direction}` using this
 * provider's sortOrder ("asc,desc.nullslast"), so a field of
 * `stage_entered_at.asc,id` with order ASC becomes
 * `order=stage_entered_at.asc,id.asc`: the caller's order first, the
 * primary key as the tiebreak. Sorting by id already is unique.
 */
const withIdTiebreak = (sort: SortPayload | undefined): SortPayload => {
  if (!sort?.field || sort.field === "id") {
    return { field: "id", order: sort?.order ?? "ASC" };
  }
  const direction = sort.order === "DESC" ? "desc.nullslast" : "asc";
  return { field: `${sort.field}.${direction},id`, order: "ASC" };
};

/** One page of a list, with the app's resource-to-view mapping applied. */
const getOneListPage = async (
  baseDataProvider: ReturnType<typeof getBaseDataProvider>,
  resource: string,
  params: GetListParams,
) => {
  if (resource === "companies") {
    return baseDataProvider.getList("companies_summary", params);
  }
  if (resource === "contacts") {
    return baseDataProvider.getList("contacts_summary", params);
  }
  if (resource === "activity_log") {
    const { data, total } = await baseDataProvider.getList(
      "activity_log",
      params,
    );
    // Rename snake_case view columns to camelCase to match Activity type
    return {
      data: data.map((row: any) => ({
        ...row,
        contactNote: row.contact_note ?? undefined,
        dealNote: row.deal_note ?? undefined,
        contact_note: undefined,
        deal_note: undefined,
      })),
      total,
    };
  }
  return baseDataProvider.getList(resource, params);
};

const getDataProviderWithCustomMethods = () => {
  const baseDataProvider = getBaseDataProvider();

  return {
    ...baseDataProvider,
    async getList(resource: string, params: GetListParams) {
      // The hosted API caps one response at its own "Max rows" (100),
      // whatever perPage asks for. A first page the cap cut short is
      // completed page by page, in the caller's order (commons/
      // fetchAllPages.ts). Every other read costs exactly what it did.
      const first = await getOneListPage(baseDataProvider, resource, params);
      if (!isTruncatedFirstPage(params, first)) return first;
      return fetchAllPages(
        (page) => getOneListPage(baseDataProvider, resource, page),
        params,
        withIdTiebreak,
      );
    },
    // Every ReferenceField on a screen is batched into one getMany, and the
    // hosted API answers at most 100 rows of it. Asked in chunks, and the
    // ids a reply left out asked for again (commons/fetchAllPages.ts).
    // Same resource as before; only the chunking is new.
    async getMany(resource: string, params: GetManyParams) {
      return getManyInChunks(
        (ids) => baseDataProvider.getMany(resource, { ...params, ids }),
        params.ids,
      );
    },
    async getOne(resource: string, params: any) {
      if (resource === "companies") {
        return baseDataProvider.getOne("companies_summary", params);
      }
      if (resource === "contacts") {
        return baseDataProvider.getOne("contacts_summary", params);
      }

      return baseDataProvider.getOne(resource, params);
    },

    async signUp({ email, password, first_name, last_name }: SignUpData) {
      const response = await getSupabaseClient().auth.signUp({
        email,
        password,
        options: {
          data: {
            first_name,
            last_name,
          },
        },
      });

      if (!response.data?.user || response.error) {
        console.error("signUp.error", response.error);
        throw new Error(response?.error?.message || "Failed to create account");
      }

      // Update the is initialized cache
      (getIsInitialized as any)._is_initialized_cache = true;

      return {
        id: response.data.user.id,
        email,
        password,
      };
    },
    async salesCreate(body: SalesFormData) {
      const { data, error } = await getSupabaseClient().functions.invoke<{
        data: Sale;
      }>("users", {
        method: "POST",
        body,
      });

      if (!data || error) {
        console.error("salesCreate.error", error);
        const errorDetails = await (async () => {
          try {
            return (await error?.context?.json()) ?? {};
          } catch {
            return {};
          }
        })();
        throw new Error(errorDetails?.message || "Failed to create the user");
      }

      return data.data;
    },
    async salesUpdate(
      id: Identifier,
      data: Partial<Omit<SalesFormData, "password">>,
    ) {
      const { email, first_name, last_name, administrator, avatar, disabled } =
        data;

      const { data: updatedData, error } =
        await getSupabaseClient().functions.invoke<{
          data: Sale;
        }>("users", {
          method: "PATCH",
          body: {
            sales_id: id,
            email,
            first_name,
            last_name,
            administrator,
            disabled,
            avatar,
          },
        });

      if (!updatedData || error) {
        console.error("salesCreate.error", error);
        throw new Error("Failed to update account manager");
      }

      return updatedData.data;
    },
    async updatePassword(id: Identifier) {
      const { data: passwordUpdated, error } =
        await getSupabaseClient().functions.invoke<boolean>("update_password", {
          method: "PATCH",
          body: {
            sales_id: id,
          },
        });

      if (!passwordUpdated || error) {
        console.error("update_password.error", error);
        throw new Error("Failed to update password");
      }

      return passwordUpdated;
    },
    async unarchiveDeal(deal: Deal) {
      // get all deals where stage is the same as the deal to unarchive
      const { data: deals } = await baseDataProvider.getList<Deal>("deals", {
        filter: { stage: deal.stage },
        pagination: { page: 1, perPage: 1000 },
        sort: { field: "index", order: "ASC" },
      });

      // set index for each deal starting from 1, if the deal to unarchive is found, set its index to the last one
      const updatedDeals = deals.map((d, index) => ({
        ...d,
        index: d.id === deal.id ? 0 : index + 1,
        archived_at: d.id === deal.id ? null : d.archived_at,
      }));

      return await Promise.all(
        updatedDeals.map((updatedDeal) =>
          baseDataProvider.update("deals", {
            id: updatedDeal.id,
            data: updatedDeal,
            previousData: deals.find((d) => d.id === updatedDeal.id),
          }),
        ),
      );
    },
    async isInitialized() {
      return getIsInitialized();
    },
    // Gate B: marking a sales call No-show changes the Sales Call, the
    // Opportunity, the Contact's tags and the Task lifecycle together.
    // Production runs it as ONE Postgres transaction so the CRM can never
    // land in a half-state (call recorded no_show while the Opportunity
    // stays in the active pipeline, or an exited Opportunity with no
    // visible Contact history) because a second client write failed.
    // The Practice waitlist import. One address per call, delegating to
    // the same function the public signup form reaches, so an imported
    // person and a submitted one are decided by one implementation. The
    // owner sees the REAL status — unlike the public form, which answers
    // every legitimate outcome identically — because deciding what to do
    // about an ambiguous or previously removed address is the whole point
    // of the import preview.
    async importPracticeWaitlistEmail(email: string) {
      const { data, error } = await getSupabaseClient().rpc(
        "import_practice_waitlist_email",
        { p_email: email },
      );
      if (error) {
        console.error("import_practice_waitlist_email.error", error);
        throw new Error("Failed to add this address to The Practice waitlist");
      }
      return data as { status: string };
    },
    async recordSalesCallNoShow(salesCallId: Identifier) {
      const { data, error } = await getSupabaseClient().rpc(
        "record_sales_call_no_show",
        { p_sales_call_id: salesCallId },
      );
      if (error) {
        console.error("record_sales_call_no_show.error", error);
        throw new Error("Failed to record the sales call as a no-show");
      }
      return data as { status: string };
    },
    // Cancelling is one human action, so production runs it as ONE
    // transaction too: the CRM can never land with the call cancelled while
    // the Opportunity still claims a booked call, or with the task still
    // pending, because a second client write failed.
    async recordSalesCallCancelled(salesCallId: Identifier) {
      const { data, error } = await getSupabaseClient().rpc(
        "record_sales_call_cancelled",
        { p_sales_call_id: salesCallId },
      );
      if (error) {
        console.error("record_sales_call_cancelled.error", error);
        throw new Error("Failed to record the sales call as cancelled");
      }
      return data as { status: string };
    },
    // Creating an Application by hand also establishes the canonical
    // Application Received Opportunity it cannot be reviewed without.
    // Production runs it as ONE transaction so the CRM can never land
    // holding an Application with no Opportunity — a record that looks
    // like review work and cannot be worked — because a second client
    // write failed. See applications/createManualApplication.ts.
    async createManualApplication(input: {
      contactId: Identifier;
      offerId: Identifier;
      cohortId?: Identifier | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "create_manual_application",
        {
          p_contact_id: input.contactId,
          p_offer_id: input.offerId,
          p_cohort_id: input.cohortId ?? null,
        },
      );
      if (error) {
        console.error("create_manual_application.error", error);
        throw new Error("Failed to create the application");
      }
      return data as Record<string, unknown>;
    },
    // Recording an application decision. One transaction and two row locks,
    // because this used to be four separate writes: fail between the
    // Application and the Opportunity and the Application carried a decision
    // its Opportunity had never heard of, and two concurrent reviewers could
    // both read 'pending' and both proceed. The Kit decision trigger fires
    // inside this transaction, exactly once, with its existing rule intact.
    // See applications/reviewApplication.ts.
    // Client -> Edit -> Cohort. The round and the Enrollment dates it implies
    // are set together by assign_client_cohort(); see
    // enrollments/assignClientCohort.ts.
    // Client -> Edit when the round changes: the round and the dialog's other
    // fields in ONE transaction (save_client_with_cohort).
    async saveClientWithCohort(input: SaveClientWithCohortInput) {
      const { data, error } = await getSupabaseClient().rpc(
        "save_client_with_cohort",
        {
          p_enrollment_id: input.enrollmentId,
          p_cohort_id: input.cohortId,
          p_status: input.status,
          p_end_date: input.endDate,
        },
      );
      if (error) {
        console.error("save_client_with_cohort.error", error);
        // Nothing was saved: the transaction rolled back. Said as such,
        // with the database's own reason.
        throw new Error(error.message);
      }
      return data as SaveClientWithCohortResult;
    },
    async assignClientCohort(input: {
      opportunityId: Identifier;
      cohortId: Identifier | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "assign_client_cohort",
        {
          p_opportunity_id: input.opportunityId,
          p_cohort_id: input.cohortId,
        },
      );
      if (error) {
        console.error("assign_client_cohort.error", error);
        throw new Error("The round could not be saved");
      }
      return data as AssignClientCohortResult;
    },
    async reviewApplication(input: {
      applicationId: Identifier;
      outcome: string;
      cohortId?: Identifier | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "review_application",
        {
          p_application_id: input.applicationId,
          p_outcome: input.outcome,
          // The destination ROUND, for a recommendation into a programme that
          // has rounds and more than one of them open. Sent as null otherwise,
          // which is what the authority expects and what makes it assign the
          // only eligible round itself.
          p_cohort_id: input.cohortId ?? null,
        },
      );
      if (error) {
        console.error("review_application.error", error);
        throw new Error("Failed to record the decision");
      }
      return data as {
        status: string;
        application_status?: string;
        candidates?: Array<{ id: Identifier; name: string }> | null;
        recommended_offer_name?: string | null;
      };
    },
    // Bringing an imported Application into current operations. One
    // transaction for the same reason as above: the Opportunity a decision
    // needs and the record that the owner brought this person in are one
    // piece of lifecycle truth, and a half-applied version of it is an
    // Application that still cannot be reviewed. It touches no Kit state
    // and makes no provider call. See applications/adoptApplication.ts.
    async adoptImportedApplication(applicationId: Identifier) {
      const { data, error } = await getSupabaseClient().rpc(
        "adopt_imported_application",
        { p_application_id: applicationId },
      );
      if (error) {
        console.error("adopt_imported_application.error", error);
        throw new Error("Failed to bring the application into the CRM");
      }
      return data as Record<string, unknown>;
    },
    // Recording an attended call's outcome changes the Sales Call, the
    // Opportunity, the Contact and — on a yes — the Enrollment, its
    // onboarding checklist and its Tasks. Becky Schmauch's sale is why
    // this is one transaction: it used to be six separate requests, the
    // first three committed, the fourth was refused, and she was left
    // with a call marked Attended against an Opportunity still at Call
    // Booked. See completeSalesCallOutcome.ts.
    async completeAttendedSalesCall(input: {
      salesCallId: Identifier;
      ownerDecision: string;
      prospectDecision?: string | null;
      followUpDate?: string | null;
      impressions?: string | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "complete_attended_sales_call",
        {
          p_sales_call_id: input.salesCallId,
          p_owner_decision: input.ownerDecision,
          p_prospect_decision: input.prospectDecision ?? null,
          p_follow_up_date: input.followUpDate || null,
          // Blank means "unchanged", never "erase what he wrote"; the RPC
          // normalises it and only writes a non-empty value.
          p_impressions: input.impressions || null,
        },
      );
      if (error) {
        console.error("complete_attended_sales_call.error", error);
        throw new Error("Failed to record the sales call outcome");
      }
      return data as Record<string, unknown>;
    },
    // Correcting an already-recorded result. A SEPARATE command from the
    // completion above, on purpose: completion is the first authoritative
    // resolution of a call episode and keeps refusing a materially
    // different re-completion, so a stale tab or a replayed webhook can
    // never rewrite a recorded answer. A correction is a human saying
    // "that is wrong", and it writes its own audit event.
    //
    // Everything that decides whether a correction is SAFE lives in the
    // function: which episode may correct the Opportunity's current truth,
    // what internal state is reconciled, and what is refused outright
    // because reversing it is ambiguous. See correctCompletedSalesCall.ts.
    async correctCompletedSalesCall(input: {
      salesCallId: Identifier;
      attendance?: string | null;
      ownerDecision?: string | null;
      prospectDecision?: string | null;
      followUpDate?: string | null;
      impressions?: string | null;
      impressionsMode: "unchanged" | "set" | "clear";
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "correct_completed_sales_call",
        {
          p_sales_call_id: input.salesCallId,
          p_attendance: input.attendance ?? null,
          p_owner_decision: input.ownerDecision ?? null,
          p_prospect_decision: input.prospectDecision ?? null,
          p_follow_up_date: input.followUpDate || null,
          // Tri-state, so the text travels only with "set". The function
          // refuses a contradictory pair rather than guessing.
          p_impressions:
            input.impressionsMode === "set" ? input.impressions || null : null,
          p_impressions_mode: input.impressionsMode,
        },
      );
      if (error) {
        console.error("correct_completed_sales_call.error", error);
        throw new Error("Failed to correct the sales call result");
      }
      return data as Record<string, unknown>;
    },
    // The prospect accepted, recorded from a Decision control rather than
    // from a call. Same primitive underneath as the sales-call path —
    // accept_sale() — so there is one place a sale is accepted and not
    // three. Convergent: a sale that landed halfway finishes rather than
    // being politely refused forever.
    async recordProspectAccepted(opportunityId: Identifier) {
      const { data, error } = await getSupabaseClient().rpc(
        "record_prospect_accepted",
        { p_opportunity_id: opportunityId },
      );
      if (error) {
        console.error("record_prospect_accepted.error", error);
        throw new Error("Failed to record the sale");
      }
      return data as Record<string, unknown>;
    },
    // Moving an enrolled client between programmes, in ONE transaction: the
    // Opportunity, the onboarding checklist, the Tasks and the history move
    // together or not at all. The offer field itself is refused for anyone
    // with an Enrollment (handle_deal_saved), so this is the only way —
    // Jenna Smith spent a week with a GYU checklist under an LE sale because
    // the field was the way.
    async transferEnrolledOpportunityOffer(
      opportunityId: Identifier,
      toOfferId: Identifier,
    ) {
      const { data, error } = await getSupabaseClient().rpc(
        "transfer_enrolled_opportunity_offer",
        { p_opportunity_id: opportunityId, p_to_offer_id: toOfferId },
      );
      if (error) {
        console.error("transfer_enrolled_opportunity_offer.error", error);
        throw new Error("Failed to move this client to the other programme");
      }
      return data as Record<string, unknown>;
    },
    // The other half of the same story, and deliberately a different
    // authority: here the Opportunity's offer is already right and only the
    // Enrollment's projection is stale, which is what Jenna Smith's pre-guard
    // edit left behind. The transfer above refuses her, correctly.
    async reconcileEnrollmentToCurrentOffer(
      opportunityId: Identifier,
      fromOfferId: Identifier | null,
    ) {
      const { data, error } = await getSupabaseClient().rpc(
        "reconcile_enrollment_to_current_offer",
        { p_opportunity_id: opportunityId, p_from_offer_id: fromOfferId },
      );
      if (error) {
        console.error("reconcile_enrollment_to_current_offer.error", error);
        throw new Error("Failed to repair this client's onboarding");
      }
      return data as Record<string, unknown>;
    },
    // Who could actually be invited off a waitlist, Kit's answer included.
    // Server-side because only the Edge Function holds the Kit credential,
    // and a READ: it writes a snapshot of what Kit said and nothing else.
    async waitlistPreflight(input: {
      offerId: Identifier;
      cohortId: Identifier | null;
      requested: number;
      entryIds?: Identifier[] | null;
    }) {
      const { data, error } = await getSupabaseClient().functions.invoke<
        Record<string, unknown>
      >("kit_sync", {
        method: "POST",
        body: {
          action: "waitlist_preflight",
          offerId: input.offerId,
          cohortId: input.cohortId,
          requested: input.requested,
          entryIds: input.entryIds ?? null,
        },
      });
      if (error || !data) {
        console.error("kit_sync.waitlist_preflight.error", error);
        throw new Error("Could not check who can be invited");
      }
      return data;
    },
    // Inviting exactly the people in a snapshot Leif confirmed — never a
    // list re-derived afterwards, which could quietly contain somebody she
    // never saw.
    async inviteFromPreflight(input: {
      preflightId: Identifier;
      label: string | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "invite_from_preflight",
        { p_preflight_id: input.preflightId, p_label: input.label },
      );
      if (error) {
        console.error("invite_from_preflight.error", error);
        throw new Error("Could not queue those invitations");
      }
      return data as Record<string, unknown>;
    },
    // The account’s tag catalog, so Leif chooses a real tag by name instead of
    // copying a number out of Kit. Owner-only, server-side, and a read.
    async kitTags() {
      const { data, error } = await getSupabaseClient().functions.invoke<{
        tags: Array<{ id: number; name: string }>;
      }>("kit_sync", { method: "POST", body: { action: "tags" } });
      if (error || !data) {
        console.error("kit_sync.tags.error", error);
        throw new Error("Failed to read the Kit tags");
      }
      return data.tags ?? [];
    },
    // Creating a tag attaches it to nobody. Kit's create is idempotent on
    // name, so asking for one that exists returns the existing tag.
    async createKitTag(name: string) {
      const { data, error } = await getSupabaseClient().functions.invoke<{
        tag: { id: number; name: string };
      }>("kit_sync", { method: "POST", body: { action: "create_tag", name } });
      if (error || !data?.tag) {
        console.error("kit_sync.create_tag.error", error);
        throw new Error("Failed to create the Kit tag");
      }
      return data.tag;
    },
    // What Kit reports for this person — the provider's own answer rather
    // than the CRM quoting its records back.
    async contactKitTags(contactId: Identifier) {
      const { data, error } = await getSupabaseClient().functions.invoke<{
        tags: Array<{ id: number; name: string }>;
        knownToKit: boolean;
      }>("kit_sync", {
        method: "POST",
        body: { action: "contact_tags", contactId },
      });
      if (error || !data) {
        console.error("kit_sync.contact_tags.error", error);
        throw new Error("Failed to read this person's Kit tags");
      }
      return { tags: data.tags ?? [], knownToKit: Boolean(data.knownToKit) };
    },
    // Ask for one tag on one human. The database decides whether it is
    // allowed and records it durably; the worker carries it out.
    async addKitTag(input: {
      contactId: Identifier;
      kitTagId: number;
      kitTagName: string;
      applicationId?: Identifier | null;
    }): Promise<AddKitTagResult> {
      const { data, error } = await getSupabaseClient().functions.invoke<{
        requested: { status: string; operation_id?: number };
      }>("kit_sync", {
        method: "POST",
        body: {
          action: "manual_tag",
          contactId: input.contactId,
          kitTagId: input.kitTagId,
          kitTagName: input.kitTagName,
          applicationId: input.applicationId ?? null,
        },
      });
      if (error || !data?.requested) {
        console.error("kit_sync.manual_tag.error", error);
        throw new Error("Failed to request the Kit tag");
      }
      return {
        status: data.requested.status as AddKitTagResult["status"],
        operationId: data.requested.operation_id,
      };
    },
    // Which tag a programme's event applies, from now on. Validating
    // authority; it never touches an operation that already exists.
    // Configuring what a programme offers. The table is closed to the
    // browser; this RPC counts the Deals that already chose an option and
    // either corrects it or versions it, in one transaction. See
    // offers/paymentOptionActions.ts.
    async setOfferPaymentOption(draft: {
      offerId: Identifier;
      name: string;
      total: number;
      installments: number;
      installmentAmount: number;
      isPublic: boolean;
      pricingMode: string;
      depositAmount?: number | null;
      optionId?: Identifier | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "set_offer_payment_option",
        {
          p_offer_id: draft.offerId,
          p_name: draft.name,
          p_total: draft.total,
          p_installments: draft.installments,
          p_installment_amount: draft.installmentAmount,
          p_is_public: draft.isPublic,
          // Null and 0 are both "no deposit"; the function stores what it is
          // given and refuses one larger than the option's own total.
          p_deposit_amount: draft.depositAmount ?? null,
          p_pricing_mode: draft.pricingMode,
          p_option_id: draft.optionId ?? null,
        },
      );
      if (error) {
        console.error("set_offer_payment_option.error", error);
        throw new Error("Failed to save that payment option");
      }
      return data as Record<string, unknown>;
    },
    async setOfferPaymentOptionActive(input: {
      optionId: Identifier;
      isActive: boolean;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "set_offer_payment_option_active",
        { p_option_id: input.optionId, p_is_active: input.isActive },
      );
      if (error) {
        console.error("set_offer_payment_option_active.error", error);
        throw new Error("Failed to change that payment option");
      }
      return data as Record<string, unknown>;
    },
    // Who could be invited off a waitlist, and why somebody could not.
    // Reads; writes nothing. The same function the invitation itself uses,
    // so the list Leif confirms is produced by the rules that do the work.
    async waitlistInvitationCandidates(input: {
      offerId: Identifier;
      cohortId: Identifier | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "waitlist_invitation_candidates",
        { p_offer_id: input.offerId, p_cohort_id: input.cohortId ?? null },
      );
      if (error) {
        console.error("waitlist_invitation_candidates.error", error);
        throw new Error("Could not read who is waiting");
      }
      return (data ?? []) as Record<string, unknown>[];
    },
    // THE SERVER DECIDES WHO. The browser sends how many, never which
    // people — a list on screen can be stale, filtered or collapsed, and
    // none of those may decide who gets an email. Writes the batch, the
    // invitations and the Kit outbox rows in one transaction; Kit itself is
    // called later by the worker.
    async inviteOldestWaiting(input: {
      offerId: Identifier;
      cohortId: Identifier | null;
      limit: number | null;
      entryIds: Identifier[] | null;
      label: string | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "invite_oldest_waiting",
        {
          p_offer_id: input.offerId,
          p_cohort_id: input.cohortId ?? null,
          p_limit: input.limit,
          p_entry_ids: input.entryIds,
          p_label: input.label,
        },
      );
      if (error) {
        console.error("invite_oldest_waiting.error", error);
        throw new Error("Could not queue those invitations");
      }
      return data as Record<string, unknown>;
    },
    async setProgramKitTag(input: {
      offerId: Identifier;
      event: string;
      kitTagId: number | null;
      kitTagName: string | null;
    }) {
      const { data, error } = await getSupabaseClient().rpc(
        "set_program_kit_tag",
        {
          p_offer_id: input.offerId,
          p_event: input.event,
          p_kit_tag_id: input.kitTagId,
          p_kit_tag_name: input.kitTagName,
        },
      );
      if (error) {
        console.error("set_program_kit_tag.error", error);
        throw new Error("Failed to save the Kit tag for this programme");
      }
      return data as { status: string };
    },
    // Asking Kit again for one application's failed work.
    //
    // Through the Edge Function, never the database and never Kit directly:
    // KIT_API_KEY exists only in that function's environment, kit_sync_operations
    // is read-only to this session, and retry_kit_application_sync() is granted to
    // service_role alone. So the browser can say "try again for this applicant"
    // and nothing else — it cannot create work, name a tag, or disturb an
    // operation that already succeeded.
    async retryKitSync(applicationId: Identifier) {
      const { data, error } = await getSupabaseClient().functions.invoke<{
        requeued: number;
      }>("kit_sync", {
        method: "POST",
        body: { action: "retry", applicationId },
      });
      if (error || !data) {
        console.error("kit_sync.retry.error", error);
        throw new Error("Failed to retry the Kit sync");
      }
      return { requeued: data.requeued ?? 0 };
    },
    // Refused here as well as in the Edge Function, so that a merge cannot
    // leave this machine even if some future caller finds the method.
    // See contacts/contactSafety.ts.
    async mergeContacts(_sourceId: Identifier, _targetId: Identifier) {
      return refuseContactMerge();
    },
    // Deleting a Contact cascades into its opportunities, sales calls,
    // client sessions, notes, Stripe identities, tasks and waitlist
    // entries. Removing the buttons is not enough on its own — any caller
    // that reaches for delete gets the same answer.
    async delete(resource: string, params: any) {
      if (resource === "contacts") return refuseContactDelete();
      return baseDataProvider.delete(resource, params);
    },
    async deleteMany(resource: string, params: any) {
      if (resource === "contacts") return refuseContactDelete();
      return baseDataProvider.deleteMany(resource, params);
    },
    async getConfiguration(): Promise<ConfigurationContextValue> {
      const { data } = await baseDataProvider.getOne("configuration", {
        id: 1,
      });
      return (data?.config as ConfigurationContextValue) ?? {};
    },
    async updateConfiguration(
      config: ConfigurationContextValue,
    ): Promise<ConfigurationContextValue> {
      const { data } = await baseDataProvider.update("configuration", {
        id: 1,
        data: { config },
        previousData: { id: 1 },
      });
      return data.config as ConfigurationContextValue;
    },
  } satisfies DataProvider;
};

export type CrmDataProvider = ReturnType<
  typeof getDataProviderWithCustomMethods
>;

const processConfigLogo = async (logo: any): Promise<string> => {
  if (typeof logo === "string") return logo;
  if (logo?.rawFile instanceof File) {
    await uploadToBucket(logo);
    return logo.src;
  }
  return logo?.src ?? "";
};

const lifeCycleCallbacks: ResourceCallbacks[] = [
  {
    resource: "configuration",
    beforeUpdate: async (params) => {
      const config = params.data.config;
      if (config) {
        config.lightModeLogo = await processConfigLogo(config.lightModeLogo);
        config.darkModeLogo = await processConfigLogo(config.darkModeLogo);
      }
      return params;
    },
  },
  {
    resource: "contact_notes",
    beforeSave: async (data: ContactNote, _, __) => {
      if (data.attachments) {
        data.attachments = await Promise.all(
          data.attachments.map((fi) => uploadToBucket(fi)),
        );
      }
      return data;
    },
  },
  {
    resource: "deal_notes",
    beforeSave: async (data: DealNote, _, __) => {
      if (data.attachments) {
        data.attachments = await Promise.all(
          data.attachments.map((fi) => uploadToBucket(fi)),
        );
      }
      return data;
    },
  },
  {
    resource: "sales",
    beforeSave: async (data: Sale, _, __) => {
      if (data.avatar) {
        await uploadToBucket(data.avatar);
      }
      return data;
    },
  },
  {
    resource: "contacts",
    beforeGetList: async (params) => {
      return applyFullTextSearch([
        "first_name",
        "last_name",
        "company_name",
        "title",
        "email",
        "phone",
        "background",
        // The free-text note, and the handles providers know a person by.
        // Both are search metadata only: identity lives on the immutable
        // provider id, so finding somebody by "@handle" never implies two
        // Contacts with the same handle text are one person.
        "identifiers",
        "external_identifiers_fts",
      ])(params);
    },
  },
  {
    resource: "companies",
    beforeGetList: async (params) => {
      return applyFullTextSearch([
        "name",
        "phone_number",
        "website",
        "zipcode",
        "city",
        "state_abbr",
      ])(params);
    },
    beforeCreate: async (params) => {
      const createParams = await processCompanyLogo(params);

      return {
        ...createParams,
        data: {
          created_at: new Date().toISOString(),
          ...createParams.data,
        },
      };
    },
    beforeUpdate: async (params) => {
      return await processCompanyLogo(params);
    },
  },
  {
    resource: "contacts_summary",
    beforeGetList: async (params) => {
      // Search must find a person by name OR email — e.g. the Opportunity
      // "Person" field looking up a returning client by "chris@..." — not
      // just by name (Programs + Opportunity UX slice, §2).
      return applyFullTextSearch(["first_name", "last_name", "email"])(params);
    },
  },
  {
    resource: "deals",
    beforeGetList: async (params) => {
      return applyFullTextSearch(["name", "category", "description"])(params);
    },
  },
];

export const getDataProvider = () => {
  if (import.meta.env.VITE_SUPABASE_URL === undefined) {
    throw new Error("Please set the VITE_SUPABASE_URL environment variable");
  }
  if (import.meta.env.VITE_SB_PUBLISHABLE_KEY === undefined) {
    throw new Error(
      "Please set the VITE_SB_PUBLISHABLE_KEY environment variable",
    );
  }
  return withLifecycleCallbacks(
    getDataProviderWithCustomMethods(),
    lifeCycleCallbacks,
  ) as CrmDataProvider;
};

const applyFullTextSearch = (columns: string[]) => (params: GetListParams) => {
  if (!params.filter?.q) {
    return params;
  }
  const { q, ...filter } = params.filter;
  return {
    ...params,
    filter: {
      ...filter,
      "@or": columns.reduce((acc, column) => {
        if (column === "email")
          return {
            ...acc,
            [`email_fts@ilike`]: q,
          };
        if (column === "phone")
          return {
            ...acc,
            [`phone_fts@ilike`]: q,
          };
        else
          return {
            ...acc,
            [`${column}@ilike`]: q,
          };
      }, {}),
    },
  };
};

const uploadToBucket = async (fi: RAFile) => {
  if (!fi.src.startsWith("blob:") && !fi.src.startsWith("data:")) {
    // Sign URL check if path exists in the bucket
    if (fi.path) {
      const { error } = await getSupabaseClient()
        .storage.from(ATTACHMENTS_BUCKET)
        .createSignedUrl(fi.path, 60);

      if (!error) {
        return fi;
      }
    }
  }

  const dataContent = fi.src
    ? await fetch(fi.src)
        .then((res) => {
          if (res.status !== 200) {
            return null;
          }
          return res.blob();
        })
        .catch(() => null)
    : fi.rawFile;

  if (dataContent == null) {
    // We weren't able to download the file from its src (e.g. user must be signed in on another website to access it)
    // or the file has no content (not probable)
    // In that case, just return it as is: when trying to download it, users should be redirected to the other website
    // and see they need to be signed in. It will then be their responsibility to upload the file back to the note.
    return fi;
  }

  const file = fi.rawFile;
  const fileParts = file.name.split(".");
  const fileExt = fileParts.length > 1 ? `.${file.name.split(".").pop()}` : "";
  const fileName = `${Math.random()}${fileExt}`;
  const filePath = `${fileName}`;
  const { error: uploadError } = await getSupabaseClient()
    .storage.from(ATTACHMENTS_BUCKET)
    .upload(filePath, dataContent);

  if (uploadError) {
    console.error("uploadError", uploadError);
    throw new Error("Failed to upload attachment");
  }

  const { data } = getSupabaseClient()
    .storage.from(ATTACHMENTS_BUCKET)
    .getPublicUrl(filePath);

  fi.path = filePath;
  fi.src = data.publicUrl;

  // save MIME type
  const mimeType = file.type;
  fi.type = mimeType;

  return fi;
};
