export const pendingInvitationKey = "tns.pendingInvite";

export function resolvePendingInvitation(search: string, stored: string | null): string | null {
  const params = new URLSearchParams(search);
  // An explicit invalid/empty new link must not revive an older invitation.
  const value = params.has("invite") ? params.get("invite")
    : params.has("token") ? params.get("token") : stored;
  return value && /^[A-Za-z0-9_-]{1,200}$/.test(value) ? value : null;
}
