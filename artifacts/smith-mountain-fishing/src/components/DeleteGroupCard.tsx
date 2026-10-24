import { useState, type FormEvent } from "react";
import { useDeleteCurrentGroup, useGetMe } from "@workspace/api-client-react";
import { Trash2 } from "lucide-react";
import { activeGroupKey } from "./AccountAndGroups";

export function DeleteGroupCard({ groupId, groupName }: { groupId: string; groupName: string }) {
  const [expanded, setExpanded] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const me = useGetMe();
  const deletion = useDeleteCurrentGroup();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (confirmation !== groupName || deletion.isPending) return;
    deletion.mutate({ data: { groupId, confirmationName: confirmation } }, {
      onSuccess: () => {
        const nextGroup = me.data?.groups.find(group => group.groupId !== groupId);
        if (nextGroup) localStorage.setItem(activeGroupKey, nextGroup.groupId);
        else localStorage.removeItem(activeGroupKey);
        // Full navigation clears all cached catches, locations and group details.
        const base = import.meta.env.BASE_URL.replace(/\/$/, "");
        window.location.assign(`${base}${nextGroup ? "/settings" : "/group/setup"}`);
      },
    });
  };
  return <section className="settings-card delete-group-card">
    <div className="settings-card-heading">
      <div className="settings-icon"><Trash2 /></div>
      <div><div className="kicker">OWNER ONLY</div><h2>Delete group</h2></div>
    </div>
    <p>Permanently delete <strong>{groupName}</strong> and its catches, trips, saved spots, invitations, and memberships for everyone. Your account and other groups will not be deleted.</p>
    {!expanded ? <button className="btn btn-danger" type="button" onClick={() => setExpanded(true)}>Delete this group</button> :
      <form onSubmit={submit}>
        <p className="delete-group-warning">This cannot be undone. All members will lose access to this group.</p>
        <label className="field">
          <span>Type the exact group name to confirm: {groupName}</span>
          <input autoFocus autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={deletion.isPending} required data-testid="input-delete-group-confirmation" />
        </label>
        <div className="delete-group-actions">
          <button className="btn btn-outline" type="button" disabled={deletion.isPending} onClick={() => { setExpanded(false); setConfirmation(""); deletion.reset(); }}>Cancel</button>
          <button className="btn btn-danger" type="submit" disabled={confirmation !== groupName || deletion.isPending} data-testid="button-confirm-delete-group">{deletion.isPending ? "Deleting group…" : "Permanently delete group"}</button>
        </div>
        {deletion.isError && <p className="field-error" role="alert">The group could not be deleted. Check that you are its owner and typed its exact name, then reload settings before trying again.</p>}
      </form>}
  </section>;
}
