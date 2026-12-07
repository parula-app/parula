import { ExchangeTags } from "./ExchangeTags";
import type { EWSAccount } from "./EWSAccount";

export class EWSTags extends ExchangeTags {
  declare readonly account: EWSAccount;

  get supported(): boolean {
    return true;
  }

  protected async getCategoryList(): Promise<string> {
    let request = {
      m$GetUserConfiguration: {
        m$UserConfigurationName: this.categoryListName,
        m$UserConfigurationProperties: "XmlData",
      },
    };
    let response = await this.account.callEWS(request);
    return response.UserConfiguration?.XmlData;
  }

  protected async updateCategoryList(xmlData: string): Promise<void> {
    let request = {
      m$UpdateUserConfiguration: {
        m$UserConfiguration: {
          t$UserConfigurationName: this.categoryListName,
          t$XmlData: xmlData,
        },
      },
    };
    await this.account.callEWS(request);
  }

  protected async createCategoryList(xmlData: string): Promise<void> {
    let request = {
      m$CreateUserConfiguration: {
        m$UserConfiguration: {
          t$UserConfigurationName: this.categoryListName,
          t$XmlData: xmlData,
        },
      },
    };
    await this.account.callEWS(request);
  }

  protected get categoryListName() {
    return {
      Name: "CategoryList",
      t$DistinguishedFolderId: {
        Id: "calendar",
        t$Mailbox: this.account.isDependentAccount ? { t$EmailAddress: this.account.username } : undefined,
      },
    };
  }
}
