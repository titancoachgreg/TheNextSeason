import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useUser } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, useGetMe, useUpdateMyTimeZone } from "@workspace/api-client-react";
import { detectTimeZone } from "@/lib/timeZone";

const TimeZoneContext = createContext("UTC");
export const useUserTimeZone = () => useContext(TimeZoneContext);

export function UserTimeZoneProvider({ children }: { children: ReactNode }) {
  const { user, isSignedIn } = useUser();
  const me = useGetMe({ query: { enabled: Boolean(isSignedIn) } });
  const cache = useQueryClient();
  const update = useUpdateMyTimeZone();
  const attempted = useRef<string | null>(null);
  const detected = detectTimeZone();
  const currentProfile = me.data?.user.id === user?.id ? me.data?.user : undefined;
  useEffect(() => {
    if (!currentProfile || currentProfile.timeZone || attempted.current === currentProfile.id) return;
    attempted.current = currentProfile.id;
    update.mutate({ data: { timeZone: detected, onlyIfUnset: true } }, {
      onSuccess: () => { void cache.invalidateQueries({ queryKey: getGetMeQueryKey() }); },
    });
  }, [currentProfile?.id, currentProfile?.timeZone, detected, cache, update.mutate]);
  return <TimeZoneContext.Provider value={currentProfile?.timeZone || detected}>{children}</TimeZoneContext.Provider>;
}

export function TimeZoneSetting() {
  const timeZone = useUserTimeZone();
  const me = useGetMe();
  const cache = useQueryClient();
  const update = useUpdateMyTimeZone();
  const id = useId();
  const [selection, setSelection] = useState<string | null>(null);
  const selected = selection ?? timeZone;
  const supported = (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  const choices = [...new Set(["UTC", detectTimeZone(), timeZone, ...(supported?.("timeZone") ?? [])])].sort();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({ data: { timeZone: selected } }, {
      onSuccess: async () => {
        await cache.invalidateQueries({ queryKey: getGetMeQueryKey() });
        setSelection(null);
      },
    });
  };
  return <form className="time-zone-setting" onSubmit={submit}>
    <label className="field" htmlFor={id}><span>Time zone</span>
      <select id={id} value={selected} disabled={update.isPending} onChange={event => { setSelection(event.target.value); update.reset(); }} data-testid="select-time-zone">
        {choices.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
      </select>
    </label>
    <p>First detected from your device. Catch dates, times, and timeline days use this saved time zone, including daylight saving time.</p>
    <div className="time-zone-actions">
      <button type="submit" className="account-action" disabled={update.isPending || selected === me.data?.user.timeZone} data-testid="button-save-time-zone">{update.isPending ? "Saving…" : "Save time zone"}</button>
      <button type="button" className="account-link" disabled={update.isPending} onClick={() => { setSelection(detectTimeZone()); update.reset(); }}>Use device time zone</button>
    </div>
    {update.isSuccess && <p role="status">Time zone saved.</p>}
    {update.isError && <p className="field-error" role="alert">Couldn’t save the time zone. Please try again.</p>}
  </form>;
}
