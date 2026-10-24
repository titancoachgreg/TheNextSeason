import { useState, type FormEvent } from "react";
import { useClerk, useReverification } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { deleteAccount, useDeleteAccount, useGetMe, type AccountDeletionConfirmation } from "@workspace/api-client-react";
import { Trash2 } from "lucide-react";
import { activeGroupKey } from "./AccountAndGroups";

export function DeleteAccountCard() {
  const [expanded, setExpanded] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const me = useGetMe();
  const verifiedDelete = useReverification(async (data: AccountDeletionConfirmation) => {
    try { return await deleteAccount(data); }
    catch (error) {
      const response = error as { status?: number; data?: { clerk_error?: unknown } };
      if (response.status === 403 && response.data?.clerk_error) {
        return response.data as { clerk_error: unknown };
      }
      throw error;
    }
  });
  const deletion = useDeleteAccount({ mutation: { mutationFn: async ({ data }) => {
    const result = await verifiedDelete(data);
    if (result?.status !== "deletion_requested") throw new Error("Identity confirmation did not finish. Please try again.");
    return result;
  } } });
  const cache = useQueryClient();
  const { signOut } = useClerk();
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const ownedGroups = me.data?.groups.filter(group => group.role === "owner") ?? [];
  const blocked = !me.data || ownedGroups.length > 0;
  const error = deletion.error as { data?: { error?: string; code?: string } } | null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (confirmation !== "DELETE" || blocked || deletion.isPending) return;
    deletion.mutate({ data: { confirmation: "DELETE" } }, {
      onSuccess: async () => {
        await cache.cancelQueries();
        cache.clear();
        localStorage.removeItem(activeGroupKey);
        try { await signOut({ redirectUrl: `${base}/account-deleted` }); }
        catch { /* The cleanup worker may already have revoked this session. */ }
        finally { window.location.replace(`${base}/account-deleted`); }
      },
    });
  };
  return <section id="delete-account" className="settings-card delete-group-card delete-account-card">
    <div className="settings-card-heading"><div className="settings-icon"><Trash2 /></div><div><div className="kicker">PERMANENT ACTION</div><h2>Delete account</h2></div></div>
    <p>This permanently removes your account, all group memberships, catches you recorded or are listed as the angler on, your trips and saved spots, and invitations you sent. Your uploaded photos are also deleted, including photos uploaded but never saved to a catch.</p>
    <p>Other users’ accounts and groups will not be deleted. If one of your photos was reused on another catch, that photo will be removed without deleting the other catch.</p>
    {ownedGroups.length > 0 && <div className="account-delete-blocker" role="status">
      <strong>Transfer ownership or delete your groups first</strong>
      <p>You still own these groups. Manage each one before deleting your account:</p>
      <ul>{ownedGroups.map(group => <li key={group.groupId}><button type="button" className="account-link" onClick={() => {
        localStorage.setItem(activeGroupKey, group.groupId);
        window.location.assign(`${base}/settings`);
      }}>{group.name} — manage group</button></li>)}</ul>
    </div>}
    {me.isError && <p role="alert">Couldn’t load your groups. <button className="account-link" type="button" onClick={() => void me.refetch()}>Try again</button></p>}
    {!expanded ? <button type="button" className="btn btn-danger" disabled={blocked} onClick={() => setExpanded(true)} data-testid="button-delete-account">Delete my account</button> :
      <form onSubmit={submit}>
        <p className="delete-group-warning">This cannot be undone. Your fishing records are removed immediately. Photo and sign-in cleanup finishes automatically and retries if a service is unavailable.</p>
        <label className="field"><span>Type DELETE to permanently delete your account</span><input autoFocus autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={deletion.isPending} data-testid="input-delete-account-confirmation" /></label>
        <div className="delete-group-actions">
          <button type="button" className="btn btn-outline" disabled={deletion.isPending} onClick={() => { setExpanded(false); setConfirmation(""); deletion.reset(); }}>Cancel</button>
          <button type="submit" className="btn btn-danger" disabled={confirmation !== "DELETE" || blocked || deletion.isPending} data-testid="button-confirm-delete-account">{deletion.isPending ? "Deleting account…" : "Permanently delete my account"}</button>
        </div>
        {deletion.isError && <p className="field-error" role="alert">{error?.data?.error ?? "Couldn’t confirm the deletion request. Try again; any request already accepted will continue automatically."}</p>}
      </form>}
  </section>;
}
