import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetCurrentGroupQueryKey, getGetMeQueryKey, useRenameCurrentGroup } from "@workspace/api-client-react";
import { Pencil } from "lucide-react";

export function RenameGroupForm({ groupId, groupName }: { groupId: string; groupName: string }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(groupName);
  const [saved, setSaved] = useState(false);
  const rename = useRenameCurrentGroup();
  const cache = useQueryClient();
  useEffect(() => { setName(groupName); setEditing(false); }, [groupName]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2 || rename.isPending) return;
    rename.mutate({ data: { groupId, name: name.trim() } }, {
      onSuccess: async () => {
        setSaved(true);
        setEditing(false);
        await Promise.all([
          cache.invalidateQueries({ queryKey: getGetCurrentGroupQueryKey() }),
          cache.invalidateQueries({ queryKey: getGetMeQueryKey() }),
        ]);
      },
    });
  };
  if (!editing) return <div className="rename-group">
    <button className="btn btn-outline" type="button" onClick={() => { setName(groupName); setSaved(false); rename.reset(); setEditing(true); }}><Pencil size={15} /> Edit group name</button>
    {saved && <p role="status">Group name updated.</p>}
  </div>;
  return <form className="rename-group" onSubmit={submit}>
    <label className="field"><span>Group name</span>
      <input autoFocus required minLength={2} maxLength={80} value={name} onChange={event => setName(event.target.value)} disabled={rename.isPending} data-testid="input-group-name" />
    </label>
    <div className="rename-group-actions">
      <button className="btn btn-outline" type="button" disabled={rename.isPending} onClick={() => { setName(groupName); setEditing(false); rename.reset(); }}>Cancel</button>
      <button className="btn btn-solid" type="submit" disabled={rename.isPending || name.trim().length < 2 || name.trim() === groupName} data-testid="button-save-group-name">{rename.isPending ? "Saving…" : "Save name"}</button>
    </div>
    {rename.isError && <p className="field-error" role="alert">Couldn’t rename the group. Check your connection and that you’re still an owner or admin, then try again.</p>}
  </form>;
}
