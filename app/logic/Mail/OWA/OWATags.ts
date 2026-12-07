import { ExchangeTags } from "../EWS/ExchangeTags";
import type { OWAAccount } from "./OWAAccount";
import { OWAError } from "./OWAError";
import type { Tag } from "../../Abstract/Tag";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";

/** `MasterCategoryList` from `GetOwaUserConfiguration`, which is where OWA itself gets it, and for shared mailboxes from `GetMasterCategoryList` */
export class OWATags extends ExchangeTags {
  declare readonly account: OWAAccount;

  get supported(): boolean {
    return true;
  }

  protected async loadFromServer() {
    let masterList = !this.account.isDependentAccount
      ? (await this.account.callOWA(new OWAGetOwaUserConfigurationRequest())).MasterCategoryList?.MasterList
      : (await this.account.callOWA(new OWAGetMasterCategoryListRequest(this.account.username))).MasterList;
    return sanitize.array(masterList, []).map(category => ({
      name: category?.Name,
      color: category?.Color,
    }));
  }

  /** The server skips names that it already has.
   * It adds to the mailbox that we log on to, which on-premises is the user's own, also for shared mailboxes, see `getRequestHeaders()`. */
  protected async addOnServer(tag: Tag): Promise<void> {
    let response = await this.account.callOWA(new OWAUpdateMasterCategoryListRequest([{
      __type: "CategoryType:#Exchange",
      Id: crypto.randomUUID(),
      Name: tag.name,
      Color: this.colorToServer(tag.color),
      LastTimeUsed: new Date().toISOString(),
    }]));
    if (response.WasSuccessful === false) {
      throw new OWAError({ message: gt`Could not add the tag ${tag.name} as category to the server`, json: response });
    }
  }
}

class OWAGetOwaUserConfigurationRequest {
  get action() {
    return "GetOwaUserConfiguration";
  }
}

class OWAGetMasterCategoryListRequest {
  readonly request: any;

  constructor(emailAddress: string) {
    this.request = {
      __type: "GetMasterCategoryListRequest:#Exchange",
      EmailAddress: emailAddress,
    };
  }

  get action() {
    return "GetMasterCategoryList";
  }
}

class OWAUpdateMasterCategoryListRequest {
  readonly request: any;

  constructor(addCategories: any[]) {
    this.request = {
      __type: "UpdateMasterCategoryListRequest:#Exchange",
      AddCategoryList: addCategories,
    };
  }

  get action() {
    return "UpdateMasterCategoryList";
  }
}
