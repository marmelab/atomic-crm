# Tech debt: Google Sheets edition

Both items are deliberate limits of the first version, marked by `ponytail:` comments in the code. They come from the same design choice: the edition has no server, every browser reads and writes the spreadsheet directly, and Google only enforces Drive sharing (view or edit) on the whole file.

## 1. The administrator role is not enforced

The `administrator` and `disabled` flags are cells of the `sales` tab. The app reads them to hide the team and settings screens from non-admins (`canAccess` in `authProvider.ts`) and to show a "Your account is disabled" screen (`CrmGate.tsx`). Google knows nothing about them.

Any editor can open the spreadsheet in Google Sheets and:

- make themselves an administrator;
- re-enable their disabled account;
- edit the settings, including `attachments_folder_id`, which decides where teammates' attachments are uploaded;
- change any row.

Edit access is full admin access. The Supabase edition enforces the same flags on the server, through row level security and account bans.

The developer guide says so (Security Model in `google-sheets-own-project.mdx`), but the app's screens don't: an admin who disables a departing employee will believe that person is locked out.

Leads to explore, from cheapest to most expensive:

- **Make the screens honest:** next to the Disabled toggle and on the disabled screen, say that access is revoked in Google Drive.
- **Make the Drive owner always an administrator** (`ownedByMe`).
- **Split the `sales` tab to protect the admin fields,** with Sheets protected ranges limited to the admins:
  - a protected tab with `id`, `email`, `administrator` and `disabled`, plus the protected `configuration` tab;
  - an open `profiles` tab with the fields members edit themselves (name, avatar, secondary emails).

  Members are then added by admins and recognized by their Google email, as with Supabase invitations. Matching on the protected email, never on an id members can edit, keeps anyone from passing as another member. The rights then match Supabase's, except for disabling (see the next lead).
  - To check: that an editor not listed in a protection can't remove it or add themselves to it.
- **Turn team management into Drive sharing,** so disabling a member removes their access to the folder.

## 2. No conflict resolution between teammates

Each user holds the whole spreadsheet in memory and sees teammates' changes after up to 30 seconds, or minutes when idle (`syncEngine.ts`). Saves write whole records, at row numbers found just before writing (`writeQueue.ts`). Nothing compares a user's edit with what a teammate saved in the meantime, so:

1. **The last save wins for the whole row:** saving a contact's new phone number overwrites the email a teammate changed since our last read.
2. **A record a teammate deleted comes back** if someone else saves it, but its deleted notes and tasks don't.
3. **A teammate's save landing during ours passes for ours,** and stays unseen until someone else changes something or the page reloads.
4. **Rarely, a write lands on another record.** If, during our save, a teammate deletes a row above ours or someone sorts the tab, our update overwrites the next row and our deletion removes it.

The guide only mentions near-simultaneous saves of the same record ("Sharing With Your Team" in `google-sheets-own-project.mdx`).

Leads to explore, from cheapest to most expensive:

- **Document the real limits** in the guide, and advise filter views over sorting the tabs.
- **Never re-create a record whose row is missing on update:** drop the change and tell the user.
- **Write only the changed cells.** The Sheets API leaves `null` cells untouched, which the app already relies on to preserve columns added by users.
- **Re-read the spreadsheet after our own saves.**
- **Detect conflicts** with a version column (`updated_at`), read when locating the rows.
- **Anchor rows with developer metadata,** which stays attached to its row when rows are inserted or deleted above it, and write with `values:batchUpdateByDataFilter`.
  - To check: the size limits of developer metadata.
