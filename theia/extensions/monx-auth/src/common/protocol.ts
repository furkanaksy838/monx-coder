export const MonxSession = Symbol.for("monx.session");
export const MONX_SESSION_PATH = "/services/monx/session";
export interface SessionContext {
  connectionId: string;
  /** sap-sso: signed in through SAP's launch ticket; local-development: MONX_SSO off. */
  authentication: "sap-sso" | "local-development";
  /** user-session: SAP requests run in the user's own SAP session; never a shared credential. */
  sapIdentity: "user-session" | "development-credential";
  /** The connection's SAP user (SSO only). */
  user?: string;
}
export interface MonxSession {
  getContext(): Promise<SessionContext>;
}
