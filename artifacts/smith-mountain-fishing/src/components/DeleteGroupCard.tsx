import { useState, type FormEvent } from "react";
import { exportGroupBackup, useDeleteCurrentGroup, useGetMe } from "@workspace/api-client-react";
import { Download, Trash2 } from "lucide-react";
import { activeGroupKey } from "./AccountAndGroups";

export function DeleteGroupCard({ groupId, groupName }: { groupId: string; groupName: string }) {
  const [expanded, setExpanded] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [exported, setExported] = useState(false);
  const me = useGetMe();
  const deletion = useDeleteCurrentGroup();
  const downloadBackup = async () => {
    if (exporting || deletion.isPending) return;
    setExporting(true);
    setExportError(false);
    setExported(false);
    try {
      // Pin both selection values to this card, not a later localStorage value.
      const backup = await exportGroupBackup({ groupId }, { headers: { "x-fishing-group-id": groupId } });
      if (backup.group.id !== groupId) throw new Error("Unexpected backup group");
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `fishing-group-${groupId}-${new Date().toISOString().slice(0, 10)}-backup.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Allow the browser time to start reading the download before cleanup.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setExported(true);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (confirmation !== groupName || deletion.isPending || exporting) return;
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
    <p>Before deleting, download a JSON backup of this group’s catches and saved spots, including dates, anglers, measurements, and coordinates. Photo references are included, but photo files, trips, invitations, and memberships are not backed up. Save any photos separately before deletion.</p>
    <button className="btn btn-outline" type="button" disabled={exporting || deletion.isPending} onClick={downloadBackup} data-testid="button-download-group-backup">
      <Download size={16} /> {exporting ? "Preparing backup…" : "Download group backup (JSON)"}
    </button>
    {exported && <p role="status">Backup download started. Check that the file was saved before deleting. Downloading does not delete this group.</p>}
    {exportError && <p className="field-error" role="alert">The backup could not be downloaded. Nothing was deleted. Check your connection and that you still own this group, then try again.</p>}
    {!expanded ? <button className="btn btn-danger" type="button" onClick={() => setExpanded(true)}>Delete this group</button> :
      <form onSubmit={submit}>
        <p className="delete-group-warning">This cannot be undone. All members will lose access to this group.</p>
        <label className="field">
          <span>Type the exact group name to confirm: {groupName}</span>
          <input autoFocus autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={deletion.isPending} required data-testid="input-delete-group-confirmation" />
        </label>
        <div className="delete-group-actions">
          <button className="btn btn-outline" type="button" disabled={deletion.isPending} onClick={() => { setExpanded(false); setConfirmation(""); deletion.reset(); }}>Cancel</button>
          <button className="btn btn-danger" type="submit" disabled={confirmation !== groupName || deletion.isPending || exporting} data-testid="button-confirm-delete-group">{deletion.isPending ? "Deleting group…" : "Permanently delete group"}</button>
        </div>
        {deletion.isError && <p className="field-error" role="alert">The group could not be deleted. Check that you are its owner and typed its exact name, then reload settings before trying again.</p>}
      </form>}
  </section>;
}
