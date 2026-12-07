import { availableTags, getTagByName, saveTagsList, type Tag } from "../../Abstract/Tag";
import type { ExchangeMailAccount } from "./ExchangeMailAccount";
import { XML2JSON } from "./XML2JSON";
import { Lock } from "../../util/flow/Lock";
import { base64ToUint8Array, uint8ArrayToBase64 } from "../../util/blob";
import { AbstractFunction, ensureArray } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

/** The tags that the Exchange mailbox knows, with their colors.
 * Exchange calls them categories. A mail has only the names of its tags.
 * Each shared mailbox has its own tags, but the colors of the main account win.
 *
 * The mailbox keeps them in the user configuration `CategoryList` in the Calendar folder, as XML, see MS-OXOCFG 2.2.5.2.
 * Protocols that support it override `supported` and the requests `getCategoryList()`, `updateCategoryList()` and `createCategoryList()`,
 * or, with their own requests for the tags, `loadFromServer()` and `addOnServer()`. */
export class ExchangeTags {
  readonly account: ExchangeMailAccount;
  /** Lowercase names of the tags on the server. Exchange compares the names case-insensitive. */
  protected names = new Set<string>();
  /** Tagging several mails at once must add the tag only once */
  protected lock = new Lock();

  constructor(account: ExchangeMailAccount) {
    this.account = account;
  }

  /** ActiveSync has no command for the tags of the mailbox, only the tags on the mails */
  get supported(): boolean {
    return false;
  }

  /** Reads the tags from the server and adds them, with their colors, to `availableTags`.
   * Never removes local tags, because `availableTags` is shared by all accounts. */
  async load(): Promise<void> {
    if (!this.supported) {
      return;
    }
    let serverTags = (await this.loadFromServer())
      .map(serverTag => ({
        name: sanitize.nonemptylabel(serverTag.name, null),
        color: this.colorFromServer(serverTag.color),
      }))
      .filter(serverTag => serverTag.name);
    this.names = new Set(serverTags.map(serverTag => serverTag.name.toLowerCase()));
    let mainNames = (this.account.mainAccount as ExchangeMailAccount)?.tags.names;
    let changed = false;
    for (let { name, color } of serverTags) {
      let tag = getTagByName(name, false);
      if (!availableTags.contains(tag)) {
        availableTags.add(tag);
        changed = true;
      }
      if (color && tag.color != color && !mainNames?.has(name.toLowerCase())) {
        tag.color = color;
        changed = true;
      }
    }
    if (changed) {
      await saveTagsList();
    }
  }

  /** Adds the tag to the server, unless the server has it already */
  async add(tag: Tag): Promise<void> {
    let name = tag.name.toLowerCase();
    // Exchange doesn't allow commas in category names
    if (!this.supported || name.includes(",")) {
      return;
    }
    let lock = await this.lock.lock();
    try {
      if (this.names.has(name)) {
        return;
      }
      await this.addOnServer(tag);
      this.names.add(name);
    } finally {
      lock.release();
    }
  }

  /** @returns the tags as the server has them, with `color` = index in `kColors`. `load()` sanitizes them. */
  protected async loadFromServer(): Promise<{ name: string, color: number | string }[]> {
    let xml = await this.getXML();
    return xml ? this.fromXML(xml) : [];
  }

  /** Adds the tag to the server, unless somebody else added it meanwhile */
  protected async addOnServer(tag: Tag): Promise<void> {
    let xml = await this.getXML();
    let name = tag.name.toLowerCase();
    if (xml && this.fromXML(xml).some(category => category.name?.toLowerCase() == name)) {
      return;
    }
    await this.saveXML(this.addToXML(xml, tag));
  }

  /** @returns null, if the user has no category list yet */
  protected async getXML(): Promise<Document | null> {
    let xmlData: string;
    try {
      xmlData = await this.getCategoryList();
    } catch (ex) {
      if (ex.type == "ErrorItemNotFound") {
        return null;
      }
      throw ex;
    }
    if (!xmlData) {
      return null;
    }
    let text = new TextDecoder().decode(base64ToUint8Array(sanitize.nonemptystring(xmlData)));
    let xml = new DOMParser().parseFromString(text, "text/xml");
    if (xml.getElementsByTagName("parsererror").length || xml.documentElement?.localName != "categories") {
      throw new Error("The category list on the server is not valid");
    }
    return xml;
  }

  protected async saveXML(xml: Document): Promise<void> {
    let text = `<?xml version="1.0"?>\n` + new XMLSerializer().serializeToString(xml.documentElement);
    let xmlData = uint8ArrayToBase64(new TextEncoder().encode(text));
    try {
      await this.updateCategoryList(xmlData);
    } catch (ex) {
      if (ex.type != "ErrorItemNotFound") {
        throw ex;
      }
      await this.createCategoryList(xmlData);
    }
  }

  /** @returns the `<category>` elements, with their attributes */
  protected fromXML(xml: Document): any[] {
    return ensureArray((XML2JSON(xml.documentElement) as any).category);
  }

  /** Changes the XML document instead of writing a new one, to keep the attributes that we don't know, as MS-OXOCFG 3.1.4.2.3 asks.
   * @param xml null = the user has no category list yet */
  protected addToXML(xml: Document | null, tag: Tag): Document {
    let now = new Date().toISOString();
    if (!xml) {
      xml = new DOMParser().parseFromString(`<categories xmlns="CategoryList.xsd" lastSavedSession="0"/>`, "text/xml");
      xml.documentElement.setAttribute("default", tag.name);
    }
    let root = xml.documentElement;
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
    return xml;
  }

  /** @returns `XmlData` of the category list, base64-encoded
   * @throws with `type` "ErrorItemNotFound", if the user has no category list yet */
  protected async getCategoryList(): Promise<string> {
    throw new AbstractFunction();
  }

  /** @param xmlData base64-encoded
   * @throws with `type` "ErrorItemNotFound", if the user has no category list yet */
  protected async updateCategoryList(xmlData: string): Promise<void> {
    throw new AbstractFunction();
  }

  /** @param xmlData base64-encoded */
  protected async createCategoryList(xmlData: string): Promise<void> {
    throw new AbstractFunction();
  }

  /** @param color index in `kColors`, -1 = no color
   * @returns hex color, or null for no color */
  colorFromServer(color: number | string): string | null {
    return ExchangeTags.kColors[sanitize.integerRange(color, -1, ExchangeTags.kColors.length - 1, -1)] ?? null;
  }

  /** @param hex color of a tag, e.g. "#4AB63F"
   * @returns index of the nearest color in `kColors`, -1 = no color */
  colorToServer(hex: string): number {
    let rgb = this.hexToRGB(hex);
    if (!rgb) {
      return -1;
    }
    let nearest = -1;
    let nearestDistance = Infinity;
    ExchangeTags.kColors.forEach((serverHex, index) => {
      let distance = this.hexToRGB(serverHex).reduce((sum, value, i) => sum + (value - rgb[i]) ** 2, 0);
      if (distance < nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    });
    return nearest;
  }

  protected hexToRGB(hex: string): number[] | null {
    if (hex?.length != 7 || !hex.startsWith("#")) {
      return null;
    }
    let rgb = [1, 3, 5].map(i => Number("0x" + hex.substring(i, i + 2)));
    return rgb.some(isNaN) ? null : rgb;
  }

  /** Exchange's colors 0 to 24, as MS-OXOCFG 2.2.5.2.2 defines them. Each client renders them slightly differently. */
  static readonly kColors = [
    "#D6252E", "#F06C15", "#FFCA4C", "#FFFE3D", "#4AB63F",
    "#40BD95", "#859A52", "#3267B8", "#613DB4", "#A34E78",
    "#C4CCDD", "#8C9CBD", "#C4C4C4", "#A5A5A5", "#1C1C1C",
    "#AF1E25", "#B14F0D", "#AB7B05", "#999400", "#35792B",
    "#2E7D64", "#5F6C3A", "#2A5191", "#50328F", "#82375F",
  ];
}
