# Tech debt: Google Sheets edition

Both items are deliberate limits of the first version, marked by `ponytail:` comments in the code. They come from the same design choice: the edition has no server, every browser reads and writes the spreadsheet directly, and Google only enforces Drive sharing (view or edit) on the whole file.

## 1. The administrator role is only enforced on the settings

The team is the sharing of the spreadsheet in Google Drive (`team.ts`): the Drive owner, or the Managers of a shared drive, are the administrators, the other editors are users. An editor can't make themselves an administrator, and revoking someone's access in Drive removes them. The app reads the role to hide the settings screen from non-admins (`canAccess` in `authProvider.ts`), and protects the `configuration` tab when it creates a CRM, so that only its creator, the owner, can edit the settings (`createSpreadsheet` in `spreadsheet.ts`). Otherwise Google only enforces edit access to the whole file: any editor can open the spreadsheet in Google Sheets and change any row. Edit access is full access to the data. The Supabase edition enforces the administrator role on the server, through row level security.

The protection lists the creator, not the administrators:

- After an ownership transfer, the new owner can edit the settings (an owner always can), and so can the former one, now a plain editor.
- In a shared drive, the Managers are administrators, but only the creator is sure to be able to save the settings.
  - To check: whether a Manager can edit a protected range they aren't listed in.
- The owner can remove the protection in Google Sheets.

Other limits of a team read from Drive sharing:

- The CRM only accepts people shared with by email (`IndirectAccessCrmError` in `openCrm.ts`): Drive's sharing list shows a group, a domain or a link as a single line, so it can't tell who is behind it, nor notice someone leaving a group.
- When only owners can share, Drive may refuse the sharing list to editors: the CRM can't check how they were shared with, and they see the team as last saved in the `sales` tab.
- Adding, disabling and enabling a teammate from the Users page shares or unshares the CRM folder through the app, which `drive.file` only allows on files the app created through the same Google project: for a CRM created through another project, the owner shares the folder in Google Drive.
- Disabling a teammate only unshares the CRM folder. Someone the spreadsheet itself was shared with by hand stays a member, and must be unshared in Google Drive: Drive refuses to delete the permission the spreadsheet inherits from the folder, and the app can't tell it apart from a direct one. Drive also removes the inherited permission a few seconds after the folder's, so a read of the team meanwhile still lists the teammate as active.
- Unlike in the Supabase edition, members can't edit their profile (name, photo, secondary emails): it is their Google account, so the profile page is read-only (`READ_ONLY_RESOURCES` in `authProvider.ts`).

Leads to explore, from cheapest to most expensive:

- **Let members edit their row of the `sales` tab,** overriding their Google name and photo, to edit their profile as in the Supabase edition.

## 2. No conflict resolution between teammates

Each user holds the whole spreadsheet in memory and sees teammates' changes after up to 30 seconds, or minutes when idle (`syncEngine.ts`). Saves write whole records, at row numbers found just before writing (`writeQueue.ts`). Nothing compares a user's edit with what a teammate saved in the meantime, so:

1. **The last save wins for the whole row:** saving a contact's new phone number overwrites the email a teammate changed since our last read.
2. **A record a teammate deleted comes back** if someone else saves it, but its deleted notes and tasks don't.
3. **A teammate's save landing during ours passes for ours,** and stays unseen until someone else changes something or the page reloads.
4. **Rarely, a write lands on another record.** If, during our save, a teammate deletes a row above ours or someone sorts the tab, our update overwrites the next row and our deletion removes it.

The guide only mentions 1 and 4, and advises filter views over sorting the tabs ("Sharing With Your Team" in `google-sheets-own-project.mdx`).

Leads to explore, from cheapest to most expensive:

- **Document the other limits** (2 and 3) in the guide.
- **Never re-create a record whose row is missing on update:** drop the change and tell the user.
- **Write only the changed cells.** The Sheets API leaves `null` cells untouched, which the app already relies on to preserve columns added by users.
- **Re-read the spreadsheet after our own saves.**
- **Detect conflicts** with a version column (`updated_at`), read when locating the rows.
- **Anchor rows with developer metadata,** which stays attached to its row when rows are inserted or deleted above it, and write with `values:batchUpdateByDataFilter`.
  - To check: the size limits of developer metadata.
