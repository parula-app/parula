import { ExchangeAddressbook } from "../EWS/ExchangeAddressbook";
import { ActiveSyncPerson } from "./ActiveSyncPerson";
import type { ActiveSyncAccount, ActiveSyncPingable } from "../../Mail/ActiveSync/ActiveSyncAccount";
import { kMaxCount, kSyncKeyError } from "../../Mail/ActiveSync/ActiveSyncFolder";
import { ActiveSyncError } from "../../Mail/ActiveSync/ActiveSyncError";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { Lock } from "../../util/flow/Lock";
import { assert, ensureArray, NotSupported } from "../../util/util";
import { gt } from "../../../l10n/l10n";
import type { ArrayColl } from "svelte-collections";

export class ActiveSyncAddressbook extends ExchangeAddressbook implements ActiveSyncPingable {
  readonly protocol: string = "addressbook-activesync";
  declare readonly persons: ArrayColl<ActiveSyncPerson>;
  readonly folderClass = "Contacts";
  protected readonly requestLock = new Lock();
  /** ActiveSync ServerId for this addressbook */
  serverID: string;

  get account(): ActiveSyncAccount {
    assert(this.mainAccount, gt`Address book ${this.name} lost the connection to its account`);
    return this.mainAccount as ActiveSyncAccount;
  }

  async ping() {
    await this.listContacts();
  }

  newPerson(): ActiveSyncPerson {
    return new ActiveSyncPerson(this);
  }
  newGroup(): never {
    throw new NotSupported("ActiveSync does not support distribution lists");
  }

  get isLoggedIn(): boolean {
    return this.account.isLoggedIn;
  }

  /**
   * Makes a `Sync` (synchronization) request to the server.
   * @param data information about the request
   * @param responseFunc
   * - It performs actions using the parameter `response.Collections.Collection`.
   * - It is called when the response is not null.
   * - It will be repeatedly called while `response.Collections.Collection.MoreAvailable` is
   * equal to an empty string.
   * - It may be called many times.
   */
  async makeSyncRequest(data?: any, responseFunc?: (response: any) => Promise<void>): Promise<any> {
    if (!this.syncState && !this.requestLock.haveWaiting && data != undefined) {
      // First request must be an empty request
      await this.makeSyncRequest();
    }
    let lock = await this.requestLock.lock();
    try {
      let response;
      do {
        let request = {
          Collections: {
            Collection: Object.assign({
              SyncKey: this.syncState || "0",
              CollectionId: this.serverID,
            }, data),
          },
        };
        response = await this.account.callEAS("Sync", request);
        if (!response) {
          return null;
        }
        if (response.Collections.Collection.Status == kSyncKeyError) {
          // Out of sync.
          this.syncState = null;
          await this.save();
        }
        if (response.Collections.Collection.Status != "1") {
          throw new ActiveSyncError("Sync", response.Collections.Collection.Status, this);
        }
        await responseFunc?.(response.Collections.Collection);
        this.syncState = sanitize.string(response.Collections.Collection.SyncKey, null);
        await this.save();
      } while (responseFunc && response.Collections.Collection.MoreAvailable == "");
      return response.Collections.Collection;
    } finally {
      lock.release();
    }
  }

  async listContacts() {
    await super.listContacts();

    let data = {
      WindowSize: String(kMaxCount),
      Options: {
        BodyPreference: {
          Type: "1",
        },
      },
    };
    let isFullList = !this.syncState; // no sync key returns the entire address book
    /** The contacts that the server listed */
    let listedIDs = new Set<string>();
    let listPage = async (response: any) => {
      for (let item of ensureArray(response.Commands?.Add).concat(ensureArray(response.Commands?.Change))) {
        try {
          let serverID = sanitize.nonemptystring(item.ServerId);
          listedIDs.add(serverID);
          let person = this.getPersonByServerID(serverID);
          if (person) {
            person.fromWBXML(item.ApplicationData);
            await person.saveLocally();
          } else {
            person = this.newPerson();
            person.serverID = serverID;
            person.fromWBXML(item.ApplicationData);
            await person.saveLocally();
          }
        } catch (ex) {
          this.account.errorCallback(ex);
        }
      }
      for (let item of ensureArray(response.Commands?.Delete)) {
        try {
         let person = this.getPersonByServerID(sanitize.nonemptystring(item.ServerId));
          if (person) {
            await person.deleteLocally();
          }
        } catch (ex) {
          this.account.errorCallback(ex);
        }
      }
    };
    try {
      await this.makeSyncRequest(data, listPage);
    } catch (ex) {
      if (ex.code != kSyncKeyError) {
        throw ex;
      }
      // The server lost our sync state, e.g. for a new device ID. `makeSyncRequest()` dropped our sync key, so this lists the entire address book.
      isFullList = true;
      listedIDs.clear();
      await this.makeSyncRequest(data, listPage);
    }
    if (isFullList) {
      // Our contacts that the server did not list are gone, or have a new server ID.
      for (let person of this.persons.contents.filter(person => !listedIDs.has(person.serverID))) {
        await person.deleteLocally();
      }
    }
    this.account.addPingable(this);
  }

  getPersonByServerID(id: string): ActiveSyncPerson | undefined {
    return this.persons.find(p => p.serverID == id);
  }

  // ActiveSync does not support groups.

  fromConfigJSON(json: any) {
    super.fromConfigJSON(json);
    this.serverID = sanitize.string(json.serverID, null);
  }
  toConfigJSON(): any {
    let json = super.toConfigJSON();
    json.serverID = this.serverID;
    return json;
  }
}
