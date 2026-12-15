<Header
  title={$t`Set up your file sharing account`}
  subtitle={$t`Access your cloud files in your existing account`}
/>

<ProtocolSelector {protocols} bind:selectedProtocol={selectedProtocol} />

<ButtonsBottom
  onContinue={onContinue}
  canContinue={!!selectedProtocol}
  canCancel={true}
  onCancel={onCancel}
  />

<script lang="ts">
  import { FileSharingAccount } from "../../../logic/Files/FileSharingAccount";
  import { newFileSharingAccountForProtocol } from "../../../logic/Files/AccountsList/FileSharingAccounts";
  import WebDAVSetup from "./WebDAVSetup.svelte";
  // #if [!WEBMAIL && PROPRIETARY]
  import GoogleDriveSetup from "./GoogleDriveSetup.svelte";
  import { GoogleDriveAccount } from "../../../logic/Files/Google/GoogleDriveAccount";
  import { goTo } from "../../AppsBar/selectedApp";
  // #endif
  import ProtocolSelector, { ProtocolDescription } from "../Shared/ProtocolSelector.svelte";
  import ButtonsBottom from "../Shared/ButtonsBottom.svelte";
  import Header from "../Shared/Header.svelte";
  import { NotReached } from "../../../logic/util/util";
  import { t } from "../../../l10n/l10n";

  /** out */
  export let config: FileSharingAccount = null;
  /** out */
  export let showPage: ConstructorOfATypedSvelteComponent;
  export let onCancel = (event: Event) => undefined;

  let selectedProtocol: string;

  const protocols: ProtocolDescription[] = [
    //{ label: `openCloud, ownCloud`, protocolID: "webdav-opencloud" },
    { label: `NextCloud`, protocolID: "webdav-nextcloud" },
    // #if [!WEBMAIL && PROPRIETARY]
    { label: `Google Drive`, protocolID: "google-drive" },
    // #endif
    //{ label: `GMX, web.de, 1&1`, protocolID: "webdav" },
    //{ label: `OneDrive`, protocolID: "graph-onedrive" },
    //{ label: `SharePoint`, protocolID: "graph-sharepoint" },
    { label: `WebDAV`, protocolID: "webdav" },
  ];

  function onContinue() {
    config = newFileSharingAccountForProtocol(selectedProtocol);
    if (selectedProtocol.startsWith("webdav")) {
      showPage = WebDAVSetup;
    // #if [!WEBMAIL && PROPRIETARY]
    } else if (selectedProtocol == "google-drive" && GoogleDriveAccount.googleMailAccounts.length) {
      showPage = GoogleDriveSetup;
    } else if (selectedProtocol == "google-drive") {
      goTo("/setup/mail", {});
    // #endif
    } else {
      throw new NotReached();
    }
  }
</script>

<style>
</style>
