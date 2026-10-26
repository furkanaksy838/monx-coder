export const MonxSession = Symbol.for("monx.session");
export const MONX_SESSION_PATH = "/services/monx/session";
export interface SessionContext {
  connectionId: string;
  authentication: "local-development";
  sapIdentity: "development-credential";
}
export interface MonxSession {
  getContext(): Promise<SessionContext>;
}
