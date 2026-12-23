import { createClient } from "@supabase/supabase-js";

import { adminSupabase, expect, test } from "./fixtures";

test.describe("activity log", () => {
  test("keeps the history of deleted, moved and reassigned records", async ({
    page,
    createSales,
    createCompany,
    createContact,
  }) => {
    const john = await createSales({
      first_name: "John",
      last_name: "Doe",
      email: "john@doe.com",
      password: "password",
    });
    const jane = await createSales({
      first_name: "Jane",
      last_name: "Roe",
      email: "jane@roe.com",
      password: "password",
    });
    const smithCorp = await createCompany({
      name: "Smith Corp",
      salesId: john.id,
    });
    const otherInc = await createCompany({
      name: "Other Inc",
      salesId: john.id,
    });
    const doomedLtd = await createCompany({
      name: "Doomed Ltd",
      salesId: john.id,
    });
    const bob = await createContact({
      first_name: "Bob",
      last_name: "Johnson",
      sales_id: john.id,
      company_id: smithCorp.id,
      notes: [{ text: "Met at a conference." }],
    });
    const alice = await createContact({
      first_name: "Alice",
      last_name: "Williams",
      sales_id: john.id,
      company_id: smithCorp.id,
    });
    await createContact({
      first_name: "Carl",
      last_name: "Young",
      sales_id: john.id,
      company_id: doomedLtd.id,
      notes: [{ text: "Will be deleted with the company." }],
    });

    // Bob changes owner and company, Alice is deleted, and so is the company of Carl
    await adminSupabase
      .from("contacts")
      .update({ sales_id: jane.id, company_id: otherInc.id })
      .eq("id", bob.id)
      .throwOnError();
    await adminSupabase
      .from("contacts")
      .delete()
      .eq("id", alice.id)
      .throwOnError();
    await adminSupabase
      .from("companies")
      .delete()
      .eq("id", doomedLtd.id)
      .throwOnError();

    const { data: activities } = await adminSupabase
      .from("activity_log")
      .select()
      .order("id")
      .throwOnError();
    const find = (type: string, name: string) =>
      activities!.filter(
        (activity) =>
          activity.type === type &&
          [activity.contact_name, activity.company_name].includes(name),
      );

    // the past entries of Bob still have their author and their company
    expect(find("contact.created", "Bob Johnson")).toMatchObject([
      { sales_id: john.id, company_id: smithCorp.id, contact_id: bob.id },
    ]);
    expect(find("contactNote.created", "Bob Johnson")).toMatchObject([
      { sales_id: john.id, company_id: smithCorp.id, contact_id: bob.id },
    ]);
    // a deleted record is not referenced anymore, but keeps its name
    expect(find("contact.created", "Alice Williams")).toMatchObject([
      { contact_id: null, company_id: smithCorp.id },
    ]);
    expect(find("contact.deleted", "Alice Williams")).toMatchObject([
      { contact_id: null, company_name: "Smith Corp", sales_id: john.id },
    ]);
    // deleting a company logs a single entry, not one per contact or note it contained
    expect(find("company.deleted", "Doomed Ltd")).toHaveLength(1);
    expect(find("contact.created", "Carl Young")).toMatchObject([
      { contact_id: null, company_id: null },
    ]);
    expect(
      activities!.filter((activity) => activity.type.endsWith(".deleted")),
    ).toHaveLength(2);

    await page.goto("/");
    await page.getByLabel("Email").fill("john@doe.com");
    await page.getByLabel("Password").fill("password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Latest Activity")).toBeVisible();

    await expect(
      page.getByText(/You deleted\s+Alice Williams\s+from\s+Smith Corp/),
    ).toBeVisible();
    // unlike Bob, who still exists, the deleted contact is not a link
    await expect(
      page.getByRole("link", { name: "Bob Johnson" }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Alice Williams" }),
    ).toHaveCount(0);
    await expect(
      page.getByText(/You deleted company\s+Doomed Ltd/),
    ).toBeVisible();
    await expect(
      page.getByText(/You added a note about\s+Bob Johnson/),
    ).toBeVisible();
    await expect(page.getByText("Met at a conference.")).toBeVisible();
  });

  test("attributes an action to its author, who cannot write to the log", async ({
    createSales,
    createContact,
  }) => {
    const john = await createSales({
      first_name: "John",
      last_name: "Doe",
      email: "john@doe.com",
      password: "password",
    });
    const jane = await createSales({
      first_name: "Jane",
      last_name: "Roe",
      email: "jane@roe.com",
      password: "password",
    });
    const contact = await createContact({
      first_name: "Bob",
      last_name: "Johnson",
      sales_id: jane.id,
    });
    const johnSupabase = createClient(
      process.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54341",
      process.env.VITE_SB_PUBLISHABLE_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    const { error: signInError } = await johnSupabase.auth.signInWithPassword({
      email: "john@doe.com",
      password: "password",
    });
    expect(signInError).toBeNull();

    // John deletes a contact owned by Jane
    await johnSupabase
      .from("contacts")
      .delete()
      .eq("id", contact.id)
      .throwOnError();

    const { data: activities } = await johnSupabase
      .from("activity_log")
      .select()
      .eq("type", "contact.deleted")
      .throwOnError();
    expect(activities).toMatchObject([
      { sales_id: john.id, contact_name: "Bob Johnson" },
    ]);

    // 42501: insufficient privilege
    const { error: insertError } = await johnSupabase
      .from("activity_log")
      .insert({ type: "company.created", company_name: "Fake" });
    expect(insertError?.code).toBe("42501");
    const { error: updateError } = await johnSupabase
      .from("activity_log")
      .update({ contact_name: "Fake" })
      .eq("id", activities![0].id);
    expect(updateError?.code).toBe("42501");
    const { error: deleteError } = await johnSupabase
      .from("activity_log")
      .delete()
      .eq("id", activities![0].id);
    expect(deleteError?.code).toBe("42501");
  });
});
