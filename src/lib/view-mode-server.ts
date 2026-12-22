import { cookies } from "next/headers";
import type { PublicUser } from "./db";
import { AGENT_VIEW_COOKIE, isAgentViewCookie, showsAdminUi } from "./view-mode";

export async function isAgentView(): Promise<boolean> {
  const jar = await cookies();
  return isAgentViewCookie(jar.get(AGENT_VIEW_COOKIE)?.value);
}

/** Admin chrome and admin-only list tools. False in agent view; login role is unchanged. */
export async function adminUiEnabled(user: PublicUser): Promise<boolean> {
  return showsAdminUi(user.role, await isAgentView());
}
