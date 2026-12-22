/** Cookie that lets a signed-in admin preview the agent dialing UI. Identity stays admin. */
export const AGENT_VIEW_COOKIE = "rl_agent_view";

export function isAgentViewCookie(value: string | undefined | null): boolean {
  return value === "1";
}

export function showsAdminUi(role: string, agentView: boolean): boolean {
  return role === "admin" && !agentView;
}

export function adminSessionAllowed(meData: {
  user?: { role?: string } | null;
  agentView?: boolean;
}): boolean {
  return meData.user?.role === "admin" && !meData.agentView;
}
