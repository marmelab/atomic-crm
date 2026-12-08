import { useTranslate } from "ra-core";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  buildInvitationLink,
  type GoogleClientConfig,
} from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";

/** How to share the CRM: through Google Drive, then with an invitation link */
export const ShareDialog = ({
  open,
  onOpenChange,
  crm,
  client,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  crm: OpenedCrm;
  client: GoogleClientConfig;
}) => {
  const translate = useTranslate();
  const [copied, setCopied] = useState(false);
  const link = buildInvitationLink(crm.spreadsheetId, client);
  const driveLink = crm.folderLink ?? crm.spreadsheetLink;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate("crm.google_sheets.share.title")}
          </DialogTitle>
          <DialogDescription>
            {translate("crm.google_sheets.share.description")}
          </DialogDescription>
        </DialogHeader>
        <ol className="list-decimal pl-5 space-y-2">
          <li>
            {translate("crm.google_sheets.share.share_folder")}{" "}
            <a
              className="underline"
              href={driveLink}
              target="_blank"
              rel="noreferrer"
            >
              {translate("crm.google_sheets.share.open_folder")}
            </a>
          </li>
          <li>{translate("crm.google_sheets.share.send_link")}</li>
        </ol>
        <InputGroup>
          <InputGroupInput
            readOnly
            value={link}
            aria-label={translate("crm.google_sheets.share.invitation_link")}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              onClick={() =>
                navigator.clipboard.writeText(link).then(() => setCopied(true))
              }
            >
              {translate(copied ? "crm.common.copied" : "crm.common.copy")}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </DialogContent>
    </Dialog>
  );
};
