// Shared Google OAuth for the household account. One consent, one refresh token, several read-only
// scopes (Calendar, Tasks, Drive photos) — the Calendar/Tasks/Photos services all borrow access
// tokens from this one object. No googleapis dependency: the token exchange is plain `fetch`.
//
// Secrets: client id/secret live in git-ignored backend-config.json; the refresh token is written to
// git-ignored google-token.json by the OAuth callback. Neither is ever committed.

import fs from "fs";
import path from "path";
import type { GoogleConfig } from "../config";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const SCOPES = {
  calendar: "https://www.googleapis.com/auth/calendar.readonly",
  tasks: "https://www.googleapis.com/auth/tasks.readonly",
  drive: "https://www.googleapis.com/auth/drive.readonly",
} as const;

// Refresh token persists next to backend-config.json (both git-ignored, both hold secrets).
const TOKEN_PATH = path.join(__dirname, "..", "..", "google-token.json");

export class GoogleAuth {
  private refreshToken?: string;
  private accessToken?: string;
  private accessTokenExpiry = 0;

  constructor(
    private readonly config: GoogleConfig,
    /** The scopes to request at consent — only the features that are configured. */
    private readonly scopes: string[],
  ) {
    this.refreshToken = this.loadRefreshToken();
  }

  isConfigured(): boolean {
    return Boolean(this.config.clientId && this.config.clientSecret && this.config.redirectUri);
  }

  hasToken(): boolean {
    return Boolean(this.refreshToken);
  }

  /** URL the household account visits once to grant read-only access. */
  getAuthUrl(): string {
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      response_type: "code",
      scope: this.scopes.join(" "),
      access_type: "offline", // ask for a refresh token
      prompt: "consent", // force a refresh token even on re-consent
      include_granted_scopes: "true",
    });
    return `${AUTH_URL}?${params}`;
  }

  /** Exchange the one-time authorization code for a refresh token and persist it. */
  async handleCallback(code: string): Promise<void> {
    const data = await this.tokenRequest({
      code,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      redirect_uri: this.config.redirectUri,
      grant_type: "authorization_code",
    });
    if (!data.refresh_token) {
      throw new Error("No refresh_token returned — revoke the app's access and re-authorize.");
    }
    this.refreshToken = data.refresh_token;
    this.saveRefreshToken(data.refresh_token);
    if (data.access_token) this.cacheAccessToken(data.access_token, data.expires_in);
  }

  /** A valid access token, refreshed on demand. */
  async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpiry) return this.accessToken;
    if (!this.refreshToken) throw new Error("Not authorized — no refresh token.");
    const data = await this.tokenRequest({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      refresh_token: this.refreshToken,
      grant_type: "refresh_token",
    });
    return this.cacheAccessToken(data.access_token, data.expires_in);
  }

  // ---------- internals ----------

  private async tokenRequest(
    fields: Record<string, string>,
  ): Promise<{ access_token: string; refresh_token?: string; expires_in?: number }> {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
    if (!res.ok) throw new Error(`Google token request failed (${res.status}): ${await res.text()}`);
    return (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  }

  private cacheAccessToken(token: string, expiresIn?: number): string {
    this.accessToken = token;
    this.accessTokenExpiry = Date.now() + (expiresIn ?? 3600) * 1000 - 60_000;
    return token;
  }

  private loadRefreshToken(): string | undefined {
    try {
      if (!fs.existsSync(TOKEN_PATH)) return undefined;
      return (JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8")) as { refreshToken?: string }).refreshToken;
    } catch {
      return undefined;
    }
  }

  private saveRefreshToken(token: string): void {
    try {
      fs.writeFileSync(TOKEN_PATH, JSON.stringify({ refreshToken: token }, null, 2), "utf8");
      console.log(`[google] refresh token saved → ${TOKEN_PATH}`);
    } catch (err) {
      console.error("[google] failed to persist refresh token:", err);
    }
  }
}
