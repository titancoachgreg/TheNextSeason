import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { useClerk, useUser } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useGetMe, type AccountGroupInvitation, type GroupInvitation } from "@workspace/api-client-react";
import { TimeZoneSetting } from "./UserTimeZone";
import { pendingInvitationKey, resolvePendingInvitation } from "@/lib/invitationContext";

export const activeGroupKey = "tns.activeGroupId";
const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;

async function accountRequest(path: string, body?: object, method = "POST") {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(localStorage.getItem(activeGroupKey) ? { "x-fishing-group-id": localStorage.getItem(activeGroupKey)! } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "The request could not be completed.");
  }
  return response.status === 204 ? null : response.json();
}

export function GroupSwitcher({compact=false}:{compact?:boolean}) {
  const id = useId();
  const me = useGetMe();
  const groups = me.data?.groups ?? [];
  const stored = localStorage.getItem(activeGroupKey);
  const selected = groups.some(g => g.groupId === stored) ? stored! : groups[0]?.groupId ?? "";
  useEffect(() => {
    if (stored && groups.length && !groups.some(g => g.groupId === stored)) {
      localStorage.removeItem(activeGroupKey);
      window.location.reload();
    }
  }, [stored, groups]);
  return <div className="group-switcher">
    <label htmlFor={id}>Group</label>
    <select id={id} value={selected} disabled={!groups.length} onChange={e => {
      localStorage.setItem(activeGroupKey, e.target.value);
      const current = ["/history/stats", "/history", "/settings", "/map"].find(path => window.location.pathname.endsWith(path)) || "/map";
      window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, "")}${current}`);
    }} data-testid="select-active-group">
      {!groups.length && <option value="">No group yet</option>}
      {groups.map(g => <option key={g.groupId} value={g.groupId}>{g.name}</option>)}
    </select>
    {!compact && <Link href="/group/setup">Create or join another group</Link>}
  </div>;
}

export function AccountCard() {
  const me = useGetMe();
  const cache = useQueryClient();
  const { openUserProfile } = useClerk();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      await accountRequest("/me/profile", { displayName: (name ?? me.data?.user.displayName ?? "").trim() }, "PATCH");
      await cache.invalidateQueries();
      setMessage("Your name has been updated.");
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  };
  return <section className="settings-card account-card">
    <h2>My account</h2>
    <p>Your display name appears on catches and in your groups.</p>
    <form onSubmit={submit}>
      <label className="field"><span>Display name</span><input required minLength={2} maxLength={80} value={name ?? me.data?.user.displayName ?? ""} onChange={e => setName(e.target.value)} data-testid="input-display-name"/></label>
      <button className="account-action" disabled={busy} type="submit">{busy ? "Saving…" : "Save name"}</button>
    </form>
    {message && <p role="status">{message}</p>}
    <TimeZoneSetting/>
    <button className="account-link" type="button" onClick={() => openUserProfile()}>Email & sign-in settings</button>
    <Link href="/account#delete-account" className="account-link">Delete account…</Link>
  </section>;
}

export function MyGroupInvitations() {
  const { user } = useUser();
  const cache = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const query = useQuery<AccountGroupInvitation[]>({
    queryKey: ["my-group-invitations", user?.id],
    queryFn: () => accountRequest("/me/invitations", undefined, "GET"),
    enabled: !!user,
    staleTime: 0,
    refetchInterval: 30000,
    retry: false,
  });
  const accept = async (invitation: AccountGroupInvitation) => {
    setBusy(invitation.id);
    setMessage("");
    try {
      const result = await accountRequest(`/me/invitations/${encodeURIComponent(invitation.id)}/accept`, undefined, "POST");
      localStorage.setItem(activeGroupKey, result.groupId);
      window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/map`);
    } catch (error) {
      setMessage((error as Error).message);
      await query.refetch();
    } finally {
      setBusy(null);
    }
  };
  return <section className="settings-card my-group-invitations" aria-label="Invitations to your groups">
    <h2>Invitations to other groups</h2>
    <p>See invitations sent to your verified email addresses, no matter which group is selected.</p>
    {query.isPending && <p>Checking for invitations…</p>}
    {query.isError && <p role="alert">{(query.error as Error).message} <button className="account-link" type="button" onClick={() => void query.refetch()}>Try again</button></p>}
    {!query.isPending && !query.isError && query.data?.length === 0 && <p>No pending invitations to other groups.</p>}
    <ul className="invitation-list">
      {query.data?.map(invitation => <li key={invitation.id} data-testid={`my-invitation-${invitation.id}`}>
        <div className="invitation-summary"><strong>{invitation.groupName}</strong><span className="invitation-state">Pending</span></div>
        <p>Invited as {invitation.role} · Expires {new Date(invitation.expiresAt).toLocaleDateString()}</p>
        <button className="account-action" type="button" disabled={!!busy} onClick={() => void accept(invitation)}>
          {busy === invitation.id ? "Joining…" : "Accept and switch to group"}
        </button>
      </li>)}
    </ul>
    {message && <p role="alert">{message}</p>}
  </section>;
}

export function EmailInviteForm() {
  const cache = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!window.confirm(`Send a group invitation to ${email.trim()} as a ${role}?`)) return;
    setBusy(true); setMessage("");
    try {
      await accountRequest("/groups/current/invitations", { email: email.trim(), role });
      await cache.invalidateQueries({ queryKey: ["group-invitations"] });
      setMessage(`Invitation sent to ${email.trim()}. It expires in 7 days.`);
      setEmail("");
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  };
  return <form className="email-invite-form" onSubmit={submit}>
    <label className="field"><span>Email address</span><input type="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="crew@example.com" data-testid="input-invite-email"/></label>
    <label className="field"><span>Join as</span><select value={role} onChange={e => setRole(e.target.value)} data-testid="select-invite-role"><option value="member">Member</option><option value="admin">Admin</option></select></label>
    <button className="account-action" type="submit" disabled={busy}>{busy ? "Sending…" : "Send email invitation"}</button>
    {message && <p role="status">{message}</p>}
  </form>;
}

export function GroupInvitationList({ groupId }: { groupId: string }) {
  const cache = useQueryClient();
  const { user } = useUser();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(Date.now());
  const query = useQuery<GroupInvitation[]>({
    queryKey: ["group-invitations", user?.id, groupId],
    queryFn: () => accountRequest("/groups/current/invitations", undefined, "GET"),
    staleTime: 0,
    refetchInterval: 30000,
    retry: false,
  });
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const act = async (invitation: GroupInvitation, action: "resend" | "revoke") => {
    const confirmation = action === "resend"
      ? `Send another invitation to ${invitation.email} as a ${invitation.role}? It will expire in 7 days and the previous link will stop working.`
      : `Revoke the invitation for ${invitation.email}? Their invitation link will no longer work.`;
    if (!window.confirm(confirmation)) return;
    setBusy(invitation.id); setMessage("");
    try {
      await accountRequest(`/groups/current/invitations/${encodeURIComponent(invitation.id)}${action === "resend" ? "/resend" : ""}`,
        undefined, action === "resend" ? "POST" : "DELETE");
      setMessage(action === "resend" ? `Invitation resent to ${invitation.email}.` : `Invitation for ${invitation.email} revoked.`);
    } catch (error) { setMessage((error as Error).message); }
    finally {
      await cache.invalidateQueries({ queryKey: ["group-invitations"] });
      setBusy(null);
    }
  };
  const date = (value: string) => new Date(value).toLocaleString();
  return <section className="settings-card invitation-history" aria-label="Group invitations">
    <h2>Pending invitations & history</h2>
    <p>Only group admins can see this list. Resending replaces the old link and renews the seven-day expiry. Email limit: once per address per minute, up to 30 per group per hour.</p>
    {query.isPending && <p>Loading invitations…</p>}
    {query.isError && <p role="alert">{(query.error as Error).message} <button className="account-link" onClick={() => void query.refetch()}>Try again</button></p>}
    {query.data?.length === 0 && <p>No email invitations yet.</p>}
    <ul className="invitation-list">
      {!query.isError && query.data?.map(invitation => {
        const state = invitation.state === "sent" && new Date(invitation.expiresAt).getTime() <= now ? "expired" : invitation.state;
        const actionable = state === "sent" || state === "expired";
        const wait = Math.max(0, Math.ceil((new Date(invitation.resendAvailableAt).getTime() - now) / 1000));
        return <li key={invitation.id} data-testid={`invitation-${invitation.id}`}>
          <div className="invitation-summary"><strong>{invitation.email}</strong><span className="invitation-state">{state === "sent" ? "Sent · pending" : state[0].toUpperCase() + state.slice(1)}</span></div>
          <p>Role: {invitation.role} · Last sent: {date(invitation.lastSentAt)}<br/>
            {state === "accepted" && invitation.acceptedAt ? `Accepted: ${date(invitation.acceptedAt)}` :
              state === "revoked" && invitation.revokedAt ? `Revoked: ${date(invitation.revokedAt)}` :
              `${state === "expired" ? "Expired" : "Expires"}: ${date(invitation.expiresAt)}`}</p>
          {actionable && <div className="invitation-actions">
            <button className="account-action" disabled={!!busy || wait > 0} onClick={() => void act(invitation, "resend")}>
              {busy === invitation.id ? "Updating…" : wait > 0 ? `Resend in ${wait}s` : "Resend invitation"}
            </button>
            <button className="account-link" disabled={!!busy} onClick={() => void act(invitation, "revoke")}>Revoke invitation</button>
          </div>}
        </li>;
      })}
    </ul>
    {message && <p role="status">{message}</p>}
  </section>;
}

export function MemberRoleControl({ memberId, role }: { memberId: string; role: string }) {
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div><select aria-label="Group role" value={role} disabled={busy} onChange={async e => {
    setBusy(true); setError("");
    try {
      await accountRequest(`/groups/current/members/${encodeURIComponent(memberId)}/role`, { role: e.target.value }, "PATCH");
      await cache.invalidateQueries();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }}><option value="member">Member</option><option value="admin">Admin</option></select>{error && <small role="alert">{error}</small>}</div>;
}

export function AcceptInvitationPage() {
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  const [, navigate] = useLocation();
  const token = resolvePendingInvitation(window.location.search, sessionStorage.getItem(pendingInvitationKey)) || "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!token) sessionStorage.removeItem(pendingInvitationKey);
    if (token && isLoaded && !isSignedIn) {
      sessionStorage.setItem(pendingInvitationKey, token);
      navigate(`/sign-in?invite=${encodeURIComponent(token)}`, { replace: true });
    }
  }, [token, isLoaded, isSignedIn, navigate]);
  const accept = async () => {
    setBusy(true); setError("");
    try {
      const result = await accountRequest("/groups/invitations/accept", { token });
      localStorage.setItem(activeGroupKey, result.groupId);
      sessionStorage.removeItem(pendingInvitationKey);
      window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/map`);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  return <main className="invitation-page"><section className="settings-card">
    <h1>Join your fishing crew</h1>
    {!token ? <p>This invitation link is missing its code.</p> : !isLoaded ? <p>Loading your account…</p> : isSignedIn ? <>
      <p>Your invitation code was filled in from your email. Confirm below to join the group.</p>
      <label className="field"><span>Invitation code</span><input readOnly value={token} autoComplete="off" spellCheck={false} data-testid="input-invitation-code"/></label>
      <p>Signed in as {user?.primaryEmailAddress?.emailAddress || "your current account"}. Use the email address that received the invitation.</p>
      <button className="account-action" disabled={busy} onClick={() => void accept()}>{busy ? "Joining…" : "Accept invitation"}</button>
      <button className="account-link" disabled={busy} onClick={() => void signOut({ redirectUrl: `${import.meta.env.BASE_URL.replace(/\/$/, "")}/sign-in?invite=${encodeURIComponent(token)}` }).catch(() => setError("Couldn’t sign out. Please try again."))}>Use a different account</button>
      <button className="account-link" disabled={busy} onClick={() => { sessionStorage.removeItem(pendingInvitationKey); navigate("/map"); }}>Not now</button>
    </> : <>
      <p>Opening sign-in. Your invitation code will be filled in automatically.</p>
      <Link href={`/sign-in?invite=${encodeURIComponent(token)}`}>Continue to sign in</Link>
    </>}
    {error && <p role="alert">{error}</p>}
    <Link href="/">The Next Season Fishing</Link>
  </section></main>;
}

export function GroupMapRequirement() {
  const me = useGetMe();
  if (!me.data || me.data.groups.length) return null;
  return <aside className="group-map-requirement" role="status"><strong>A group is required to view the map.</strong> Create your own group or join one below to see catches and saved locations. If you received an invitation email, open its link to sign in with the code filled in for you.</aside>;
}
