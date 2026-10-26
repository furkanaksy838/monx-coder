import type { Workspace, SapObject } from "../../../../../src/contracts";
export const MonxSap = Symbol.for("monx.sap");
export const MONX_SAP_PATH = "/services/monx/sap";
export interface MonxSap {
  search(
    query: string,
    type: string,
  ): Promise<{ objects: SapObject[]; limit: number }>;
  open(uri: string): Promise<Workspace>;
}
