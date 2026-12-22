import { ExchangeTags } from "../EWS/ExchangeTags";
import type { OWAAccount } from "./OWAAccount";
import { OWAError } from "./OWAError";
import { OWARequest } from "./Request/OWARequest";
import type { Tag } from "../../Abstract/Tag";
import { base64ToUint8Array, uint8ArrayToBase64 } from "../../util/blob";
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

  /** The server skips names that it already has */
  protected async addOnServer(tag: Tag): Promise<void> {
    if (this.account.isDependentAccount) {
      await this.addToCategoryList(tag);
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

  /** Adds the tag to the user configuration `CategoryList` in the Calendar folder of the shared mailbox, as XML, see MS-OXOCFG 2.2.5.2.
   * `UpdateMasterCategoryList` has no mailbox and adds to the mailbox that we log on to, which on-premises is the user's own, see `getRequestHeaders()`.
   * Changes the XML document instead of writing a new one, to keep the attributes that we don't know, as MS-OXOCFG 3.1.4.2.3 asks. */
  protected async addToCategoryList(tag: Tag): Promise<void> {
    let categoryListName = {
      __type: "UserConfigurationNameType:#Exchange",
      Name: "CategoryList",
      BaseFolderId: {
        __type: "DistinguishedFolderId:#Exchange",
        Id: "calendar",
        Mailbox: { EmailAddress: this.account.username },
      },
    };
    let response = null;
    try {
      response = await this.account.callOWA(new OWARequest("GetUserConfiguration", {
        __type: "GetUserConfigurationRequest:#Exchange",
        UserConfigurationName: categoryListName,
        UserConfigurationProperties: "XmlData",
      }));
    } catch (ex) {
      // The mailbox has no category list yet
      if (ex.type != "ErrorItemNotFound") {
        throw ex;
      }
    }
    let xmlData = response?.UserConfiguration?.XmlData;
    let xml = new DOMParser().parseFromString(xmlData
      ? new TextDecoder().decode(base64ToUint8Array(sanitize.nonemptystring(xmlData)))
      : `<categories xmlns="CategoryList.xsd" lastSavedSession="0"/>`, "text/xml");
    let root = xml.documentElement;
    if (xml.getElementsByTagName("parsererror").length || root?.localName != "categories") {
      throw new Error("The category list on the server is not valid");
    }
    let name = tag.name.toLowerCase();
    if ([...root.getElementsByTagNameNS("*", "category")].some(category => category.getAttribute("name")?.toLowerCase() == name)) {
      return;
    }
    let now = new Date().toISOString();
    if (!xmlData) {
      root.setAttribute("default", tag.name);
    }
    let category = xml.createElementNS(root.namespaceURI, "category");
    category.setAttribute("name", tag.name);
    category.setAttribute("color", String(this.colorToServer(tag.color)));
    category.setAttribute("keyboardShortcut", "0");
    category.setAttribute("usageCount", "0");
    category.setAttribute("lastTimeUsedMail", now);
    category.setAttribute("lastTimeUsed", now);
    category.setAttribute("lastSessionUsed", "0");
    category.setAttribute("guid", `{${crypto.randomUUID().toUpperCase()}}`);
    root.append(category);
    root.setAttribute("lastSavedTime", now);
    let text = `<?xml version="1.0"?>\n` + new XMLSerializer().serializeToString(root);
    let action = response ? "UpdateUserConfiguration" : "CreateUserConfiguration";
    await this.account.callOWA(new OWARequest(action, {
      __type: action + "Request:#Exchange",
      UserConfiguration: {
        UserConfigurationName: categoryListName,
        XmlData: uint8ArrayToBase64(new TextEncoder().encode(text)),
      },
    }));
  }
}

class OWAGetOwaUserConfigurationRequest {
  get action() {
    return "GetOwaUserConfiguration";
  }
}

class OWAGetMasterCategoryListRequest {
  readonly request = {
    __type: "GetMasterCategoryListRequest:#Exchange",
    EmailAddress: "",
  };

  constructor(emailAddress: string) {
    this.request.EmailAddress = emailAddress;
  }

  get action() {
    return "GetMasterCategoryList";
  }
}

class OWAUpdateMasterCategoryListRequest {
  readonly request = {
    __type: "UpdateMasterCategoryListRequest:#Exchange",
    AddCategoryList: [],
  };

  constructor(addCategories: any[]) {
    this.request.AddCategoryList = addCategories;
  }

  get action() {
    return "UpdateMasterCategoryList";
  }
}
