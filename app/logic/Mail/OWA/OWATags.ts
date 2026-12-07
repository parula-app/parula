import { ExchangeTags } from "../EWS/ExchangeTags";
import type { OWAAccount } from "./OWAAccount";
import { OWAError } from "./OWAError";
import { OWARequest } from "./Request/OWARequest";
import type { Tag } from "../../Abstract/Tag";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";

/** `MasterCategoryList` from `GetOwaUserConfiguration`, which is where OWA itself gets it.
 * Shared mailboxes use the category list itself, like EWS, because `UpdateMasterCategoryList` adds to the mailbox that we log on to,
 * which on-premises is the user's own, see `getRequestHeaders()`. */
export class OWATags extends ExchangeTags {
  declare readonly account: OWAAccount;

  get supported(): boolean {
    return true;
  }

  protected async loadFromServer() {
    if (this.account.isDependentAccount) {
      return await super.loadFromServer();
    }
    let configuration = await this.account.callOWA(new OWAGetOwaUserConfigurationRequest());
    return sanitize.array(configuration.MasterCategoryList?.MasterList, []).map(category => ({
      name: category?.Name,
      color: category?.Color,
    }));
  }

  /** The server skips names that it already has */
  protected async addOnServer(tag: Tag): Promise<void> {
    if (this.account.isDependentAccount) {
      await super.addOnServer(tag);
      return;
    }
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

  protected async getCategoryList(): Promise<string> {
    let response = await this.account.callOWA(new OWARequest("GetUserConfiguration", {
      __type: "GetUserConfigurationRequest:#Exchange",
      UserConfigurationName: this.categoryListName,
      UserConfigurationProperties: "XmlData",
    }));
    return response.UserConfiguration?.XmlData;
  }

  protected async updateCategoryList(xmlData: string): Promise<void> {
    await this.account.callOWA(new OWARequest("UpdateUserConfiguration", {
      __type: "UpdateUserConfigurationRequest:#Exchange",
      UserConfiguration: {
        UserConfigurationName: this.categoryListName,
        XmlData: xmlData,
      },
    }));
  }

  protected async createCategoryList(xmlData: string): Promise<void> {
    await this.account.callOWA(new OWARequest("CreateUserConfiguration", {
      __type: "CreateUserConfigurationRequest:#Exchange",
      UserConfiguration: {
        UserConfigurationName: this.categoryListName,
        XmlData: xmlData,
      },
    }));
  }

  /** Only shared mailboxes use it */
  protected get categoryListName() {
    return {
      __type: "UserConfigurationNameType:#Exchange",
      Name: "CategoryList",
      BaseFolderId: {
        __type: "DistinguishedFolderId:#Exchange",
        Id: "calendar",
        Mailbox: {
          EmailAddress: this.account.username,
        },
      },
    };
  }
}

class OWAGetOwaUserConfigurationRequest {
  get action() {
    return "GetOwaUserConfiguration";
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
